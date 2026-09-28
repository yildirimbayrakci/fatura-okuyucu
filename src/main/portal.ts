// Entegratör portalı: mükellef sekmesinin "Portal" bölümünde, Aphos penceresinin içinde (WebContentsView) açılır. Her portal
// hesabının ayrı, kalıcı oturumu vardır ("Oturum açık kalsın" hatırlanır). Sekme değişince görünüm gizlenir ama kapanmaz: portalda
// açık sayfa ve oturum korunur. Kayıtlı kullanıcı adı / şifre giriş formuna doldurulur ama gönderilmez: yanlış şifreyle tekrar
// tekrar denenip hesap kilitlenmesin, doğrulama kodu ya da güvenlik sorusu çıkarsa kullanıcı görsün.
// Portaldan indirilen her dosya Aphos\Portaldan Gelenler\<mükellef>\<tarih>\ altına kaydedilir; indirme olayları arayüze gider
// (indirme şeridi + bildirim), biten XML / ZIP / PDF o mükellefe içe aktarılır. Giriş ve indirme kullanıcının kendisi tarafından
// yapılır; Aphos portalın iç isteklerini kullanmaz.

import { BrowserWindow, WebContentsView, session, type Event, type Input, type WebContents } from 'electron'
import { mkdirSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { portalUrl } from '../core/portals'
import { IPC, type AppShortcut, type PortalBounds, type PortalDownload, type PortalNavAction, type PortalOpenRequest, type PortalState } from '../shared/api'
import { localDay, safeDir, uniqueFileName } from './fileNames'
import { getPortalPassword } from './secrets'

const IMPORTABLE = new Set(['.xml', '.zip', '.pdf'])

interface Ctx {
  req: PortalOpenRequest
  view: WebContentsView
}

const accounts = new Map<string, Ctx>()
const wiredSessions = new Set<string>()
/** Portalın açtığı ayrı pencereler (PDF görüntüleme vb.); ana pencere kapanınca kapanır */
const popups = new Set<BrowserWindow>()
let folder = ''
let host: () => BrowserWindow | undefined = () => undefined
let send: (channel: string, ...args: unknown[]) => void = () => undefined
let hidden = false
/** Şu an görünen portal hesabı (yoksa null): klavye odağı yalnız o zaman portalda kalabilir */
let shown: string | null = null
let lastBounds = { x: 0, y: 0, width: 1200, height: 800 }
let seq = 0

export function initPortals(opts: {
  folder: string
  host: () => BrowserWindow | undefined
  send: (channel: string, ...args: unknown[]) => void
  hidden?: boolean
}) {
  folder = opts.folder
  host = opts.host
  send = opts.send
  hidden = !!opts.hidden
}

const partitionOf = (accountId: string) => `persist:portal-${accountId.replace(/[^a-zA-Z0-9_-]/g, '')}`

const alive = (ctx: Ctx | undefined): ctx is Ctx => !!ctx && !ctx.view.webContents.isDestroyed()

function report(accountId: string) {
  const ctx = accounts.get(accountId)
  if (!alive(ctx)) return
  const wc = ctx.view.webContents
  const state: PortalState = {
    accountId,
    url: wc.getURL(),
    title: wc.getTitle(),
    loading: wc.isLoading(),
    canGoBack: wc.navigationHistory.canGoBack(),
    canGoForward: wc.navigationHistory.canGoForward(),
  }
  send(IPC.portalState, state)
}

/** Portal görünümünü hazırlar (yoksa oluşturup giriş sayfasını yükler). Görünüm showPortal ile gösterilir. */
export function openPortal(req: PortalOpenRequest): { ok: boolean; error?: string } {
  const url = portalUrl(req.url)
  if (!url) return { ok: false, error: 'Portal adresi geçersiz' }
  const open = accounts.get(req.accountId)
  if (alive(open)) {
    open.req = req
    report(req.accountId)
    return { ok: true }
  }
  const win = host()
  if (!win) return { ok: false, error: 'Aphos penceresi yok' }
  const partition = partitionOf(req.accountId)
  wireSession(req.accountId, partition)
  // backgroundThrottling kapalı: gizliyken de çizmeye devam eder, yeniden gösterilince boş (beyaz) kare görünmez
  const webPreferences = { partition, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, backgroundThrottling: false }
  const view = new WebContentsView({ webPreferences })
  view.setBackgroundColor('#ffffff')
  view.setVisible(false)
  view.setBounds(lastBounds)
  win.contentView.addChildView(view)
  const ctx: Ctx = { req, view }
  accounts.set(req.accountId, ctx)
  const wc = view.webContents
  // Portalın açtığı yeni sekmeler (PDF görüntüleme vb.) aynı oturumla ayrı pencerede. Pencere gizli açılır, bir sayfa yüklenince
  // gösterilir: bazı portallar (Trendyol) indirmeyi yeni pencerede başlatır; o pencere hiç görünmez ve indirme bitince kapanır.
  wc.setWindowOpenHandler(({ url: u }) =>
    /^https?:/i.test(u)
      ? { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, show: false, title: `${ctx.req.clientName} · portal`, webPreferences } }
      : { action: 'deny' },
  )
  wc.on('did-create-window', (w) => {
    popups.add(w)
    w.on('closed', () => popups.delete(w))
    w.webContents.once('did-navigate', () => {
      if (!hidden && !w.isDestroyed()) w.show()
    })
  })
  wc.on('did-finish-load', () => void fill(req.accountId))
  wc.on('did-navigate-in-page', () => void fill(req.accountId))
  for (const ev of ['did-start-loading', 'did-stop-loading', 'did-navigate', 'did-navigate-in-page', 'page-title-updated', 'did-fail-load'] as const)
    wc.on(ev as 'did-start-loading', () => report(req.accountId))
  wc.on('before-input-event', (e, input) => onKey(e, input, req.accountId))
  void wc.loadURL(url)
  return { ok: true }
}

