// Electron ana süreç: pencere, yerel app:// protokolü, dosya işlemleri, veritabanı, Excel ve güncelleme.

import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeImage, nativeTheme, protocol, shell } from 'electron'
import { copyFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve, sep } from 'node:path'
import { existsSync, readFileSync } from 'node:fs'
import type { ExportPayload } from '../core/exportPayload'
import { isValidVkn } from '../core/ids'
import type { ReportPayload } from '../core/reports'
import type { ArchiveAction } from '../core/archive'
import type { DbChanges } from '../core/dbDiff'
import type { Db } from '../core/types'
import {
  IPC,
  type AppInfo,
  type ClientSheet,
  type PhoneClient,
  type PortalBounds,
  type PortalNavAction,
  type PortalOpenRequest,
  type SelfTestConfig,
  type SheetFile,
  type StorageInfo,
} from '../shared/api'
import type { SheetSpec } from '../core/convert'
import { applyArchiveActions, copyFilesTo, hashFile, isInside, listArchive, locateFile, probeFiles, trashStored } from './archive'
import { backupNow, hasBackupToday, listBackups, restoreBackup } from './backups'
import { Inbox, type InboxClient } from './inbox'
import { readSheetRows, readSheetValues, writeReportWorkbook, writeSheetRows, writeSheetSpec, writeWorkbook } from './excel'
import { runOcr, runOcrRegions, runOcrStamp, stopOcr } from './ocrHost'
import { phoneInfo, startPhoneServer, stopPhoneServer } from './phoneServer'
import { migrateLegacyData, Storage } from './store'
import { checkForUpdates, initUpdater, installUpdate, openReleasesPage, updateStatus } from './updater'
import { closeAllPortals, forgetPortal, hidePortal, initPortals, openPortal, portalContentsFor, portalNav, portalShown, showPortal, snapshotPortal } from './portal'
import { portalPasswordStatus, setPortalPassword } from './secrets'
import { startFakePortal } from './selfTestPortal'

// Chromium dili: tarih / ay seçicileri Windows dili ne olursa olsun Türkçe ("Temmuz 2026", "07.05.2026")
app.commandLine.appendSwitch('lang', 'tr')

const SUPPORTED = new Set(['.pdf', '.xml', '.zip', '.jpg', '.jpeg', '.png', '.webp', '.bmp', '.tif', '.tiff', '.heic', '.heif'])

// Otomatik test modu: APHOS_SELFTEST_OUT=<çıktı klasörü> APHOS_SELFTEST_INPUT=<örnek klasör>
const selfTestOut = process.env.APHOS_SELFTEST_OUT
const selfTestInput = process.env.APHOS_SELFTEST_INPUT

/**
 * Geliştirme çalıştırması (npm run dev / npm start / electron .): kurulu Aphos'un gerçek verisine dokunmamak için veritabanı,
 * ayarlar ve Aphos klasörü proje içindeki .dev-data altında durur. Yalnız paketlenmiş uygulama gerçek klasörleri kullanır.
 */
const devData = app.isPackaged ? undefined : resolve(__dirname, '../../.dev-data')
if (selfTestOut) app.setPath('userData', join(selfTestOut, 'userdata'))
else if (devData) app.setPath('userData', join(devData, 'userdata'))

protocol.registerSchemesAsPrivileged([
  // stream: <video> app:// üzerinden oynatılabilsin (gizli sürpriz videosu)
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
])

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
}

const CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self'"

