// Sekmeler (tarayıcı sekmesi gibi): her sayfa ve her mükellef en çok bir sekmede açılır. Sol menü sayfayı sekme olarak açar
// (açıksa ona geçer), mükellef sekmesi mükellefin sayfasıdır (Belgeler · Rapor · Portal). Yeni sekme etkin sekmenin yanına açılır.
// Her sekme kendi süzgecini ve açık belgesini tutar; dönem uygulama genelindedir. Açık sekmeler bu bilgisayarda hatırlanır.

import { DEFAULT_FILTERS, type InvoiceFilters } from './filters'

export type PageId = 'dashboard' | 'invoices' | 'clients' | 'reports' | 'tools' | 'categories' | 'parties' | 'settings'
/** Mükellef sekmesinin bölümü: belgeler, dönem raporu ya da bir portal hesabı (portal:<hesap id>) */
export type ClientSection = 'docs' | 'report' | `portal:${string}`

export interface Tab {
  /** page:<sayfa> ya da client:<mükellef id> */
  id: string
  /** Sekmenin süzgeci; period alanı kullanılmaz (dönem uygulama genelinde) */
  filters: InvoiceFilters
  /** Açık belge (satır anahtarı) */
  selectedKey: string | null
  /** Yalnız mükellef sekmesinde */
  section: ClientSection
}

export interface TabsState {
  tabs: Tab[]
  active: string
}

const PAGES: PageId[] = ['dashboard', 'invoices', 'clients', 'reports', 'tools', 'categories', 'parties', 'settings']
const TABS_KEY = 'aphos.tabs'
/** Eski sürüm: yalnız mükellef sekmeleri (id listesi) */
const OLD_TABS_KEY = 'aphos.clientTabs'

export const pageTabId = (p: PageId) => `page:${p}`
export const clientTabId = (clientId: string) => `client:${clientId}`
export const HOME_TAB = pageTabId('dashboard')

/** Mükellef sekmesiyse mükellef id'si */
export function tabClient(id: string): string | null {
  return id.startsWith('client:') ? id.slice(7) : null
}

export function tabPage(id: string): PageId | null {
  const p = id.startsWith('page:') ? (id.slice(5) as PageId) : null
  return p && PAGES.includes(p) ? p : null
}

export const validTabId = (id: string) => !!tabPage(id) || !!tabClient(id)

export function newTab(id: string): Tab {
  return { id, filters: { ...DEFAULT_FILTERS, client: tabClient(id) ?? 'all' }, selectedKey: null, section: 'docs' }
}

/** Sekmeyi açar: açıksa ona geçer (patch uygulanır), değilse etkin sekmenin sağına ekler. */
export function openTab(s: TabsState, id: string, patch?: (t: Tab) => Partial<Tab>): TabsState {
  const existing = s.tabs.find((t) => t.id === id)
  const base = existing ?? newTab(id)
  const next = patch ? { ...base, ...patch(base) } : base
  if (existing) return { tabs: s.tabs.map((t) => (t.id === id ? next : t)), active: id }
  const at = s.tabs.findIndex((t) => t.id === s.active)
  const tabs = [...s.tabs]
  tabs.splice(at < 0 ? tabs.length : at + 1, 0, next)
  return { tabs, active: id }
}

/** Sekmeyi kapatır; etkin sekme kapanırsa sağındaki (yoksa solundaki) etkin olur. Son sekme kapanınca Pano açılır. */
export function closeTab(s: TabsState, id: string): TabsState {
  const at = s.tabs.findIndex((t) => t.id === id)
  if (at < 0) return s
  const tabs = s.tabs.filter((t) => t.id !== id)
  if (!tabs.length) return { tabs: [newTab(HOME_TAB)], active: HOME_TAB }
  const active = s.active === id ? tabs[Math.min(at, tabs.length - 1)].id : s.active
  return { tabs, active }
}

export type CloseKind = 'others' | 'right' | 'clients' | 'all'

/**
 * Sekmenin sağ tık menüsü: diğerlerini / sağdakileri / mükellef sekmelerini / hepsini kapatır. Etkin sekme kapanırsa tıklanan sekme
 * (kaldıysa) etkin olur; hiç sekme kalmazsa Pano açılır.
 */
export function closeGroup(s: TabsState, kind: CloseKind, id: string): TabsState {
  const at = s.tabs.findIndex((t) => t.id === id)
  if (at < 0 && (kind === 'others' || kind === 'right')) return s
  const tabs = s.tabs.filter((t, i) => (kind === 'others' ? t.id === id : kind === 'right' ? i <= at : kind === 'clients' ? !tabClient(t.id) : false))
  if (!tabs.length) return { tabs: [newTab(HOME_TAB)], active: HOME_TAB }
  if (tabs.length === s.tabs.length) return s
  const active = tabs.some((t) => t.id === s.active) ? s.active : (tabs.find((t) => t.id === id) ?? tabs[tabs.length - 1]).id
  return { tabs, active }
}

/** Sürükle-bırak: sekmeyi hedef sekmenin yerine taşır. */
export function moveTab(s: TabsState, id: string, targetId: string): TabsState {
  const from = s.tabs.findIndex((t) => t.id === id)
  const to = s.tabs.findIndex((t) => t.id === targetId)
  if (from < 0 || to < 0 || from === to) return s
  const tabs = [...s.tabs]
  const [t] = tabs.splice(from, 1)
  tabs.splice(to, 0, t)
  return { ...s, tabs }
}

/** Sıradaki / önceki sekme (Ctrl+Tab, Ctrl+Shift+Tab); uçlarda başa / sona döner. */
export function cycleTab(s: TabsState, step: 1 | -1): TabsState {
  const at = s.tabs.findIndex((t) => t.id === s.active)
  if (at < 0 || s.tabs.length < 2) return s
  return { ...s, active: s.tabs[(at + step + s.tabs.length) % s.tabs.length].id }
}

/** Kayıtlı sekmeler; yoksa Pano + eski sürümün mükellef sekmeleri. */
export function loadTabs(): TabsState {
  const read = (key: string): unknown => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? 'null')
    } catch {
      return null
    }
  }
  const saved = read(TABS_KEY) as { ids?: unknown; active?: unknown } | null
  let ids: string[] = []
  let active = HOME_TAB
  if (saved && Array.isArray(saved.ids)) {
    ids = saved.ids.filter((x): x is string => typeof x === 'string' && validTabId(x))
    if (typeof saved.active === 'string') active = saved.active
  } else {
    const old = read(OLD_TABS_KEY)
    ids = [HOME_TAB, ...(Array.isArray(old) ? old.filter((x): x is string => typeof x === 'string' && !!x).map(clientTabId) : [])]
  }
  ids = [...new Set(ids)]
  if (!ids.length) ids = [HOME_TAB]
  if (!ids.includes(active)) active = ids[0]
  return { tabs: ids.map(newTab), active }
}

export function saveTabs(s: TabsState) {
  try {
    localStorage.setItem(TABS_KEY, JSON.stringify({ ids: s.tabs.map((t) => t.id), active: s.active }))
  } catch {
    // depolama yok: yalnız bu oturum
  }
}