/** Görünümü arayüzdeki yerine koyar ve gösterir; diğer portal görünümleri gizlenir. */
export function showPortal(accountId: string, b: PortalBounds, focus = false): boolean {
  const ctx = accounts.get(accountId)
  const win = host()
  if (!alive(ctx) || !win) return false
  for (const [id, other] of accounts) if (id !== accountId && alive(other)) other.view.setVisible(false)
  // Arayüz yakınlaştırılmışsa CSS pikseli pencere pikselinden farklıdır
  const z = win.webContents.getZoomFactor()
  lastBounds = { x: Math.round(b.x * z), y: Math.round(b.y * z), width: Math.max(0, Math.round(b.width * z)), height: Math.max(0, Math.round(b.height * z)) }
  if (!win.contentView.children.includes(ctx.view)) win.contentView.addChildView(ctx.view)
  ctx.view.setBounds(lastBounds)
  ctx.view.setVisible(true)
  shown = accountId
  if (focus) ctx.view.webContents.focus()
  report(accountId)
  return true
}

export function hidePortal(accountId?: string) {
  for (const [id, ctx] of accounts) if ((!accountId || id === accountId) && alive(ctx)) ctx.view.setVisible(false)
  if (!accountId || accountId === shown) shown = null
  // Klavye portalda kalmasın
  const win = host()
  if (win && !win.isDestroyed()) win.webContents.focus()
}