function registerAppProtocol() {
  const root = resolve(join(__dirname, '../renderer'))
  protocol.handle('app', async (req) => {
    const url = new URL(req.url)
    let p = decodeURIComponent(url.pathname)
    if (!p || p === '/') p = '/index.html'
    const file = resolve(join(root, p))
    if (file !== root && !file.startsWith(root + sep)) return new Response('Forbidden', { status: 403 })
    try {
      const data = await readFile(file)
      const headers: Record<string, string> = { 'Content-Type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream' }
      if (extname(file) === '.html') headers['Content-Security-Policy'] = CSP
      return new Response(new Uint8Array(data), { headers })
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
}

async function walk(dir: string, out: string[], depth = 0): Promise<void> {
  if (depth > 8) return
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const e of entries) {
    const full = join(dir, e.name)
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue
      await walk(full, out, depth + 1)
    } else if (SUPPORTED.has(extname(e.name).toLowerCase())) {
      out.push(full)
    }
  }
}

/** Otomatik test: Excel dönüştürücü örnekleri (examples/excel template/<dönüşüm>/..., ham listeler). */
async function convertSamples(): Promise<string[]> {
  if (!selfTestInput) return []
  const paths = [
    join(selfTestInput, 'excel template', 'İşletme Gider Dönüşümü', '08 mal alış HAM hali.xlsx'),
    join(selfTestInput, 'excel template', 'İşletme Satışlar Dönüşümü', '08 SATIŞLAR HAM.xlsx'),
  ]
  const found: string[] = []
  for (const p of paths) if (await stat(p).catch(() => null)) found.push(p)
  return found
}

async function expandPaths(paths: string[]): Promise<string[]> {
  const out: string[] = []
  for (const p of paths) {
    try {
      const s = await stat(p)
      if (s.isDirectory()) await walk(p, out)
      else if (SUPPORTED.has(extname(p).toLowerCase())) out.push(p)
    } catch {
      // erişilemeyen yol: atla
    }
  }
  return [...new Set(out)].sort((a, b) => a.localeCompare(b, 'tr'))
}

let mainWindow: BrowserWindow | null = null

/** Veri deposu: uygulama hazır olunca açılır; IPC işleyicileri bunu bekler. */
let storageReady: Promise<Storage> | undefined
const getStorage = () => storageReady ?? Promise.reject(new Error('Veri deposu henüz açılmadı'))

// Tema tercihi renderer'da tutulur; açılışta pencere rengi doğru olsun diye burada da saklanır.
const uiPrefsPath = () => join(app.getPath('userData'), 'arayuz.json')

/**
 * Aphos klasörü (kullanıcı klasörü\Aphos): gelen belgeler (telefon, portal), Excel raporları ve yedekler burada, Belgeler/Masaüstü'nde
 * değil: Windows'un "Denetimli klasör erişimi" (fidye yazılımı koruması) ve çoğu antivirüs imzasız uygulamaların oraya yazmasını
 * engeller. Bu klasör OneDrive ile de eşitlenmez (mükellef belgeleri buluta gitmez). Geliştirmede: .dev-data\Aphos.
 */
const incomingRoot = () => join(devData ?? app.getPath('home'), 'Aphos')

/** Belgeler klasörü: içe aktarılan dosyaların okunur adlı kopyaları (otomatik testte test klasörüne). */
const archiveRoot = () => (selfTestOut ? join(selfTestOut, 'Belgeler') : join(incomingRoot(), 'Belgeler'))
/** Gelen kutusu: buraya yapıştırılan dosyalar kendiliğinden içe aktarılır. */
const inboxRoot = () => (selfTestOut ? join(selfTestOut, 'Gelen Kutusu') : join(incomingRoot(), 'Gelen Kutusu'))
const portalRoot = () => (selfTestOut ? join(selfTestOut, 'portal') : join(incomingRoot(), 'Portaldan Gelenler'))
/** Aphos'un kendi gelen klasörleri: Belgeler'e alınırken kopyalanmaz, taşınır. */
const archiveRoots = () => ({ root: archiveRoot(), incoming: [join(incomingRoot(), 'Telefondan Gelenler'), portalRoot(), inboxRoot()] })

let inbox: Inbox | undefined
const getInbox = () => (inbox ??= new Inbox(inboxRoot(), (path, clientId) => mainWindow?.webContents.send(IPC.inboxFile, path, clientId)))

/** Sürüklenen dosyaların simgesi (32×32 sayfa; macOS dışında boş da olabilir, yine de görünsün). */
let dragIconCache: Electron.NativeImage | undefined
function dragIcon(): Electron.NativeImage {
  if (dragIconCache) return dragIconCache
  const w = 32
  const buf = Buffer.alloc(w * w * 4)
  for (let y = 2; y < 30; y++) {
    for (let x = 6; x < 26; x++) {
      const edge = x === 6 || x === 25 || y === 2 || y === 29
      const band = y >= 5 && y <= 9 && x > 8 && x < 23
      const i = (y * w + x) * 4
      // BGRA
      const [b, g, r] = edge ? [120, 110, 100] : band ? [211, 88, 36] : [255, 255, 255]
      buf[i] = b
      buf[i + 1] = g
      buf[i + 2] = r
      buf[i + 3] = 255
    }
  }
  dragIconCache = nativeImage.createFromBitmap(buf, { width: w, height: w })
  return dragIconCache
}

/** Otomatik veritabanı yedekleri (otomatik testte test klasörüne). */
const autoBackupFolder = () => (selfTestOut ? join(selfTestOut, 'yedekler') : join(incomingRoot(), 'Yedekler', 'Otomatik'))

async function storageInfo(): Promise<StorageInfo> {
  const storage = await getStorage()
  const folder = autoBackupFolder()
  await mkdir(folder, { recursive: true }).catch(() => undefined)
  return storage.info({ backupFolder: folder, lastBackup: (await listBackups(folder))[0] })
}

/** Günün ilk açılışında otomatik yedek (arka planda; hata yalnız günlüğe). */
async function dailyBackup() {
  const folder = autoBackupFolder()
  if (await hasBackupToday(folder)) return
  const storage = await getStorage()
  if (storage.sqlite) await backupNow(storage, folder)
}

/**
 * Pencere kapanırken renderer'daki bekleyen kaydın yazılmasını bekler (en çok 3 sn).
 */
function requestFlush(win: BrowserWindow): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      ipcMain.removeListener(IPC.flushDone, onDone)
      resolve()
    }
    const onDone = (e: Electron.IpcMainEvent) => {
      if (e.sender === win.webContents) done()
    }
    const timer = setTimeout(done, 3000)
    ipcMain.on(IPC.flushDone, onDone)
    win.webContents.send(IPC.flushRequest)
  })
}

