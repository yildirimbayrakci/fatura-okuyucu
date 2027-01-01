import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { AppShortcut } from '../../shared/api'
import { clientFolder } from '../../core/archive'
import { inPeriod, previousMonth, shiftPeriod } from '../../core/dashboard'
import { displayName } from '../../core/nameCase'
import { CONVERTERS, listKind } from '../../core/convert'
import { buildExportPayload } from '../../core/exportPayload'
import { newId } from '../../core/db'
import { docKind } from '../../core/docTypes'
import { buildTemplateExport, templateExportFileName } from '../../core/templateExport'
import { findRow, suggestClients } from '../../core/report'
import { api } from './api'
import { Blerp, celebrate, toggleBlerp } from './blerp'
import { ClientSections } from './components/ClientSections'
import { CommandPalette, ShortcutSheet, type Command } from './components/CommandPalette'
import { ImportDialog } from './components/ImportDialog'
import { PhoneDialog } from './components/PhoneDialog'
import { PortalPane } from './components/PortalPane'
import { ProcessMode } from './components/ProcessMode'
import { TabBar } from './components/TabBar'
import { ask, DialogHost } from './components/dialogs'
import { Toasts } from './components/ui'
import { dragOut } from './dragOut'
import { DEFAULT_FILTERS, type InvoiceFilters } from './filters'
import { periodLabel, sleep } from './format'
import {
  IconBriefcase,
  IconChart,
  IconFilePlus,
  IconFolder,
  IconGrid,
  IconInvoices,
  IconDown,
  IconKeyboard,
  IconRight,
  IconPhone,
  IconRefresh,
  IconSearch,
  IconSettings,
  IconTag,
  IconTool,
  IconUpload,
  IconUsers,
  IconX,
} from './icons'
import { useImporter } from './importer'
import { ClientSectionsContext, NavContext, type Nav } from './nav'
import { CategoriesPage } from './pages/CategoriesPage'
import { ClientsPage } from './pages/ClientsPage'
import { DashboardPage } from './pages/DashboardPage'
import { InvoicesPage } from './pages/InvoicesPage'
import { PartiesPage } from './pages/PartiesPage'
import { ReportsPage } from './pages/ReportsPage'
import { SettingsPage } from './pages/SettingsPage'
import { TOOL_DROP_EVENT, ToolsPage } from './pages/ToolsPage'
import { setPortalState, upsertDownload } from './portalStore'
import { useStore } from './store'
import {
  clientTabId,
  closeGroup,
  closeTab,
  cycleTab,
  loadTabs,
  moveTab,
  openTab,
  pageTabId,
  saveTabs,
  tabClient,
  tabPage,
  type ClientSection,
  type PageId,
  type TabsState,
} from './tabs'
import { setTheme, useTheme } from './theme'
import { THEMES } from './themes'
import { updateText, useUpdateStatus } from './update'

const PERIOD_KEY = 'aphos.period'

/** Açılış dönemi: en son bakılan dönem; ilk açılışta bir önceki ay (Eylül'de Ağustos işlenir). */
function initialPeriod(): string {
  try {
    const v = localStorage.getItem(PERIOD_KEY)
    if (v && /^(all|\d{4}(-\d{2})?)$/.test(v)) return v
  } catch {
    // depolama yok: varsayılan
  }
  return previousMonth()
}

function savePeriod(p: string) {
  try {
    localStorage.setItem(PERIOD_KEY, p)
  } catch {
    // depolama yok: yalnız bu oturum
  }
}

// StrictMode geliştirme modunda efektleri iki kez çalıştırır; dinleyiciler yalnızca bir kez kaydedilmeli.
/** Otomatik test: çekmecedeki sekmeye tıklar. */
/** Belge panelinde belgeyi göster (gizliyken şerit) / gizle (görüntüleyici çubuğundaki düğme) */
function setDrawerDoc(open: boolean) {
  document.querySelector<HTMLButtonElement>(open ? '.drawer .drawer-doc-bar' : '.drawer .viewer-collapse')?.click()
}

/** Otomatik test: React denetimli kutuya yazar (değer + input olayı). */
function typeInto(selector: string, text: string) {
  const input = document.querySelector<HTMLInputElement>(selector)
  if (!input) return
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, text)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

/** Otomatik test: öğe görünene kadar bekler; t0'dan geçen süre (ms), 10 sn'de -1. */
async function waitFor(selector: string, t0: number): Promise<number> {
  while (!document.querySelector(selector)) {
    if (performance.now() - t0 > 10_000) return -1
    await new Promise((r) => setTimeout(r, 20))
  }
  return Math.round(performance.now() - t0)
}

/** Otomatik test: tuvalin boyutu ve beyaz olmayan piksel oranı (sayfa gerçekten çizildi mi?). */
function canvasInfo(selector: string) {
  const c = document.querySelector<HTMLCanvasElement>(selector)
  if (!c) return null
  const ctx = c.getContext('2d')
  const d = ctx && c.width && c.height ? ctx.getImageData(0, 0, c.width, c.height).data : undefined
  let ink = 0
  if (d) for (let i = 0; i < d.length; i += 4 * 97) if (d[i] < 200 || d[i + 1] < 200 || d[i + 2] < 200) ink++
  return { w: c.width, h: c.height, ink, opacity: c.style.opacity, loading: !!c.parentElement?.querySelector('.page-loading') }
}

/** Otomatik test: çekmecenin kenarını verilen x konumuna sürükler. */
function dragResizer(toX: number) {
  const h = document.querySelector<HTMLElement>('.drawer-resizer')
  if (!h) return
  const r = h.getBoundingClientRect()
  const opts = { bubbles: true, pointerId: 1, button: 0, isPrimary: true }
  h.dispatchEvent(new PointerEvent('pointerdown', { ...opts, clientX: r.left + 2, clientY: 300 }))
  h.dispatchEvent(new PointerEvent('pointermove', { ...opts, clientX: toX, clientY: 300 }))
  h.dispatchEvent(new PointerEvent('pointerup', { ...opts, clientX: toX, clientY: 300 }))
}

let selfTestRegistered = false
let phoneRegistered = false
let inboxRegistered = false
let portalRegistered = false
let shortcutRegistered = false
let updateChecked = false

async function installUpdate() {
  const ok = await ask({
    title: 'Güncellemeyi kur',
    message: 'Aphos kapanıp yeni sürüm kurulacak ve yeniden açılacak. Verileriniz korunur.',
    ok: 'Kur ve yeniden başlat',
  })
  if (ok) void api.updateInstall()
}

/**
 * Kenar çubuğu: üstte gruplanmamış ana sayfalar, altında adlı gruplar (katlanabilir). Her öğe sayfayı sekmede açar (açıksa ona
 * geçer). Yeni sayfalar gruplara eklenir; ana küme dört sayfada kalır. Ayarlar en altta.
 */
const NAV: { id: PageId; label: string; icon: ReactNode; group?: string }[] = [
  { id: 'dashboard', label: 'Pano', icon: <IconGrid size={18} /> },
  { id: 'invoices', label: 'Belgeler', icon: <IconInvoices size={18} /> },
  { id: 'clients', label: 'Mükellefler', icon: <IconBriefcase size={18} /> },
  { id: 'reports', label: 'Raporlar', icon: <IconChart size={18} /> },
  { id: 'categories', label: 'Kategoriler', icon: <IconTag size={18} />, group: 'Tanımlar' },
  { id: 'parties', label: 'Cariler', icon: <IconUsers size={18} />, group: 'Tanımlar' },
  { id: 'tools', label: 'Excel dönüştürücü', icon: <IconTool size={18} />, group: 'Araçlar' },
]
const NAV_GROUPS = [...new Set(NAV.flatMap((n) => (n.group ? [n.group] : [])))]
/** Sekme çubuğundaki sayfa sekmelerinin adı ve simgesi */
const PAGE_META = Object.fromEntries([
  ...NAV.map((n) => [n.id, { label: n.label, icon: <span className="ctab-icon">{n.icon}</span> }]),
  [
    'settings',
    {
      label: 'Ayarlar',
      icon: (
        <span className="ctab-icon">
          <IconSettings size={18} />
        </span>
      ),
    },
  ],
]) as Record<PageId, { label: string; icon: ReactNode }>
const NAV_KEY = 'aphos.navClosed'

