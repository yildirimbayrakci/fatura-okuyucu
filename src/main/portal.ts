// Entegratör portalı penceresi: mükellefin portalı Aphos içinde açılır. Her portal hesabının ayrı, kalıcı oturumu vardır
// ("Oturum açık kalsın" hatırlanır). Kayıtlı kullanıcı adı / şifre giriş formuna doldurulur ama gönderilmez: yanlış şifreyle
// tekrar tekrar denenip hesap kilitlenmesin, doğrulama kodu ya da güvenlik sorusu çıkarsa kullanıcı görsün.
// Portaldan indirilen her dosya Belgeler\Aphos\Portaldan Gelenler\<mükellef>\<tarih>\ altına kaydedilir; XML / ZIP / PDF o
// mükellefe içe aktarılır. Giriş ve indirme kullanıcının kendisi tarafından yapılır; Aphos portalın iç isteklerini kullanmaz.

import { BrowserWindow, session } from 'electron'
import { mkdirSync } from 'node:fs'
import { extname, join } from 'node:path'
import { portalUrl } from '../core/portals'
import type { PortalOpenRequest } from '../shared/api'
import { localDay, safeDir, uniqueFileName } from './fileNames'
import { getPortalPassword } from './secrets'

const IMPORTABLE = new Set(['.xml', '.zip', '.pdf'])

interface Ctx {
  req: PortalOpenRequest
  win?: BrowserWindow
}

const accounts = new Map<string, Ctx>()
const wiredSessions = new Set<string>()
let folder = ''
let onFile: (path: string, clientId: string, importable: boolean) => void = () => undefined
let hidden = false

export function initPortals(opts: { folder: string; onFile: typeof onFile; hidden?: boolean }) {
  folder = opts.folder
  onFile = opts.onFile
  hidden = !!opts.hidden
}

const partitionOf = (accountId: string) => `persist:portal-${accountId.replace(/[^a-zA-Z0-9_-]/g, '')}`

export function openPortal(req: PortalOpenRequest): { ok: boolean; error?: string } {
  const url = portalUrl(req.url)
  if (!url) return { ok: false, error: 'Portal adresi geçersiz' }
  const open = accounts.get(req.accountId)
  if (open?.win && !open.win.isDestroyed()) {
    open.req = req
    if (open.win.isMinimized()) open.win.restore()
    open.win.focus()
    return { ok: true }
  }
  const partition = partitionOf(req.accountId)
  wireSession(req.accountId, partition)
  const webPreferences = { partition, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false }
  const win = new BrowserWindow({ width: 1280, height: 860, show: !hidden, autoHideMenuBar: true, title: `${req.clientName} · portal`, webPreferences })
  const ctx: Ctx = { req, win }
  accounts.set(req.accountId, ctx)
  // Başlıkta hangi mükellefin portalı olduğu hep görünsün
  win.on('page-title-updated', (e, title) => {
    e.preventDefault()
    win.setTitle(`${ctx.req.clientName} · ${title}`)
  })
  // Portalın açtığı yeni sekmeler (PDF görüntüleme vb.) aynı oturumla ayrı pencerede
  win.webContents.setWindowOpenHandler(({ url: u }) =>
    /^https?:/i.test(u) ? { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences } } : { action: 'deny' },
  )
  win.webContents.on('did-finish-load', () => void fill(req.accountId))
  win.webContents.on('did-navigate-in-page', () => void fill(req.accountId))
  win.on('closed', () => {
    ctx.win = undefined
  })
  void win.loadURL(url)
  return { ok: true }
}

function wireSession(accountId: string, partition: string) {
  if (wiredSessions.has(partition)) return
  wiredSessions.add(partition)
  const ses = session.fromPartition(partition)
  ses.setPermissionRequestHandler((_wc, _permission, cb) => cb(false))
  ses.on('will-download', (_e, item) => {
    const req = accounts.get(accountId)?.req
    if (!req) return item.cancel()
    const dir = join(folder, safeDir(req.clientName), localDay())
    mkdirSync(dir, { recursive: true })
    const path = join(dir, uniqueFileName(dir, item.getFilename()))
    item.setSavePath(path)
    item.once('done', (_ev, state) => {
      if (state === 'completed') onFile(path, req.clientId, IMPORTABLE.has(extname(path).toLowerCase()))
    })
  })
}

// Sayfada çalışır: görünen şifre kutusunu ve ondan önceki kullanıcı adı kutusunu bulur, boşsa doldurur (React vb. için
// değer atayıcı + input/change olayı). Formu göndermez. Sayfa sonradan çiziliyorsa ~10 sn bekler.
const FILL_SCRIPT = `(async (user, pass) => {
  const visible = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length)
  const setValue = (el, v) => {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set
    if (setter) setter.call(el, v); else el.value = v
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  }
  for (let i = 0; i < 40; i++) {
    const pw = [...document.querySelectorAll('input[type=password]')].find(visible)
    if (pw) {
      const scope = pw.form || document
      const inputs = [...scope.querySelectorAll('input')].filter((el) => visible(el) && ['text', 'email', 'tel'].includes(el.type))
      const before = inputs.filter((el) => el.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING)
      const userEl = before[before.length - 1] || inputs[0]
      if (user && userEl && !userEl.value) setValue(userEl, user)
      if (pass && !pw.value) setValue(pw, pass)
      return true
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  return false
})`

async function fill(accountId: string) {
  const ctx = accounts.get(accountId)
  const win = ctx?.win
  if (!ctx || !win || win.isDestroyed()) return
  // Şifre yalnız hesabın kendi alan adında doldurulur (başka bir siteye yönlendirilse asla)
  let here = ''
  try {
    here = new URL(win.webContents.getURL()).hostname
  } catch {
    return
  }
  if (here !== new URL(ctx.req.url).hostname) return
  const password = getPortalPassword(accountId)
  if (!ctx.req.username && !password) return
  const script = `${FILL_SCRIPT}(${JSON.stringify(ctx.req.username ?? '')}, ${JSON.stringify(password ?? '')})`
  await win.webContents.executeJavaScript(script, true).catch(() => undefined)
}

export function portalWindowFor(accountId: string): BrowserWindow | undefined {
  const w = accounts.get(accountId)?.win
  return w && !w.isDestroyed() ? w : undefined
}

/** Hesap silinince: pencereyi kapatır, oturum verilerini (çerezler vb.) siler. */
export async function forgetPortal(accountId: string) {
  portalWindowFor(accountId)?.close()
  accounts.delete(accountId)
  await session.fromPartition(partitionOf(accountId)).clearStorageData()
}

export function closeAllPortals() {
  for (const { win } of accounts.values()) if (win && !win.isDestroyed()) win.close()
}