/** Kaydetme penceresinin önerdiği yol: Aphos klasöründeki alt klasör (yoksa oluşturulur). Kullanıcı başka yer seçebilir. */
async function saveDefault(sub: 'Raporlar' | 'Yedekler', name: string): Promise<string> {
  const dir = join(incomingRoot(), sub)
  await mkdir(dir, { recursive: true }).catch(() => undefined)
  return join(dir, name)
}

/** Yazma izni hatasını anlaşılır hale getirir (kullanıcının seçtiği korumalı bir klasör olabilir). */
async function writeGuarded(path: string, write: () => Promise<unknown>): Promise<void> {
  try {
    await write()
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'EPERM' || code === 'EACCES') {
      throw new Error(
        `Windows bu klasöre yazmayı engelledi (${dirname(path)}). Fidye yazılımı koruması (Denetimli klasör erişimi) ya da antivirüs olabilir; önerilen Aphos klasörüne ya da İndirilenler'e kaydedin.`,
      )
    }
    throw err
  }
}

// Pencere ilk çizilmeden görünen zemin (tema renkleri renderer'daki themes.ts'te; burada yalnız zemin)
const THEME_BG: Record<string, string> = { antrasit: '#f5f5f4', kobalt: '#f6f7f9' }
let windowBg = THEME_BG.antrasit