export function portalNav(accountId: string, action: PortalNavAction) {
  const ctx = accounts.get(accountId)
  if (!alive(ctx)) return
  const wc = ctx.view.webContents
  if (action === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack()
  else if (action === 'forward' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward()
  else if (action === 'reload') wc.reload()
  else if (action === 'stop') wc.stop()
  else if (action === 'home') {
    const url = portalUrl(ctx.req.url)
    if (url) void wc.loadURL(url)
  }
}

/** Portaldayken: Alt+←/→ geri / ileri, F5 yenile; sekme kısayolları (Ctrl+Tab, Ctrl+W, Ctrl+T, Ctrl+K) Aphos'a gider. */
function onKey(e: Event, input: Input, accountId: string) {
  if (input.type !== 'keyDown') return
  const k = input.key.toLowerCase()
  const ctrl = input.control || input.meta
  let nav: PortalNavAction | undefined
  if (input.alt && k === 'arrowleft') nav = 'back'
  else if (input.alt && k === 'arrowright') nav = 'forward'
  else if (k === 'f5' || (ctrl && k === 'r')) nav = 'reload'
  if (nav) {
    e.preventDefault()
    portalNav(accountId, nav)
    return
  }
  if (!ctrl) return
  const shortcut: AppShortcut | undefined =
    k === 'tab'
      ? input.shift
        ? 'prevTab'
        : 'nextTab'
      : k === 'pageup'
        ? 'prevTab'
        : k === 'pagedown'
          ? 'nextTab'
          : k === 'w'
            ? 'closeTab'
            : k === 't'
              ? 'newTab'
              : k === 'k'
                ? 'palette'
                : undefined
  if (!shortcut) return
  e.preventDefault()
  host()?.webContents.focus()
  send(IPC.shortcut, shortcut)
}

function wireSession(accountId: string, partition: string) {
  if (wiredSessions.has(partition)) return
  wiredSessions.add(partition)
  const ses = session.fromPartition(partition)
  ses.setPermissionRequestHandler((_wc, _permission, cb) => cb(false))
  ses.on('will-download', (_e, item, source) => {
    const req = accounts.get(accountId)?.req
    if (!req) return item.cancel()
    // Yalnız indirme için açılmış (hiç sayfa göstermemiş) portal penceresi indirme bitince kapanır
    const popup = source && !source.isDestroyed() ? BrowserWindow.fromWebContents(source) : null
    if (popup && popups.has(popup) && !popup.isVisible())
      item.once('done', () => {
        if (!popup.isDestroyed()) popup.close()
      })
    const dir = join(folder, safeDir(req.clientName), localDay())
    mkdirSync(dir, { recursive: true })
    const path = join(dir, uniqueFileName(dir, item.getFilename()))
    item.setSavePath(path)
    const base = {
      id: `d${Date.now()}-${++seq}`,
      accountId,
      clientId: req.clientId,
      fileName: basename(path),
      path,
      importable: IMPORTABLE.has(extname(path).toLowerCase()),
    }
    const post = (state: PortalDownload['state']) =>
      send(IPC.portalDownload, { ...base, state, received: item.getReceivedBytes(), total: item.getTotalBytes() } satisfies PortalDownload)
    post('progress')
    let last = 0
    item.on('updated', () => {
      if (Date.now() - last < 300) return
      last = Date.now()
      post('progress')
    })
    item.once('done', (_ev, state) => post(state === 'completed' ? 'completed' : state === 'cancelled' ? 'cancelled' : 'failed'))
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
  if (!alive(ctx)) return
  const wc = ctx.view.webContents
  // Şifre yalnız hesabın kendi alan adında doldurulur (başka bir siteye yönlendirilse asla)
  let here = ''
  try {
    here = new URL(wc.getURL()).hostname
  } catch {
    return
  }
  if (here !== new URL(ctx.req.url).hostname) return
  const password = getPortalPassword(accountId)
  if (!ctx.req.username && !password) return
  const script = `${FILL_SCRIPT}(${JSON.stringify(ctx.req.username ?? '')}, ${JSON.stringify(password ?? '')})`
  await wc.executeJavaScript(script, true).catch(() => undefined)
}

/**
 * Görünen portal sayfasının anlık görüntüsü (JPEG data URL). Aphos'un açılır menüsü / penceresi portalın üstüne gelince görünüm
 * gizlenir (yerel görünüm her zaman en üstte çizilir); arayüz bu görüntüyü yer tutucuda gösterir, sayfa boş kalmaz.
 */
export async function snapshotPortal(accountId: string): Promise<string | null> {
  const ctx = accounts.get(accountId)
  if (!alive(ctx) || shown !== accountId) return null
  try {
    const img = await ctx.view.webContents.capturePage()
    return img.isEmpty() ? null : `data:image/jpeg;base64,${img.toJPEG(85).toString('base64')}`
  } catch {
    return null
  }
}

/** Görünür bir portal var mı (pencere öne gelince klavye odağı Aphos'a mı verilsin kararı için). */
export function portalShown(): boolean {
  return !!shown && alive(accounts.get(shown))
}

/** Otomatik test: portal görünümünün sayfası. */
export function portalContentsFor(accountId: string): WebContents | undefined {
  const ctx = accounts.get(accountId)
  return alive(ctx) ? ctx.view.webContents : undefined
}

function destroy(ctx: Ctx) {
  const win = host()
  if (win && !win.isDestroyed() && win.contentView.children.includes(ctx.view)) win.contentView.removeChildView(ctx.view)
  if (!ctx.view.webContents.isDestroyed()) ctx.view.webContents.close()
}

/** Hesap silinince: görünümü kapatır, oturum verilerini (çerezler vb.) siler. */
export async function forgetPortal(accountId: string) {
  const ctx = accounts.get(accountId)
  if (ctx) destroy(ctx)
  accounts.delete(accountId)
  if (shown === accountId) shown = null
  await session.fromPartition(partitionOf(accountId)).clearStorageData()
}

/** Ana pencere kapanınca: portal görünümleri ve açtıkları pencereler kapanır (uygulama arkada açık kalmasın). */
export function closeAllPortals() {
  for (const ctx of accounts.values()) if (!ctx.view.webContents.isDestroyed()) ctx.view.webContents.close()
  accounts.clear()
  for (const w of popups) if (!w.isDestroyed()) w.close()
}