function loadNavClosed(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(NAV_KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

export function App() {
  const store = useStore()
  const { db, rows, ready, loadError } = store
  const storeRef = useRef(store)
  storeRef.current = store
  const { run, state: importState, close: closeImport, batches, focus, showBatch } = useImporter()
  const [tabsState, setTabsState] = useState<TabsState>(loadTabs)
  const [period, setPeriod] = useState(initialPeriod)
  const [dragging, setDragging] = useState(false)
  const [phoneOpen, setPhoneOpen] = useState(false)
  const [processing, setProcessing] = useState<{ queue: string[]; start: number; title: string } | null>(null)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [editRequest, setEditRequest] = useState<{ id: string; n: number } | null>(null)
  const theme = useTheme()
  const [pickerOpen, setPickerOpen] = useState(false)
  // Gizli sürpriz (blerp.tsx): "A" logosuna art arda 5 tıklama açar (video hemen bir kez oynar) / kapatır
  const brandClicks = useRef({ n: 0, at: 0 })
  const brandClick = () => {
    const now = Date.now()
    const c = brandClicks.current
    c.n = now - c.at < 600 ? c.n + 1 : 1
    c.at = now
    if (c.n < 5) return
    c.n = 0
    if (toggleBlerp()) {
      storeRef.current.toast('Sürpriz açıldı: yükleme ve dışa aktarma bitince oynar', 'success')
      celebrate()
    } else storeRef.current.toast('Sürpriz kapandı', 'info')
  }
  const [navClosed, setNavClosed] = useState<string[]>(loadNavClosed)
  const dragDepth = useRef(0)

  // Etkin sekme: sayfa ya da mükellef; her sekme kendi süzgecini ve açık belgesini tutar, dönem ortaktır
  const activeTab = tabsState.tabs.find((t) => t.id === tabsState.active) ?? tabsState.tabs[0]
  const activeClientId = tabClient(activeTab.id)
  const page: PageId | 'client' = activeClientId ? 'client' : (tabPage(activeTab.id) ?? 'dashboard')
  const activeFilters = useMemo(() => ({ ...activeTab.filters, period }), [activeTab.filters, period])
  const activeRef = useRef(activeTab)
  activeRef.current = activeTab
  // Kategoriler / Cariler kural kapsamı en son bakılan mükellefle açılır
  const lastClient = useRef('all')
  if (activeClientId) lastClient.current = activeClientId
  // Sürükle-bırak dinleyicisi bir kez kurulur; mükellef sekmesindeyken yüklenenler o mükellefe atanır.
  const importClient = useRef<string | undefined>(undefined)
  importClient.current = activeClientId && db.settings.clients.some((c) => c.id === activeClientId) ? activeClientId : undefined

  // Sekme açma: sayfa, mükellef, süzgeçli liste (sayfalar useNav ile de çağırır). Yalnız işlevsel güncelleme ve ref kullanır.
  const nav = useMemo<Nav>(() => {
    const openClient: Nav['openClient'] = (clientId, opts = {}) =>
      setTabsState((s) =>
        openTab(s, clientTabId(clientId), () =>
          opts.filters
            ? { section: opts.section ?? 'docs', filters: { ...DEFAULT_FILTERS, ...opts.filters, client: clientId }, selectedKey: null }
            : opts.section
              ? { section: opts.section }
              : {},
        ),
      )
    return {
      openPage: (p) => setTabsState((s) => openTab(s, pageTabId(p))),
      openClient,
      openList: (patch) => {
        if (patch.period) setPeriod(patch.period)
        const client = patch.client
        if (client && storeRef.current.getDb().settings.clients.some((c) => c.id === client)) return openClient(client, { filters: patch })
        setTabsState((s) =>
          openTab(s, pageTabId('invoices'), () => ({
            filters: { ...DEFAULT_FILTERS, ...patch, client: client === 'none' ? 'none' : 'all' },
            selectedKey: null,
          })),
        )
      },
    }
  }, [])

  /** Etkin sekmenin süzgeci: dönem geneldir; mükellef değişirse o mükellefin sekmesine gidilir. */
  const setActiveFilters = useCallback(
    (f: InvoiceFilters) => {
      setPeriod(f.period)
      const t = activeRef.current
      const cid = tabClient(t.id)
      const leaves = cid ? f.client !== cid : tabPage(t.id) === 'invoices' && f.client !== 'all' && f.client !== 'none'
      if (leaves) return nav.openList(f)
      setTabsState((s) => ({ ...s, tabs: s.tabs.map((x) => (x.id === t.id ? { ...x, filters: f } : x)) }))
    },
    [nav],
  )
  const setSelectedKey = useCallback(
    (k: string | null) =>
      setTabsState((s) => {
        const t = s.tabs.find((x) => x.id === s.active)
        if (!t || t.selectedKey === k) return s
        return { ...s, tabs: s.tabs.map((x) => (x === t ? { ...x, selectedKey: k } : x)) }
      }),
    [],
  )
  const setSection = (section: ClientSection) =>
    setTabsState((s) => ({ ...s, tabs: s.tabs.map((x) => (x.id === s.active ? { ...x, section, selectedKey: null } : x)) }))
  const editClient = (id: string) => {
    setEditRequest({ id, n: Date.now() })
    nav.openPage('clients')
  }

  // Telefondan gelen her fotoğraf arka planda (pencere açmadan) okunur; mükellef telefonda seçilir.
  useEffect(() => {
    if (phoneRegistered) return
    phoneRegistered = true
    api.onPhoneFile((path, clientId) => void run([path], { quiet: true, clientId, origin: 'phone' }))
  }, [run])

  // Portal: sayfa durumu (araç çubuğu) ve indirmeler. Biten belge (XML / ZIP / PDF) o mükellefe aktarılır; indirme şeridi her adımı
  // gösterir, sonuç ayrıca bildirilir. Belge olmayan dosya (Excel vb.) yalnız kaydedilir.
  useEffect(() => {
    if (portalRegistered) return
    portalRegistered = true
    api.onPortalState(setPortalState)
    api.onPortalDownload((d) => {
      if (d.state === 'progress') return upsertDownload(d.id, { ...d, status: 'downloading' })
      if (d.state !== 'completed') return upsertDownload(d.id, { ...d, status: d.state })
      if (!d.importable) {
        upsertDownload(d.id, { ...d, status: 'saved' })
        storeRef.current.toast(`Portaldan indirilen ${d.fileName} kaydedildi (belge değil, içe aktarılmadı)`, 'info', {
          label: 'Klasörü aç',
          run: () => void api.showInFolder(d.path),
        })
        return
      }
      upsertDownload(d.id, { ...d, status: 'reading' })
      void run([d.path], {
        quiet: true,
        clientId: d.clientId,
        origin: 'portal',
        onDone: (s, newKeys) => {
          const docs = s.outcomes.reduce((n, o) => n + o.invoices, 0)
          const o = s.outcomes.find((x) => x.error || !x.invoices)
          upsertDownload(d.id, {
            status: !docs ? 'problem' : newKeys.length ? 'imported' : 'existing',
            docs,
            added: newKeys.length,
            message: o ? (o.error ?? o.problems[0] ?? 'Belge bulunamadı') : undefined,
            batchId: s.batchId,
          })
        },
      })
    })
  }, [run])

  // Gelen kutusu (Aphos\Gelen Kutusu): Gezgin'de yapıştırılan dosyalar arka planda aktarılır. Belge çıkmayan dosya "_Okunamadı",
  // hepsi zaten kayıtlı olan "_Zaten kayıtlı" alt klasörüne alınır; aktarılanları Belgeler klasörüne arşiv taşır.
  useEffect(() => {
    if (inboxRegistered) return
    inboxRegistered = true
    api.onInboxFile(
      (path, clientId) =>
        void run([path], {
          quiet: true,
          clientId,
          origin: 'inbox',
          onDone: (s, newKeys) => {
            const o = s.outcomes[0]
            if (!o || o.error || !o.invoices) void api.inboxSetAside(path, 'Okunamadı')
            else if (!newKeys.length) void api.inboxSetAside(path, 'Zaten kayıtlı')
            else if (storeRef.current.getDb().settings.archive?.off) void api.inboxSetAside(path, 'Aktarıldı')
          },
        }),
    )
  }, [run])
  const inboxClients = useMemo(
    () => db.settings.clients.map((c) => ({ id: c.id, folder: clientFolder(c), name: c.name, taxIds: c.taxIds })),
    [db.settings.clients],
  )
  useEffect(() => {
    if (!ready || loadError) return
    if (db.settings.inbox === 'off') void api.inboxStop()
    else void api.inboxStart(inboxClients).catch((err: Error) => storeRef.current.toast(`Gelen kutusu başlatılamadı: ${err.message}`, 'error'))
  }, [ready, loadError, inboxClients, db.settings.inbox])

  // Güncelleme: açılıştan biraz sonra (Ayarlar'da kapatılmadıysa) sessizce denetlenir; indirilince haber verilir.
  const upd = useUpdateStatus()
  useEffect(() => {
    if (!ready || updateChecked) return
    updateChecked = true
    if (db.settings.updateCheck === 'manual') return
    void api.appInfo().then((i) => {
      if (!i.selfTest) setTimeout(() => void api.updateCheck(), 5000)
    })
  }, [ready, db.settings.updateCheck])
  useEffect(() => {
    if (upd.state === 'ready') store.toast(`Aphos ${upd.version} indirildi`, 'success', { label: 'Yeniden başlat', run: () => installUpdate() })
  }, [upd.state])

  // Dönem uygulama genelindedir ve hatırlanır
  useEffect(() => savePeriod(period), [period])

  // Sekmeler hatırlanır (açık sekmeler ve etkin olan); silinen mükellefin sekmesi kapanır
  const tabsKey = `${tabsState.tabs.map((t) => t.id).join('|')}#${tabsState.active}`
  useEffect(() => saveTabs(tabsState), [tabsKey])
  useEffect(() => {
    if (!ready) return
    const ids = new Set(db.settings.clients.map((c) => c.id))
    setTabsState((s) => s.tabs.filter((t) => tabClient(t.id) && !ids.has(tabClient(t.id)!)).reduce((acc, t) => closeTab(acc, t.id), s))
  }, [ready, db.settings.clients])
  // "Portal ekle" isteği Mükellefler sekmesi açılınca bir kez karşılanır
  useEffect(() => {
    if (page !== 'clients') setEditRequest(null)
  }, [page])
  useEffect(() => {
    try {
      localStorage.setItem(NAV_KEY, JSON.stringify(navClosed))
    } catch {
      // depolama yok
    }
  }, [navClosed])

  /** Tüm mükellefler / atanmamış: Belgeler sekmesinde */
  const pickView = (client: 'all' | 'none') => nav.openList({ client })

  /** Panodaki "Sıradaki": mükellefin bu dönemde işlenmemiş belgeleri işleme modunda. */
  const processClient = (clientId: string) => {
    const client = db.settings.clients.find((c) => c.id === clientId)
    const queue = rows
      .filter((r) => r.clientId === clientId && inPeriod(r.period, period) && r.status !== 'done' && r.status !== 'excluded')
      .sort((a, b) => b.inv.date.localeCompare(a.inv.date))
      .map((r) => r.key)
    if (!queue.length) return store.toast('İşlenecek belge yok', 'info')
    nav.openClient(clientId, { filters: {} })
    setProcessing({ queue, start: 0, title: `${client?.name ?? ''} · ${period === 'all' ? 'Tüm dönemler' : periodLabel(period)}` })
  }

  const togglePin = (id: string) =>
    store.update((d) => ({
      ...d,
      settings: {
        ...d.settings,
        clients: d.settings.clients.map((c) => {
          if (c.id !== id) return c
          if (!c.pinned) return { ...c, pinned: true }
          const { pinned: _pinned, ...rest } = c
          return rest
        }),
      },
    }))

  const pickAndImport = async (pick: () => Promise<string[]>) => {
    const paths = await pick()
    if (paths.length) void run(paths, { clientId: importClient.current })
  }

  const commands: Command[] = [
    { id: 'dashboard', label: 'Dönem panosu', keywords: 'pano özet ilerleme', icon: <IconGrid size={16} />, run: () => nav.openPage('dashboard') },
    { id: 'invoices', label: 'Belgeler', keywords: 'fatura fiş liste', icon: <IconInvoices size={16} />, run: () => nav.openPage('invoices') },
    { id: 'reports', label: 'Raporlar', keywords: 'dönem raporu kdv ba bs numara', icon: <IconChart size={16} />, run: () => nav.openPage('reports') },
    { id: 'clients', label: 'Mükellefler', keywords: 'mükellef ekle excel', icon: <IconBriefcase size={16} />, run: () => nav.openPage('clients') },
    {
      id: 'tools',
      label: 'Excel dönüştürücü',
      keywords: 'araçlar şablon mal alış gider gelen fatura listesi dbs',
      icon: <IconTool size={16} />,
      run: () => nav.openPage('tools'),
    },
    { id: 'categories', label: 'Kategoriler', keywords: 'anahtar kelime', icon: <IconTag size={16} />, run: () => nav.openPage('categories') },
    { id: 'parties', label: 'Cariler', keywords: 'unvan karşı taraf', icon: <IconUsers size={16} />, run: () => nav.openPage('parties') },
    { id: 'settings', label: 'Ayarlar', keywords: 'yedek güncelleme tema fiş okuma', icon: <IconSettings size={16} />, run: () => nav.openPage('settings') },
    { id: 'files', label: 'Dosya ekle', keywords: 'yükle pdf xml zip fotoğraf', icon: <IconFilePlus size={16} />, run: () => void pickAndImport(api.pickFiles) },
    { id: 'folder', label: 'Klasör ekle', keywords: 'yükle', icon: <IconFolder size={16} />, run: () => void pickAndImport(api.pickFolder) },
    { id: 'phone', label: 'Telefondan gönder', keywords: 'fiş fotoğraf karekod', icon: <IconPhone size={16} />, run: () => setPhoneOpen(true) },
    { id: 'prev', label: 'Önceki dönem', hint: 'Alt+←', run: () => setPeriod((p) => shiftPeriod(p, -1)) },
    { id: 'next', label: 'Sonraki dönem', hint: 'Alt+→', run: () => setPeriod((p) => shiftPeriod(p, 1)) },
    { id: 'this', label: 'Geçen ay', keywords: 'dönem', run: () => setPeriod(previousMonth()) },
    { id: 'all', label: 'Tüm dönemler', keywords: 'dönem', run: () => setPeriod('all') },
    ...Object.values(THEMES)
      .filter((t) => t.id !== theme)
      .map((t) => ({ id: `theme-${t.id}`, label: `Tema: ${t.name}`, keywords: `tema renk ${t.note}`, run: () => setTheme(t.id) })),
    { id: 'client-tab', label: 'Mükellef aç (yeni sekme)', hint: 'Ctrl+T', icon: <IconBriefcase size={16} />, run: () => setPickerOpen(true) },
    { id: 'close-tab', label: 'Sekmeyi kapat', hint: 'Ctrl+W', icon: <IconX size={16} />, run: () => setTabsState((s) => closeTab(s, s.active)) },
    { id: 'close-others', label: 'Diğer sekmeleri kapat', keywords: 'sekme', run: () => setTabsState((s) => closeGroup(s, 'others', s.active)) },
    { id: 'close-clients', label: 'Mükellef sekmelerini kapat', keywords: 'sekme', run: () => setTabsState((s) => closeGroup(s, 'clients', s.active)) },
    { id: 'close-all', label: 'Tüm sekmeleri kapat', keywords: 'sekme', run: () => setTabsState((s) => closeGroup(s, 'all', s.active)) },
    { id: 'keys', label: 'Klavye kısayolları', hint: '?', icon: <IconKeyboard size={16} />, run: () => setShortcutsOpen(true) },
  ]

  // Sekme kısayolları: Ctrl+T mükellef aç, Ctrl+W kapat, Ctrl+Tab / Ctrl+Shift+Tab sıradaki / önceki, Ctrl+1…9 sekmeye git.
  // Ctrl+W ve portal görünümündeyken basılanlar ana süreçten gelir (onShortcut).
  const shortcut = (s: AppShortcut) => {
    if (processing) return
    if (s === 'palette') return setPaletteOpen(true)
    if (s === 'newTab') return setPickerOpen(true)
    if (document.querySelector('.modal-backdrop')) return
    if (s === 'closeTab') setTabsState((st) => closeTab(st, st.active))
    else setTabsState((st) => cycleTab(st, s === 'nextTab' ? 1 : -1))
  }
  const shortcutRef = useRef(shortcut)
  shortcutRef.current = shortcut
  useEffect(() => {
    if (shortcutRegistered) return
    shortcutRegistered = true
    api.onShortcut((s) => shortcutRef.current(s))
  }, [])

  // Genel kısayollar: Ctrl+K komut paleti, sekmeler, ? kısayol listesi, Alt+←/→ dönem
  useEffect(() => {
    if (processing) return
    const onKey = (e: KeyboardEvent) => {
      const ctrl = e.ctrlKey || e.metaKey
      const k = e.key.toLowerCase()
      if (ctrl && k === 'k') {
        e.preventDefault()
        setPaletteOpen(true)
        return
      }
      if (ctrl && k === 't' && !document.querySelector('.modal-backdrop')) {
        e.preventDefault()
        setPickerOpen(true)
        return
      }
      if (ctrl && (k === 'tab' || k === 'pageup' || k === 'pagedown')) {
        e.preventDefault()
        shortcutRef.current(k === 'pageup' || (k === 'tab' && e.shiftKey) ? 'prevTab' : 'nextTab')
        return
      }
      if (ctrl && !e.altKey && /^[1-9]$/.test(e.key) && !document.querySelector('.modal-backdrop')) {
        e.preventDefault()
        const n = Number(e.key)
        setTabsState((s) => ({ ...s, active: (n === 9 ? s.tabs[s.tabs.length - 1] : (s.tabs[n - 1] ?? s.tabs[s.tabs.length - 1])).id }))
        return
      }
      const typing = (e.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable="true"]')
      if (typing || document.querySelector('.modal-backdrop')) return
      if (e.key === '?') {
        e.preventDefault()
        setShortcutsOpen(true)
      } else if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault()
        setPeriod((p) => shiftPeriod(p, e.key === 'ArrowLeft' ? -1 : 1))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [processing])

  // "Son yükleme": içe aktarma bitince (ya da bildirimdeki "Göster" ile) Belgeler sekmesi o yüklemenin belgelerini gösterir (dönem korunur)
  useEffect(() => {
    if (!focus) return
    setTabsState((s) => openTab(s, pageTabId('invoices'), () => ({ filters: { ...DEFAULT_FILTERS, batch: focus.id }, selectedKey: null })))
  }, [focus])
  const latestBatch = batches[0]

  // Dosya/klasör sürükle-bırak (her sekmede). Excel dönüştürücü sekmesinde bırakılan dosya dönüştürücüye gider.
  useEffect(() => {
    const onDragEnter = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files') || dragOut.active) return
      dragDepth.current++
      setDragging(true)
    }
    const onDragLeave = () => {
      dragDepth.current = Math.max(0, dragDepth.current - 1)
      if (!dragDepth.current) setDragging(false)
    }
    const onDragOver = (e: DragEvent) => e.preventDefault()
    const onDrop = (e: DragEvent) => {
      e.preventDefault()
      dragDepth.current = 0
      setDragging(false)
      // Listeden dışarı sürüklenen dosyalar pencereye geri bırakıldı: içe aktarma yok
      if (dragOut.active) return dragOut.end()
      const paths = [...(e.dataTransfer?.files ?? [])].map((f) => api.getPathForFile(f)).filter(Boolean)
      if (paths.length && activeRef.current.id === pageTabId('tools')) {
        window.dispatchEvent(new CustomEvent(TOOL_DROP_EVENT, { detail: paths }))
        return
      }
      if (paths.length) void run(paths, { clientId: importClient.current })
    }
    const onMouseDown = () => dragOut.end()
    window.addEventListener('mousedown', onMouseDown)
    window.addEventListener('dragenter', onDragEnter)
    window.addEventListener('dragleave', onDragLeave)
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('dragenter', onDragEnter)
      window.removeEventListener('dragleave', onDragLeave)
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('drop', onDrop)
    }
  }, [run])

  // Otomatik test modu: örnek klasörü içe aktarır, ekran görüntüleri alır, Excel yazar.
  useEffect(() => {
    if (selfTestRegistered) return
    selfTestRegistered = true
    void api.selfTestConfig().then(async (cfg) => {
      if (!cfg) return
      const summary: Record<string, unknown> = { files: cfg.paths.length }
      try {
        await sleep(300)
        await api.selfTestShot('00-bos')
        // İkinci okuma: yalnız kontrolleri geçmeyen fişler (Ayarlar › Fiş okuma)
        storeRef.current.update((d) => ({ ...d, settings: { ...d.settings, receiptOcr: 'suspicious' } }))
        await sleep(100)
        const result = await run(cfg.paths)
        summary.import = result && { stats: result.stats, outcomes: result.outcomes }
        summary.rereadAtImport = result?.outcomes.reduce((s, o) => s + (o.reread ?? 0), 0)
        summary.refined = storeRef.current.getDb().invoices.filter((i) => i.issues.some((x) => /yeniden okundu/.test(x.msg))).length
        await sleep(600)
        await api.selfTestShot('01-ice-aktarma')
        closeImport()
        const sugg = suggestClients(storeRef.current.getDb())
        if (sugg[0]) {
          await sleep(300)
          await api.selfTestShot('02-mukellef-onerisi')
          storeRef.current.update((d) => ({
            ...d,
            settings: { ...d.settings, clients: [{ id: newId('m'), name: sugg[0].name ?? sugg[0].id, taxIds: [sugg[0].id] }] },
          }))
        }
        await sleep(500)
        await api.selfTestShot('03-faturalar')
        summary.unassigned = storeRef.current.rows.filter((r) => !r.clientId).length
        // Toplu işlem çubuğu: tümünü seç; düğme yazısı zeminden ayrışıyor mu (açık temada görünmüyordu)
        const selectAll = document.querySelector<HTMLInputElement>('.grid thead input[type="checkbox"]')
        if (selectAll) {
          selectAll.click()
          await sleep(400)
          await api.selfTestShot('03a-toplu-secim')
          const bar = document.querySelector<HTMLElement>('.bulk-bar')
          const btn = document.querySelector<HTMLElement>('.bulk-bar .btn')
          const colors = (el: HTMLElement | null) => el && { color: getComputedStyle(el).color, background: getComputedStyle(el).backgroundColor }
          summary.bulkBar = { text: btn?.textContent, count: bar?.querySelector('.bulk-count')?.textContent, bar: colors(bar), button: colors(btn) }
          document.querySelector<HTMLInputElement>('.grid thead input[type="checkbox"]')?.click()
          await sleep(200)
        }
        const first = storeRef.current.rows.find((r) => r.inv.otherTaxes) ?? storeRef.current.rows[0]
        if (first) {
          setSelectedKey(first.key)
          await sleep(1500)
          await api.selfTestShot('04-detay')
          setDrawerDoc(true)
          await sleep(2000)
          await api.selfTestShot('04a-belge')
          summary.viewer = document.querySelectorAll('.drawer .pdf-page').length
          dragResizer(0)
          await sleep(2000)
          await api.selfTestShot('04c-genis')
          summary.split = !!document.querySelector('.drawer-split .drawer-doc')
          summary.drawerWidth = document.querySelector('.drawer')?.clientWidth
          setSelectedKey(null)
        }
        const fis = storeRef.current.rows.find((r) => r.inv.source.kind === 'photo' && r.inv.receipt?.rows?.length)
        if (fis) {
          nav.openList({ ...DEFAULT_FILTERS, docType: 'fis' })
          setSelectedKey(fis.key)
          await sleep(2000)
          await api.selfTestShot('04b-fis-detay')
          // Elle "yüksek kalitede yeniden oku" yolu: OCR sürecinde bölge okuması
          // Güncel satır: Belgeler klasörü dosyayı bu arada taşımış olabilir
          const cur = findRow(storeRef.current.rows, fis.key) ?? fis
          if (cur.inv.source.region) {
            const t = performance.now()
            const [variants] = await api.ocrRegions(cur.inv.source.file, [cur.inv.source.region])
            summary.reread = { variants: variants?.length, lines: variants?.map((v) => v.lines.length), ms: Math.round(performance.now() - t) }
          }
          setSelectedKey(null)
          nav.openList(DEFAULT_FILTERS)
        }
        // e-SMM: stopajlı + KDV tevkifatlı bir makbuzun ayrıntısı
        const smmRows = storeRef.current.rows.filter((r) => docKind(r.inv) === 'smm')
        const smm = smmRows.find((r) => r.inv.incomeTaxWithholding && r.inv.withholding) ?? smmRows[0]
        if (smm) {
          nav.openList({ ...DEFAULT_FILTERS, docType: 'smm' })
          setSelectedKey(smm.key)
          await sleep(1500)
          await api.selfTestShot('04d-esmm-detay')
          summary.smm = {
            count: smmRows.length,
            listed: document.querySelectorAll('.grid tbody tr').length,
            totals: [...document.querySelectorAll('.drawer .totals > div')].map((d) => d.textContent?.replace(/\s+/g, ' ').trim()),
            warns: smmRows.filter((r) => r.inv.issues.some((i) => i.level === 'warn')).length,
          }
          setSelectedKey(null)
          nav.openList(DEFAULT_FILTERS)
        }
        // Araç satış sözleşmesi: fotoğraftan okunan alanlar (damga belge no dahil) ve düzenleme formu
        const vehicleRows = storeRef.current.rows.filter((r) => docKind(r.inv) === 'arac')
        if (vehicleRows.length) {
          nav.openList({ ...DEFAULT_FILTERS, docType: 'arac' })
          setSelectedKey(vehicleRows[0].key)
          await sleep(2000)
          await api.selfTestShot('04e-arac-sozlesmesi')
          summary.vehicle = {
            count: vehicleRows.length,
            listed: document.querySelectorAll('.grid tbody tr').length,
            editorInputs: document.querySelectorAll('.drawer .receipt-editor input').length,
            docs: vehicleRows.map((r) => ({
              file: r.inv.source.fileName,
              date: r.inv.date,
              no: r.inv.no,
              plate: r.inv.vehicle?.plate,
              price: r.inv.payable,
              seller: r.inv.seller.id,
              buyer: r.inv.buyer.id,
              confidence: r.inv.vehicle?.confidence,
              warns: r.inv.issues.filter((i) => i.level === 'warn').map((i) => i.msg),
            })),
          }
          setSelectedKey(null)
          nav.openList(DEFAULT_FILTERS)
        }
        if (first) {
          setSelectedKey(first.key)
          await sleep(300)
          document.querySelector('.drawer-resizer')?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
          await sleep(300)
          // Belgeyi daralt: yalnız bilgiler kalır, şerit görünür; sonra yeniden aç (seçim hatırlanır)
          setDrawerDoc(false)
          await sleep(300)
          summary.docCollapse = {
            bar: !!document.querySelector('.drawer-doc-closed .drawer-doc-bar'),
            viewerGone: !document.querySelector('.drawer .drawer-doc'),
          }
          setDrawerDoc(true)
          setSelectedKey(null)
        }
        // Mükellef + en kalabalık ay: dönem çubuğu ve işleme modu (Enter = işlendi, S = sorulacak)
        const byMonth = new Map<string, number>()
        for (const r of storeRef.current.rows) {
          if (!r.clientId) continue
          const k = `${r.clientId}|${r.period}`
          byMonth.set(k, (byMonth.get(k) ?? 0) + 1)
        }
        const busiest = [...byMonth.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
        if (busiest) {
          const [cid, period] = busiest.split('|')
          nav.openList({ ...DEFAULT_FILTERS, client: cid, period })
          await sleep(800)
          await api.selfTestShot('03b-mukellef-donem')
          summary.at03b = { title: document.querySelector('.context-title')?.textContent, drawer: !!document.querySelector('.drawer') }
          const queue = storeRef.current.rows.filter((r) => r.clientId === cid && r.period === period).map((r) => r.key)
          setProcessing({ queue, start: 0, title: 'Otomatik test' })
          await sleep(2000)
          await api.selfTestShot('03c-isleme-modu')
          summary.processCanvas = canvasInfo('.process .pdf-page canvas')
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
          await sleep(300)
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', bubbles: true }))
          await sleep(1500)
          await api.selfTestShot('03d-isleme-sorulacak')
          const st = storeRef.current.rows.filter((r) => queue.includes(r.key))
          summary.processed = { total: st.length, done: st.filter((r) => r.status === 'done').length, ask: st.filter((r) => r.status === 'ask').length }
          setProcessing(null)
          await sleep(300)
          // Dönem panosu (aynı dönem, tüm mükellefler)
          nav.openPage('dashboard')
          await sleep(600)
          await api.selfTestShot('03e-pano')
          summary.dashboard = {
            rows: document.querySelectorAll('.dash-table tbody tr').length,
            tiles: [...document.querySelectorAll('.dashboard .sum-card .sum-value')].map((e) => e.textContent),
            tabs: [...document.querySelectorAll('.ctab')].map((e) => e.textContent),
          }
          // Dönem raporu (mükellef sekmesinin Rapor bölümü)
          nav.openClient(cid, { section: 'report' })
          await sleep(800)
          await api.selfTestShot('09-raporlar')
          summary.report = document.querySelectorAll('.report-card').length
          // İkinci tema (Kobalt)
          setTheme('kobalt')
          nav.openClient(cid, { section: 'docs' })
          await sleep(600)
          await api.selfTestShot('10-kobalt-liste')
          const fisRow = storeRef.current.rows.find((r) => r.clientId === cid && r.period === period && r.inv.source.kind === 'photo')
          setSelectedKey((fisRow ?? storeRef.current.rows.find((r) => r.clientId === cid && r.period === period))?.key ?? null)
          await sleep(1800)
          await api.selfTestShot('10b-kobalt-detay')
          setSelectedKey(null)
          setProcessing({ queue, start: 2, title: 'Otomatik test' })
          await sleep(2000)
          await api.selfTestShot('10c-kobalt-isleme')
          setProcessing(null)
          nav.openClient(cid, { section: 'report' })
          await sleep(800)
          await api.selfTestShot('10d-kobalt-raporlar')
          summary.kobalt = {
            bg: getComputedStyle(document.body).backgroundColor,
            chrome: getComputedStyle(document.querySelector('.sidebar')!).backgroundColor,
          }
          setTheme('antrasit')
          nav.openList(DEFAULT_FILTERS)
        }
        nav.openPage('clients')
        await sleep(500)
        await api.selfTestShot('05a-mukellefler')
        // Excel'den mükellef yükleme: ana süreç örnek bir liste yazıp okur; önizleme + uygula
        const clientsBefore = storeRef.current.getDb().settings.clients.length
        let t0 = performance.now()
        ;[...document.querySelectorAll<HTMLButtonElement>('.page-head button')].find((b) => b.textContent === "Excel'den yükle")?.click()
        const previewMs = await waitFor('.client-import', t0)
        await sleep(500)
        await api.selfTestShot('05b-mukellef-excel')
        const importInfo: Record<string, unknown> = {
          previewMs,
          rows: document.querySelectorAll('.client-import tbody tr').length,
          kinds: [...document.querySelectorAll('.client-import tbody td:last-child .badge')].slice(0, 5).map((b) => b.textContent),
          boxes: [...document.querySelectorAll('.stat-filter')].map((b) => b.textContent),
          pager: document.querySelector('.modal .pager')?.textContent,
        }
        // "atlanacak" kutusu yalnız atlananları gösterir
        document.querySelectorAll<HTMLButtonElement>('.stat-filter')[3]?.click()
        await sleep(300)
        importInfo.skipOnly = [...document.querySelectorAll('.client-import tbody tr')].map((r) => r.textContent)
        summary.clientImport = importInfo
        t0 = performance.now()
        ;[...document.querySelectorAll<HTMLButtonElement>('.modal-foot button')].find((b) => b.textContent?.startsWith('Uygula'))?.click()
        await sleep(800)
        const added = storeRef.current.getDb().settings.clients.slice(clientsBefore)
        summary.clientsAfterImport = {
          applyMs: Math.round(performance.now() - t0 - 800),
          count: added.length,
          first: added.slice(0, 3).map((c) => ({ name: c.name, taxIds: c.taxIds })),
          pageRows: document.querySelectorAll('.page .table-wrap tbody tr').length,
          pager: document.querySelector('.page .pager')?.textContent,
        }
        await api.selfTestShot('05c-mukellefler-cok')
        // Arama: Mükellefler sayfasında
        typeInto('.page .search input', 'mükellef 0042')
        await sleep(400)
        const pageFound = [...document.querySelectorAll('.page .table-wrap tbody tr')].map((r) => r.querySelector('.strong')?.textContent)
        await api.selfTestShot('05d-mukellef-arama')
        typeInto('.page .search input', '')
        // Sekme çubuğundaki mükellef seçici ("+", Ctrl+T): binlerce mükellefte kısa liste + arama
        setPickerOpen(true)
        await sleep(500)
        const picker = {
          rows: document.querySelectorAll('.ctab-panel .client-row').length,
          more: document.querySelector('.ctab-panel .client-more, .ctab-panel .client-group-toggle')?.textContent,
        }
        typeInto('.ctab-panel .client-search input', '0042')
        await sleep(400)
        summary.clientSearch = {
          pageRows: pageFound,
          picker,
          pickerFound: [...document.querySelectorAll('.ctab-panel .client-row .client-name')].map((b) => b.textContent),
        }
        await api.selfTestShot('05d2-mukellef-secici')
        setPickerOpen(false)
        nav.openPage('clients')
        await sleep(300)
        // Entegratör portalı: hesap + şifre kaydı, pencere, form doldurma, indirilen XML'in o mükellefe aktarılması
        const ayse = storeRef.current.getDb().settings.clients.find((c) => c.taxIds.includes('10000000146'))
        if (cfg.portalUrl && ayse) {
          const acc = { id: 'p_selftest', kind: 'other' as const, url: cfg.portalUrl, username: 'deneme-kullanici' }
          storeRef.current.update((d) => ({
            ...d,
            settings: { ...d.settings, clients: d.settings.clients.map((c) => (c.id === ayse.id ? { ...c, portals: [acc] } : c)) },
          }))
          const saved = await api.portalSetPassword(acc.id, 'deneme-sifre')
          await sleep(300)
          await api.selfTestShot('05e-portal-dugmesi')
          // Portal mükellefin sekmesinde, Aphos penceresinin içinde açılır
          nav.openClient(ayse.id, { section: `portal:${acc.id}` })
          await sleep(2500)
          const opened = { pane: !!document.querySelector('.portal-view'), tab: document.querySelector('.ctab.active')?.textContent }
          const probe = await api.selfTestPortalProbe(acc.id)
          const t = performance.now()
          let row = storeRef.current.rows.find((r) => r.inv.no === 'PRT2026000000001')
          while (!row && performance.now() - t < 20_000) {
            await sleep(300)
            row = storeRef.current.rows.find((r) => r.inv.no === 'PRT2026000000001')
          }
          summary.portal = {
            saved,
            opened,
            probe,
            passwordStatus: await api.portalPasswordStatus([acc.id]),
            imported: !!row,
            toClient: row?.clientId === ayse.id,
            dbHasPassword: JSON.stringify(storeRef.current.getDb()).includes('deneme-sifre'),
          }
          // İndirme şeridi: indirilen dosya ve aktarılan belge sayısı (portal sayfasının kendisi ekran görüntüsünde çıkmaz)
          await sleep(600)
          ;(summary.portal as Record<string, unknown>).shelf = document.querySelector('.portal-shelf')?.textContent
          await api.selfTestShot('05e2-portal-sekmesi')
          nav.openPage('clients')
          await sleep(400)
          // Mükellef formundaki portal hesabı (şifre alanı "kayıtlı" göstermeli, şifrenin kendisini değil)
          const ayseRow = [...document.querySelectorAll<HTMLTableRowElement>('.page .table-wrap tbody tr')].find((tr) => tr.textContent?.includes(displayName(ayse.name)))
          ;[...(ayseRow?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find((b) => b.title === 'Düzenle')?.click()
          await sleep(600)
          await api.selfTestShot('05f-portal-hesabi')
          const pw = document.querySelector<HTMLInputElement>('.portal-row input[type="password"]')
          ;(summary.portal as Record<string, unknown>).formPassword = { value: pw?.value, placeholder: pw?.placeholder }
          ;[...document.querySelectorAll<HTMLButtonElement>('.modal-foot button')].find((b) => b.textContent === 'Vazgeç')?.click()
          await sleep(200)
        }
        // Yükleme akışı: mükellef seçilmeden dosya eklenince sorulur; bitince liste "Son yükleme"ye geçer
        if (cfg.paths.length && ayse) {
          nav.openList(DEFAULT_FILTERS)
          await sleep(300)
          const pending = run(cfg.paths.slice(0, 3))
          await sleep(1200)
          const asked = !!document.querySelector('.pick-dialog')
          await api.selfTestShot('05g-mukellef-sor')
          typeInto('.pick-dialog input', ayse.name.split(' ')[0])
          await sleep(300)
          document.querySelector<HTMLButtonElement>('.pick-item')?.click()
          await pending
          closeImport()
          await sleep(800)
          summary.batchView = {
            asked,
            title: document.querySelector('.context-title')?.textContent,
            banner: document.querySelector('.batch-banner')?.textContent,
            rows: document.querySelectorAll('.table-wrap tbody tr').length,
            tab: document.querySelector('.ctab-batch')?.textContent,
          }
          await api.selfTestShot('05h-son-yukleme')
        }
        // Belgeler klasörü: yeni yüklenenlerin dosyaları arka planda toplanır (mükellef / yıl / ay / Alış-Satış)
        {
          const t = performance.now()
          const files = () => storeRef.current.getDb().invoices.filter((i) => i.source.file)
          while (performance.now() - t < 60_000 && files().some((i) => !i.source.stored)) await sleep(500)
          const stored = files().filter((i) => i.source.stored)
          const sample = stored.find((i) => i.source.kind === 'qr') ?? stored[0]
          summary.archive = {
            total: files().length,
            stored: stored.length,
            files: new Set(stored.map((i) => i.source.stored!.rel)).size,
            sample: sample?.source.stored?.rel,
            sampleExists: sample ? (await api.archiveProbe([sample.source.file]))[0]?.exists : undefined,
            links: stored.filter((i) => i.source.stored?.links?.length).length,
            fromZip: stored.filter((i) => i.source.stored?.original?.includes(' › ')).length,
            ms: Math.round(performance.now() - t),
          }
        }
        // Gelen kutusu: mükellef klasörüne konan dosya aktarılır; zaten kayıtlı olduğundan "_Zaten kayıtlı" alt klasörüne alınır
        {
          const target = storeRef.current.getDb().settings.clients.find((c) => c.taxIds.includes('10000000146'))
          const src = cfg.paths.find((p) => /\.pdf$/i.test(p))
          if (target && src) {
            const dropped = await api.selfTestInboxDrop(src, clientFolder(target))
            const t = performance.now()
            let gone = false
            while (performance.now() - t < 30_000 && !gone) {
              await sleep(500)
              gone = !(await api.archiveProbe([dropped]))[0]?.exists
            }
            summary.inbox = { dropped, gone, ms: Math.round(performance.now() - t) }
          }
        }
        // Mükellefe özel kategori kuralı: çekmecede kategori elle seçilir, öneriden "Evet, kural yap" ile mükellefin cari kuralı olur.
        // Mükellef seçili kalır: Kategoriler / Cariler ekran görüntüleri o mükellefin kurallarını gösterir.
        {
          const s = storeRef.current
          const row = s.rows.find((r) => r.clientId && r.counterparty.id && !r.locked && r.direction === 'in' && r.categorySource !== 'manual')
          const target = row && s.getDb().categories.find((c) => c.id !== row.categoryId && c.direction !== 'out')
          if (row?.clientId && target) {
            nav.openList({ ...DEFAULT_FILTERS, client: row.clientId })
            setSelectedKey(row.key)
            await sleep(1200)
            const sel = [...document.querySelectorAll<HTMLSelectElement>('.drawer .work-panel select')].find((x) =>
              [...x.options].some((o) => o.value === '__auto'),
            )
            if (sel) {
              Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set?.call(sel, target.id)
              sel.dispatchEvent(new Event('change', { bubbles: true }))
            }
            await sleep(500)
            const offer = document.querySelector('.rule-offer')?.textContent?.replace(/\s+/g, ' ').trim()
            await api.selfTestShot('05a-kategori-kurali')
            document.querySelector<HTMLButtonElement>('.rule-offer .btn-primary')?.click()
            await sleep(500)
            const after = findRow(storeRef.current.rows, row.key)
            summary.clientRule = {
              offer,
              saved: storeRef.current.getDb().settings.clients.find((c) => c.id === row.clientId)?.categoryRules?.parties?.[row.counterparty.id] === target.id,
              source: after?.categorySource,
              clientRule: after?.clientRule,
              category: after?.categoryId === target.id,
              hints: [...document.querySelectorAll('.drawer .work-panel .field-hint')].map((e) => e.textContent),
            }
            setSelectedKey(null)
          }
        }
        nav.openPage('categories')
        await sleep(500)
        await api.selfTestShot('05-kategoriler')
        nav.openPage('parties')
        await sleep(400)
        await api.selfTestShot('06-cariler')
        nav.openPage('settings')
        await sleep(400)
        if (cfg.updateTest) {
          // Yerel sahte güncelleme sunucusu: denetle, indir, doğrula (kurmadan)
          void api.updateCheck()
          const t = performance.now()
          let s = await api.updateStatus()
          while (!['ready', 'none', 'error', 'unsupported', 'available'].includes(s.state) && performance.now() - t < 120_000) {
            await sleep(500)
            s = await api.updateStatus()
          }
          summary.update = { ...s, ms: Math.round(performance.now() - t) }
          await sleep(500)
        }
        // Veri deposu: veritabanı, taşıma, otomatik yedek
        summary.storage = await api.storageInfo()
        const tBackup = performance.now()
        summary.backup = { ...(await api.backupNow()), ms: Math.round(performance.now() - tBackup) }
        summary.backups = (await api.listBackups()).length
        await api.selfTestShot('07-ayarlar')
        // Araçlar › Excel dönüştürücü: son örnek (satış listesi) gider dönüşümü seçiliyken sayfaya bırakılır (tür tanınıp satış
        // dönüşümüne geçilmeli); sonra her örnek türüne göre çevrilip yazılır
        if (cfg.convertSamples.length) {
          nav.openPage('tools')
          await sleep(300)
          window.dispatchEvent(new CustomEvent(TOOL_DROP_EVENT, { detail: [cfg.convertSamples[cfg.convertSamples.length - 1]] }))
          const ms = await waitFor('.convert-summary', performance.now())
          await sleep(300)
          await api.selfTestShot('12-excel-donusturucu')
          const files: unknown[] = []
          summary.convert = {
            ms,
            converter: document.querySelector<HTMLSelectElement>('#converter')?.value,
            previewRows: document.querySelectorAll('.convert-preview tbody tr').length,
            matchesSource: !!document.querySelector('.convert-check'),
            files,
          }
          for (const path of cfg.convertSamples) {
            const file = await api.openSheet(path)
            const kind = file && listKind(file.rows)
            const conv = CONVERTERS.find((c) => c.kind === kind)
            const res = file && conv?.convert(file.rows)
            files.push(
              res &&
                conv && {
                converter: conv.id,
                invoices: res.invoices,
                rows: res.sheet.rows.length,
                skipped: res.skipped,
                warns: res.issues.filter((i) => i.level === 'warn').length,
                totals: res.totals,
                saved: await api.saveSheet(res.sheet, `${conv.id}.xlsx`, cfg.excelPath.replace(/rapor\.xlsx$/, `${conv.id}.xlsx`)),
              },
            )
          }
        }
        // Komut paleti (Ctrl+K): mükellef araması
        nav.openList(DEFAULT_FILTERS)
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }))
        await sleep(300)
        typeInto('.palette input', 'örnek 004')
        await sleep(300)
        await api.selfTestShot('11-komut-paleti')
        summary.palette = { open: !!document.querySelector('.palette'), items: [...document.querySelectorAll('.palette-item')].slice(0, 5).map((b) => b.textContent) }
        setPaletteOpen(false)
        // Belgeler › Excel menüsü: varsayılan rapor + dönüştürücünün iki hedef şablonu; İşletme Gider Şablonu önizlemesi, sonra iki
        // şablon tüm belgelerle yazılır
        await sleep(300)
        document.querySelector<HTMLButtonElement>(`button[title="Listedeki belgeleri Excel'e aktar"]`)?.click()
        await sleep(200)
        const excelMenu = [...document.querySelectorAll<HTMLButtonElement>('.menu-panel .menu-item')]
        const menuLabels = excelMenu.map((b) => b.querySelector('.menu-label')?.textContent)
        excelMenu.find((b) => b.querySelector('.menu-label')?.textContent === CONVERTERS[0].exportName)?.click()
        const templateMs = await waitFor('.template-export', performance.now())
        await sleep(200)
        await api.selfTestShot('13-excel-sablon')
        summary.templateExport = {
          ms: templateMs,
          menu: menuLabels,
          stats: [...document.querySelectorAll('.template-export .stat-box strong')].map((e) => e.textContent),
          issues: document.querySelectorAll('.template-export .convert-issues .issues > div').length,
          canSave: !document.querySelector<HTMLButtonElement>('.modal-foot .btn-primary')?.disabled,
          files: await Promise.all(
            CONVERTERS.map(async (c) => {
              const r = buildTemplateExport(c, storeRef.current.rows)
              return {
                template: c.exportName,
                fileName: templateExportFileName(c),
                docs: r.docs,
                rows: r.sheet.rows.length,
                otherSide: r.otherSide,
                unknownSide: r.unknownSide,
                warns: r.issues.filter((i) => i.level === 'warn').length,
                totals: r.totals,
                saved: r.sheet.rows.length
                  ? await api.saveSheet(r.sheet, `sablon-${c.id}.xlsx`, cfg.excelPath.replace(/rapor\.xlsx$/, `sablon-${c.id}.xlsx`))
                  : null,
              }
            }),
          ),
        }
        ;[...document.querySelectorAll<HTMLButtonElement>('.modal-foot button')].find((b) => b.textContent === 'Vazgeç')?.click()
        await sleep(200)
        setPhoneOpen(true)
        await sleep(2500)
        await api.selfTestShot('08-telefon')
        summary.phoneUrl = document.querySelector('.qr-box')?.getAttribute('data-url')
        setPhoneOpen(false)
        await api.phoneStop()
        // Gizli sürpriz videosu (sessiz): app:// üzerinden yüklenip oynuyor ve sonunda kayboluyor mu
        await sleep(200)
        const tBlerp = performance.now()
        celebrate({ force: true, muted: true })
        const blerpMs = await waitFor('.blerp video', tBlerp)
        const clipEl = document.querySelector<HTMLVideoElement>('.blerp video')
        let clipTime = 0
        let blerpShot = false
        while (document.querySelector('.blerp') && performance.now() - tBlerp < 12_000) {
          clipTime = Math.max(clipTime, clipEl?.currentTime ?? 0)
          if (!blerpShot && clipTime > 0.3) {
            blerpShot = true
            await api.selfTestShot('14-surpriz')
          }
          await sleep(40)
        }
        summary.blerp = {
          shownMs: blerpMs,
          duration: clipEl?.duration,
          played: Math.round(clipTime * 100) / 100,
          error: clipEl?.error?.code ?? null,
          gone: !document.querySelector('.blerp'),
          ms: Math.round(performance.now() - tBlerp),
        }
        const s = storeRef.current
        const payload = buildExportPayload(s.rows, s.getDb(), 'Tüm faturalar (otomatik test)')
        summary.excel = await api.exportExcel(payload, 'rapor.xlsx', cfg.excelPath)
        summary.rows = s.rows.map((r) => ({
          no: r.inv.no,
          client: r.clientId,
          status: r.status,
          direction: r.direction,
          counterparty: r.counterparty.name,
          category: r.categoryName,
          source: r.inv.source.kind,
          kind: docKind(r.inv),
          payable: r.inv.payable,
        }))
      } catch (err) {
        summary.error = String((err as Error)?.stack ?? err)
      }
      await api.selfTestDone(summary)
    })
  }, [])

  if (!ready) return <div className="splash">Yükleniyor…</div>

  const uncategorized = rows.filter((r) => r.categoryId === null).length
  const listKeys = !processing && !paletteOpen && !shortcutsOpen && !phoneOpen
  const activeClient = activeClientId ? db.settings.clients.find((c) => c.id === activeClientId) : undefined
  const portalAccount = activeTab.section.startsWith('portal:') ? activeClient?.portals?.find((a) => `portal:${a.id}` === activeTab.section) : undefined
  // Portal hesabı silinmişse Belgeler bölümü açılır
  const section: ClientSection = activeTab.section.startsWith('portal:') && !portalAccount ? 'docs' : activeTab.section
  const invoicesPage = (
    <InvoicesPage
      filters={activeFilters}
      setFilters={setActiveFilters}
      selectedKey={activeTab.selectedKey}
      setSelectedKey={setSelectedKey}
      onOpenPhone={() => setPhoneOpen(true)}
      onProcess={(queue, start, title) => setProcessing({ queue, start, title })}
      onManageClients={() => nav.openPage('clients')}
      keyboard={listKeys}
    />
  )

  return (
    <NavContext.Provider value={nav}>
      <div className="app">
        <nav className="sidebar" aria-label="Sayfalar">
          <div className="sidebar-brand">
            <span className="brand-mark" title={`Aphos v${__APP_VERSION__}`} onClick={brandClick}>
              A
            </span>
            <span className="brand-name">Aphos</span>
            <button type="button" className="brand-search" onClick={() => setPaletteOpen(true)} title="Mükellef, sayfa ya da işlem ara (Ctrl+K)">
              <IconSearch size={13} />
              <kbd>Ctrl K</kbd>
            </button>
          </div>
          <div className="sidebar-nav">
            {[undefined, ...NAV_GROUPS].map((group) => {
              const items = NAV.filter((n) => n.group === group)
              const closed = !!group && navClosed.includes(group)
              const badge = items.reduce((sum, n) => sum + (n.id === 'categories' ? uncategorized : 0), 0)
              return (
                <Fragment key={group ?? '_'}>
                  {group && (
                    <button
                      type="button"
                      className="nav-group"
                      onClick={() => setNavClosed((c) => (closed ? c.filter((g) => g !== group) : [...c, group]))}
                      aria-expanded={!closed}
                    >
                      <span>{group}</span>
                      {closed && badge > 0 && <span className="nav-badge">{badge > 999 ? '999+' : badge}</span>}
                      {closed ? <IconRight size={12} /> : <IconDown size={12} />}
                    </button>
                  )}
                  {!closed &&
                    items.map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        className={`nav-item ${page === n.id ? 'active' : ''}`}
                        onClick={() => nav.openPage(n.id)}
                        title={`${n.label} (sekmede açılır)`}
                      >
                        {n.icon}
                        <span className="nav-label">{n.label}</span>
                        {n.id === 'categories' && uncategorized > 0 && (
                          <span className="nav-badge" title="Kategorisiz belge">
                            {uncategorized > 999 ? '999+' : uncategorized}
                          </span>
                        )}
                      </button>
                    ))}
                </Fragment>
              )
            })}
          </div>
          <div className="sidebar-foot">
            {(upd.state === 'ready' || (upd.state === 'available' && upd.portable)) && (
              <button
                type="button"
                className="nav-item nav-update"
                title={updateText(upd, __APP_VERSION__)}
                onClick={() => (upd.state === 'ready' ? installUpdate() : nav.openPage('settings'))}
              >
                <IconRefresh size={18} />
                <span className="nav-label">{upd.state === 'ready' ? 'Güncellemeyi kur' : 'Yeni sürüm var'}</span>
              </button>
            )}
            <button type="button" className={`nav-item ${page === 'settings' ? 'active' : ''}`} onClick={() => nav.openPage('settings')}>
              <IconSettings size={18} />
              <span className="nav-label">Ayarlar</span>
              <span className="app-version">v{__APP_VERSION__}</span>
            </button>
          </div>
        </nav>

        <div className="workspace">
          <TabBar
            state={tabsState}
            pages={PAGE_META}
            rows={rows}
            clients={db.settings.clients}
            filters={activeFilters}
            onActivate={(id) => setTabsState((s) => ({ ...s, active: id }))}
            onClose={(id) => setTabsState((s) => closeTab(s, id))}
            onCloseGroup={(kind, id) => setTabsState((s) => closeGroup(s, kind, id))}
            onMove={(id, target) => setTabsState((s) => moveTab(s, id, target))}
            onPickClient={(id) => nav.openClient(id)}
            onPickView={pickView}
            onManage={() => nav.openPage('clients')}
            onTogglePin={togglePin}
            batch={latestBatch && { id: latestBatch.id, count: latestBatch.keys.length }}
            onPickBatch={showBatch}
            pickerOpen={pickerOpen}
            setPickerOpen={setPickerOpen}
          />
          {/* Sekme değişince sayfa yeniden kurulur; süzgeç ve açık belge sekmede saklıdır */}
          <main className="content" key={activeTab.id}>
            {loadError && (
              <div className="banner banner-error">
                Veri dosyası okunamadı: {loadError}. Değişiklikler kaydedilmiyor; Ayarlar › Veri'den bir yedeği geri yükleyin.
              </div>
            )}
            {page === 'dashboard' && (
              <DashboardPage
                filters={activeFilters}
                setFilters={setActiveFilters}
                onOpenList={nav.openList}
                onProcessClient={processClient}
                onManageClients={() => nav.openPage('clients')}
              />
            )}
            {page === 'invoices' && invoicesPage}
            {page === 'client' && activeClient && (
              <ClientSectionsContext.Provider
                value={<ClientSections client={activeClient} section={section} onChange={setSection} onAddPortal={() => editClient(activeClient.id)} />}
              >
                {section === 'docs' && invoicesPage}
                {section === 'report' && <ReportsPage filters={activeFilters} setFilters={setActiveFilters} onShowList={nav.openList} />}
                {portalAccount && section !== 'docs' && section !== 'report' && (
                  <PortalPane client={activeClient} account={portalAccount} filters={activeFilters} setFilters={setActiveFilters} />
                )}
              </ClientSectionsContext.Provider>
            )}
            {page === 'reports' && <ReportsPage filters={activeFilters} setFilters={setActiveFilters} onShowList={nav.openList} />}
            {page === 'tools' && <ToolsPage />}
            {page === 'clients' && <ClientsPage onShowClient={(id) => nav.openClient(id)} editRequest={editRequest} />}
            {page === 'categories' && (
              <CategoriesPage
                initialScope={lastClient.current}
                onShowInvoices={(categoryId, client) => nav.openList({ category: categoryId, period: 'all', ...(client ? { client } : {}) })}
              />
            )}
            {page === 'parties' && (
              <PartiesPage
                initialScope={lastClient.current}
                onShowParty={(id, client) => nav.openList({ search: id, period: 'all', ...(client ? { client } : {}) })}
              />
            )}
            {page === 'settings' && <SettingsPage />}
          </main>
        </div>

        {dragging && !importState && (
          <div className="drop-overlay">
            <div className="drop-box">
              <IconUpload size={44} />
              <div>{page === 'tools' ? 'Bırakın — dönüştürülecek Excel (.xlsx)' : 'Bırakın — PDF, XML, ZIP, fotoğraf veya klasör'}</div>
              {importClient.current && page !== 'tools' && (
                <div className="drop-client">Mükellef: {db.settings.clients.find((c) => c.id === importClient.current)?.name}</div>
              )}
            </div>
          </div>
        )}
        <ImportDialog />
        {phoneOpen && <PhoneDialog onClose={() => setPhoneOpen(false)} defaultClientId={importClient.current} />}
        {processing && <ProcessMode queue={processing.queue} start={processing.start} title={processing.title} onClose={() => setProcessing(null)} />}
        {paletteOpen && <CommandPalette commands={commands} onPickClient={(id) => nav.openClient(id)} onClose={() => setPaletteOpen(false)} />}
        {shortcutsOpen && <ShortcutSheet onClose={() => setShortcutsOpen(false)} />}
        {importState?.running && importState.quiet && (
          <div className="bg-task">
            <span className="spinner" />{' '}
            {importState.origin === 'portal'
              ? 'Portaldan inen dosya okunuyor…'
              : importState.origin === 'inbox'
                ? 'Gelen kutusundaki dosya okunuyor…'
                : 'Telefondan gelen fotoğraf okunuyor…'}{' '}
            ({importState.done + 1}/{importState.total})
          </div>
        )}
        <Toasts />
        <DialogHost />
        <Blerp />
      </div>
    </NavContext.Provider>
  )
}