/** Koyu tema yok: yerel denetimler hep açık; eski "dark / system" tercihleri Antrasit'e döner. */
function applySavedTheme() {
  nativeTheme.themeSource = 'light'
  try {
    windowBg = THEME_BG[JSON.parse(readFileSync(uiPrefsPath(), 'utf8')).theme] ?? THEME_BG.antrasit
  } catch {
    // tercih yok: varsayılan
  }
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 680,
    show: false,
    title: devData ? 'Aphos (TEST verisi)' : 'Aphos',
    backgroundColor: windowBg,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: !selfTestOut,
    },
  })
  mainWindow = win
  // Kurulu Aphos ile karışmasın: index.html'deki <title> test başlığının yerine geçmesin
  if (devData) win.on('page-title-updated', (e) => e.preventDefault())
  win.on('ready-to-show', () => {
    if (!selfTestOut) win.show()
  })
  // Kapatmadan önce bekleyen kayıt yazılır (değişiklikler 0,4 sn gecikmeyle kaydedilir)
  let flushed = false
  win.on('close', (e) => {
    if (flushed) return
    e.preventDefault()
    flushed = true
    void requestFlush(win).finally(() => {
      if (!win.isDestroyed()) win.close()
    })
  })
  // Ana pencere kapanınca portal görünümleri ve açtıkları pencereler de kapanır (uygulama arkada açık kalmasın)
  win.on('closed', () => closeAllPortals())
  // Pencere öne gelince (başka programdan dönüşte) klavye gizli bir portal görünümünde kalmasın: arama kutuları yazı almaz
  win.on('focus', () => {
    if (!portalShown() && !win.webContents.isDestroyed()) win.webContents.focus()
  })
  // Ctrl+W varsayılan menüde pencereyi kapatır; Aphos'ta sekmeyi kapatır
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && (input.control || input.meta) && !input.shift && !input.alt && input.key.toLowerCase() === 'w') {
      e.preventDefault()
      win.webContents.send(IPC.shortcut, 'closeTab')
    }
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('app://') && !url.startsWith(process.env.ELECTRON_RENDERER_URL ?? '\u0000')) e.preventDefault()
  })
  if (selfTestOut) {
    win.webContents.on('console-message', (event) => {
      void writeFile(join(selfTestOut, 'console.log'), `[${event.level}] ${event.message}\n`, { flag: 'a' })
    })
  }
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadURL('app://bundle/index.html')
}

function registerIpc() {
  ipcMain.handle(IPC.loadDb, async () => (await getStorage()).load())
  ipcMain.handle(IPC.saveDb, async (_e, db: Db) => (await getStorage()).saveAll(db))
  ipcMain.handle(IPC.saveChanges, async (_e, changes: DbChanges) => (await getStorage()).saveChanges(changes))
  ipcMain.handle(IPC.storageInfo, () => storageInfo())
  ipcMain.handle(IPC.backupNow, async () => backupNow(await getStorage(), autoBackupFolder()))
  ipcMain.handle(IPC.listBackups, () => listBackups(autoBackupFolder()))
  ipcMain.handle(IPC.restoreBackup, async (_e, name: string) => restoreBackup(await getStorage(), autoBackupFolder(), String(name)))
  ipcMain.handle(IPC.archiveInfo, async () => {
    await mkdir(archiveRoot(), { recursive: true }).catch(() => undefined)
    return { root: archiveRoot(), inboxRoot: inboxRoot() }
  })
  ipcMain.handle(IPC.archiveApply, (_e, actions: ArchiveAction[]) => applyArchiveActions(archiveRoots(), Array.isArray(actions) ? actions : []))
  ipcMain.handle(IPC.archiveTrash, (_e, items: { rel: string; links?: string[] }[]) => trashStored(archiveRoot(), Array.isArray(items) ? items : []))
  ipcMain.handle(IPC.archiveLocate, async (_e, want: { name?: string; size?: number; sha256?: string }) => {
    const r = archiveRoots()
    return (await locateFile([r.root, ...r.incoming], want ?? {})) ?? null
  })
  ipcMain.handle(IPC.archiveProbe, (_e, paths: string[]) => probeFiles(Array.isArray(paths) ? paths.map(String) : []))
  ipcMain.handle(IPC.archiveList, () => listArchive(archiveRoot()))
  ipcMain.handle(IPC.archiveHash, (_e, path: string) => hashFile(String(path)))
  ipcMain.handle(IPC.copyFilesTo, async (_e, paths: string[]) => {
    const r = await dialog.showOpenDialog(mainWindow!, {
      title: 'Dosyaların kopyalanacağı klasörü seçin',
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: app.getPath('downloads'),
    })
    if (r.canceled || !r.filePaths[0]) return null
    const folder = r.filePaths[0]
    let res = { copied: 0, missing: 0 }
    await writeGuarded(folder, async () => (res = await copyFilesTo(Array.isArray(paths) ? paths.map(String) : [], folder)))
    return { folder, ...res }
  })
  // Satırları Gezgin'e sürükleme: dosyanın kendisi (kopyası) bırakılır
  ipcMain.on(IPC.startDrag, (e, paths: string[]) => {
    const files = (Array.isArray(paths) ? paths.map(String) : []).filter((p) => existsSync(p))
    if (files.length) e.sender.startDrag({ file: files[0], files, icon: dragIcon() })
  })
  ipcMain.handle(IPC.inboxStart, async (_e, clients: InboxClient[]) => {
    const box = getInbox()
    box.setClients(Array.isArray(clients) ? clients : [])
    await box.start()
  })
  ipcMain.handle(IPC.inboxStop, () => inbox?.stop())
  ipcMain.handle(IPC.inboxSetAside, async (_e, path: string, label: string) => {
    if (isInside(inboxRoot(), String(path))) await getInbox().setAside(String(path), String(label))
  })
  ipcMain.handle(IPC.inboxOpen, async (_e, folder?: string) => {
    const dir = folder ? await getInbox().clientDir(String(folder)) : inboxRoot()
    await mkdir(dir, { recursive: true })
    await shell.openPath(dir)
  })
  ipcMain.handle(IPC.pickFiles, async () => {
    const r = await dialog.showOpenDialog(mainWindow!, {
      title: 'Fatura dosyalarını seçin',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Fatura ve fiş (PDF, XML, ZIP, fotoğraf)', extensions: ['pdf', 'xml', 'zip', 'jpg', 'jpeg', 'png', 'webp', 'heic'] },
        { name: 'Tüm dosyalar', extensions: ['*'] },
      ],
    })
    return r.canceled ? [] : r.filePaths
  })
  ipcMain.handle(IPC.pickFolder, async () => {
    const r = await dialog.showOpenDialog(mainWindow!, { title: 'Fatura klasörünü seçin', properties: ['openDirectory'] })
    return r.canceled ? [] : expandPaths(r.filePaths)
  })
  ipcMain.handle(IPC.expandPaths, (_e, paths: string[]) => expandPaths(paths))
  ipcMain.handle(IPC.readFile, async (_e, path: string) => new Uint8Array(await readFile(path)))
  ipcMain.handle(IPC.ocrImage, (_e, path: string) => runOcr(path))
  ipcMain.handle(IPC.ocrRegions, (_e, path: string, regions: { x: number; y: number; w: number; h: number }[]) =>
    runOcrRegions(path, Array.isArray(regions) ? regions : []),
  )
  ipcMain.handle(IPC.ocrStamp, (_e, path: string, region: { x: number; y: number; w: number; h: number }) => runOcrStamp(path, region))
  ipcMain.handle(IPC.phoneStart, (_e, clients: PhoneClient[], defaultClientId?: string, opts?: { maxSide?: number }) =>
    startPhoneServer(
      join(incomingRoot(), 'Telefondan Gelenler'),
      (path, clientId) => mainWindow?.webContents.send(IPC.phoneFile, path, clientId),
      Array.isArray(clients) ? clients : [],
      defaultClientId,
      opts,
    ),
  )
  ipcMain.handle(IPC.copyText, (_e, text: string) => clipboard.writeText(String(text)))
  // Windows'ta Electron hatası: confirm() / alert() penceresi kapanınca yazı kutuları odak almaz; pencereyi bırakıp geri almak düzeltir
  ipcMain.handle(IPC.fixFocus, (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win || win.isDestroyed()) return
    if (win.isFocused()) {
      win.blur()
      win.focus()
    }
    e.sender.focus()
  })
  ipcMain.handle(IPC.phoneStop, () => stopPhoneServer())
  ipcMain.handle(IPC.phoneStatus, () => phoneInfo())
  ipcMain.handle(IPC.openPath, (_e, path: string) => shell.openPath(path))
  ipcMain.handle(IPC.showInFolder, (_e, path: string) => shell.showItemInFolder(path))
  ipcMain.handle(IPC.exportExcel, async (_e, payload: ExportPayload, suggestedName: string, targetPath?: string) => {
    let path = selfTestOut ? targetPath : undefined
    if (!path) {
      const r = await dialog.showSaveDialog(mainWindow!, {
        title: 'Excel raporunu kaydet',
        defaultPath: await saveDefault('Raporlar', suggestedName),
        filters: [{ name: 'Excel', extensions: ['xlsx'] }],
      })
      if (r.canceled || !r.filePath) return null
      path = r.filePath
    }
    const target = path
    await writeGuarded(target, () => writeWorkbook(payload, target))
    return path
  })
  ipcMain.handle(IPC.exportReport, async (_e, payload: ReportPayload, suggestedName: string, targetPath?: string) => {
    let path = selfTestOut ? targetPath : undefined
    if (!path) {
      const r = await dialog.showSaveDialog(mainWindow!, {
        title: 'Dönem raporunu kaydet',
        defaultPath: await saveDefault('Raporlar', suggestedName),
        filters: [{ name: 'Excel', extensions: ['xlsx'] }],
      })
      if (r.canceled || !r.filePath) return null
      path = r.filePath
    }
    const target = path
    await writeGuarded(target, () => writeReportWorkbook(payload, target))
    return path
  })
  ipcMain.handle(IPC.pickClientSheet, async (): Promise<ClientSheet | null> => {
    let path: string
    if (selfTestOut) {
      // Otomatik test: pencere açmadan örnek liste yazılıp okunur (yeni, güncelleme, sıfırı silinmiş VKN, geçersiz numara)
      // + sayfalama ve arama için 2500 mükellef
      path = join(selfTestOut, 'mukellefler.xlsx')
      const many = Array.from({ length: 2500 }, (_, i) => {
        const first9 = String(200000000 + i * 7919)
        const check = [...'0123456789'].find((d) => isValidVkn(first9 + d))
        return [`Örnek Mükellef ${String(i + 1).padStart(4, '0')} Ltd. Şti.`, '', first9 + check]
      })
      await writeSheetRows(path, [
        ['Unvan', 'TCKN', 'VKN'],
        ['Örnek İnşaat Ltd. Şti.', '', '1270705309'],
        ['Ayşe Yılmaz', '10000000146', 690043212],
        ['ÖRNEK İNŞAAT LİMİTED ŞİRKETİ', '', '1270705309'],
        ['Hatalı Kayıt', '', '1270705308'],
        ...many,
      ])
    } else {
      const r = await dialog.showOpenDialog(mainWindow!, {
        title: 'Mükellef listesini seçin (Excel)',
        properties: ['openFile'],
        filters: [{ name: 'Excel', extensions: ['xlsx'] }],
      })
      if (r.canceled || !r.filePaths[0]) return null
      path = r.filePaths[0]
    }
    return { fileName: basename(path), rows: await readSheetRows(path) }
  })
  ipcMain.handle(IPC.openSheet, async (_e, given?: string): Promise<SheetFile | null> => {
    let path = typeof given === 'string' && given ? given : undefined
    if (!path) {
      const r = await dialog.showOpenDialog(mainWindow!, {
        title: 'Dönüştürülecek Excel dosyasını seçin',
        properties: ['openFile'],
        filters: [{ name: 'Excel', extensions: ['xlsx'] }],
      })
      if (r.canceled || !r.filePaths[0]) return null
      path = r.filePaths[0]
    }
    return { fileName: basename(path), path, rows: await readSheetValues(path) }
  })
  ipcMain.handle(IPC.saveSheet, async (_e, spec: SheetSpec, suggestedName: string, targetPath?: string) => {
    let path = selfTestOut ? targetPath : undefined
    if (!path) {
      const r = await dialog.showSaveDialog(mainWindow!, {
        title: 'Dönüştürülen Excel dosyasını kaydet',
        defaultPath: await saveDefault('Raporlar', suggestedName),
        filters: [{ name: 'Excel', extensions: ['xlsx'] }],
      })
      if (r.canceled || !r.filePath) return null
      path = r.filePath
    }
    const target = path
    await writeGuarded(target, () => writeSheetSpec(spec, target))
    return path
  })
  ipcMain.handle(IPC.setTheme, async (_e, theme: string) => {
    const t = theme in THEME_BG ? theme : 'antrasit'
    windowBg = THEME_BG[t]
    mainWindow?.setBackgroundColor(windowBg)
    await writeFile(uiPrefsPath(), JSON.stringify({ theme: t }), 'utf8').catch(() => undefined)
  })
  ipcMain.handle(IPC.exportBackup, async (_e, db: unknown) => {
    const stamp = new Date().toISOString().slice(0, 10)
    const r = await dialog.showSaveDialog(mainWindow!, {
      title: 'Yedeği kaydet',
      defaultPath: await saveDefault('Yedekler', `fatura-yedek-${stamp}.json`),
      filters: [{ name: 'JSON', extensions: ['json'] }],
    })
    if (r.canceled || !r.filePath) return null
    const target = r.filePath
    await writeGuarded(target, () => writeFile(target, JSON.stringify(db, null, 1), 'utf8'))
    return r.filePath
  })
  ipcMain.handle(IPC.importBackup, async () => {
    const r = await dialog.showOpenDialog(mainWindow!, {
      title: 'Yedek dosyasını seçin',
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }],
    })
    if (r.canceled || !r.filePaths[0]) return null
    return JSON.parse(await readFile(r.filePaths[0], 'utf8'))
  })
  initPortals({
    folder: portalRoot(),
    host: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined),
    send: (channel, ...args) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, ...args)
    },
    hidden: !!selfTestOut,
  })
  ipcMain.handle(IPC.portalOpen, (_e, req: PortalOpenRequest) => openPortal(req))
  ipcMain.handle(IPC.portalShow, (_e, accountId: string, b: PortalBounds, focus?: boolean) =>
    typeof accountId === 'string' && b && [b.x, b.y, b.width, b.height].every(Number.isFinite) ? showPortal(accountId, b, !!focus) : false,
  )
  ipcMain.handle(IPC.portalHide, (_e, accountId?: string) => hidePortal(typeof accountId === 'string' ? accountId : undefined))
  // Gizlemeden önce sayfanın görüntüsü (üstte açılır menü / pencere varken yer tutucuda gösterilir)
  ipcMain.handle(IPC.portalSnapshot, (_e, accountId: string) => (typeof accountId === 'string' ? snapshotPortal(accountId) : null))
  ipcMain.handle(IPC.portalNav, (_e, accountId: string, action: PortalNavAction) => portalNav(String(accountId), action))
  ipcMain.handle(IPC.portalSetPassword, (_e, accountId: string, password: string | null) =>
    typeof accountId === 'string' && accountId ? setPortalPassword(accountId, typeof password === 'string' ? password : null) : false,
  )
  ipcMain.handle(IPC.portalPasswordStatus, (_e, ids: string[]) => portalPasswordStatus(Array.isArray(ids) ? ids.filter((i) => typeof i === 'string') : []))
  ipcMain.handle(IPC.portalForget, async (_e, accountId: string) => {
    setPortalPassword(accountId, null)
    await forgetPortal(accountId)
  })
  initUpdater((s) => mainWindow?.webContents.send(IPC.updateEvent, s))
  ipcMain.handle(IPC.updateCheck, () => checkForUpdates())
  ipcMain.handle(IPC.updateStatus, () => updateStatus())
  ipcMain.handle(IPC.updateInstall, () => installUpdate())
  ipcMain.handle(IPC.openReleasesPage, () => openReleasesPage())
  ipcMain.handle(IPC.appInfo, async (): Promise<AppInfo> => {
    // "Klasörü aç" çalışsın diye gelen belgeler klasörü yoksa oluşturulur
    await mkdir(incomingRoot(), { recursive: true }).catch(() => undefined)
    const dataFile = await storageInfo()
      .then((i) => i.path)
      .catch(() => app.getPath('userData'))
    return { version: app.getVersion(), dataFile, incomingFolder: incomingRoot(), selfTest: !!selfTestOut }
  })
  ipcMain.handle(IPC.openDataFolder, () => shell.openPath(app.getPath('userData')))

  ipcMain.handle(IPC.selfTestConfig, async (): Promise<SelfTestConfig | null> => {
    if (!selfTestOut) return null
    return {
      paths: selfTestInput ? await expandPaths([selfTestInput]) : [],
      excelPath: join(selfTestOut, 'rapor.xlsx'),
      updateTest: !!process.env.APHOS_UPDATE_TEST_CONFIG,
      portalUrl: await startFakePortal(),
      convertSamples: await convertSamples(),
    }
  })
  ipcMain.handle(IPC.selfTestPortalProbe, async (_e, accountId: string) => {
    const wc = selfTestOut ? portalContentsFor(accountId) : undefined
    if (!wc) return { open: false }
    // Sayfa (gizli pencerede) geç çizilebilir: bağlantı ve doldurulmuş alanlar görünene kadar ~10 sn bekler
    const values = await wc.executeJavaScript(`(async () => {
      const pw = () => document.querySelector('input[type=password]')
      for (let i = 0; i < 40 && !(document.querySelector('#indir') && pw() && pw().value); i++) await new Promise((r) => setTimeout(r, 250))
      const link = document.querySelector('#indir')
      const res = { url: location.href, ready: !!link, user: document.querySelector('input[name=kullanici]')?.value, passLength: pw()?.value.length }
      if (link) link.click()
      return res
    })()`)
    return { open: true, title: wc.getTitle(), ...values }
  })
  ipcMain.handle(IPC.selfTestInboxDrop, async (_e, source: string, folder: string) => {
    if (!selfTestOut) return ''
    const dir = await getInbox().clientDir(String(folder))
    const to = join(dir, basename(String(source)))
    await copyFile(String(source), to)
    return to
  })
  ipcMain.handle(IPC.selfTestShot, async (_e, name: string) => {
    if (!selfTestOut || !mainWindow) return
    // Gizli pencere yalnızca yakalama istenince çizilir; ilk yakalama bir önceki kareyi döndürebilir.
    mainWindow.webContents.invalidate()
    await mainWindow.webContents.capturePage(undefined, { stayHidden: true })
    await new Promise((r) => setTimeout(r, 150))
    const img = await mainWindow.webContents.capturePage(undefined, { stayHidden: true })
    await mkdir(selfTestOut, { recursive: true })
    await writeFile(join(selfTestOut, `${basename(name)}.png`), img.toPNG())
  })
  ipcMain.handle(IPC.selfTestDone, async (_e, summary: unknown) => {
    if (!selfTestOut) return
    await writeFile(join(selfTestOut, 'summary.json'), JSON.stringify(summary, null, 2), 'utf8')
    setTimeout(() => app.quit(), 200)
  })
}

app.whenReady().then(async () => {
  // Program adı "Fatura Okuyucu"dan "Aphos"a değişti: eski veri klasöründeki kayıtlar bir kez kopyalanır.
  // APHOS_LEGACY_DIR: yalnız testte, gerçek veriye dokunmadan taşımayı denemek için
  const legacyDir = process.env.APHOS_LEGACY_DIR
  const dataDir = app.getPath('userData')
  // Geliştirmede gerçek eski veri de kopyalanmaz (yalnız APHOS_LEGACY_DIR verilirse)
  if ((!selfTestOut && !devData) || legacyDir) {
    await migrateLegacyData(dataDir, legacyDir || join(app.getPath('appData'), 'Fatura Okuyucu')).catch((err) =>
      console.error('Eski veri taşınamadı', err),
    )
  }
  // Veritabanı; ilk açılışta eski JSON dosyası buraya taşınır
  storageReady = Storage.open(dataDir)
  storageReady.catch((err) => console.error('Veri deposu açılamadı', err))
  registerAppProtocol()
  registerIpc()
  applySavedTheme()
  createWindow()
  // Güvenlik ağı: otomatik test takılırsa kapanır. Örnek klasöründe ~30 fotoğraf var (examples/new case); test normalde
  // ~5 dakika sürüyor ama yavaş bir ilk çalıştırmada OCR 10 dakikayı aştı, sınır 20 dakika.
  if (selfTestOut) setTimeout(() => app.quit(), 1_200_000)
  else setTimeout(() => void dailyBackup().catch((err) => console.error('Otomatik yedek alınamadı', err)), 20_000)
})

app.on('window-all-closed', () => app.quit())
app.on('will-quit', () => {
  stopOcr()
  void stopPhoneServer()
  void storageReady?.then((s) => s.close()).catch(() => undefined)
  inbox?.stop()
})
