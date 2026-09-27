import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { clientFolder } from '../../core/archive'
import { inPeriod, previousMonth, shiftPeriod } from '../../core/dashboard'
import { CONVERTERS, listKind } from '../../core/convert'
import { buildExportPayload } from '../../core/exportPayload'
import { newId } from '../../core/db'
import { docKind } from '../../core/docTypes'
import { buildTemplateExport, templateExportFileName } from '../../core/templateExport'
import { findRow, suggestClients } from '../../core/report'
import { api } from './api'
import { ClientList } from './components/ClientList'
import { CommandPalette, ShortcutSheet, type Command } from './components/CommandPalette'
import { ImportDialog } from './components/ImportDialog'
import { PhoneDialog } from './components/PhoneDialog'
import { ProcessMode } from './components/ProcessMode'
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
  IconKeyboard,
  IconMoon,
  IconPhone,
  IconRefresh,
  IconSearch,
  IconSettings,
  IconSun,
  IconTag,
  IconTool,
  IconUpload,
  IconUsers,
} from './icons'
import { useImporter } from './importer'
import { CategoriesPage } from './pages/CategoriesPage'
import { ClientsPage } from './pages/ClientsPage'
import { DashboardPage } from './pages/DashboardPage'
import { InvoicesPage } from './pages/InvoicesPage'
import { PartiesPage } from './pages/PartiesPage'
import { ReportsPage } from './pages/ReportsPage'
import { SettingsPage } from './pages/SettingsPage'
import { TOOL_DROP_EVENT, ToolsPage } from './pages/ToolsPage'
import { useStore } from './store'
import { setThemePref, useTheme } from './theme'
import { updateText, useUpdateStatus } from './update'

type Page = 'dashboard' | 'invoices' | 'clients' | 'reports' | 'tools' | 'categories' | 'parties' | 'settings'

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
function clickTab(label: string) {
  const btn = [...document.querySelectorAll<HTMLButtonElement>('.drawer-head .segmented button')].find((b) => b.textContent === label)
  btn?.click()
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
let updateChecked = false

function installUpdate() {
  if (confirm('Aphos kapanıp yeni sürüm kurulacak ve yeniden açılacak. Verileriniz korunur. Devam edilsin mi?')) void api.updateInstall()
}

/** Sol şerit: sayfalar; "Tanımlar" grubu ayrı; Ayarlar en altta. */
const NAV: { id: Page; label: string; icon: ReactNode; group?: 'defs' }[] = [
  { id: 'dashboard', label: 'Pano', icon: <IconGrid size={20} /> },
  { id: 'invoices', label: 'Belgeler', icon: <IconInvoices size={20} /> },
  { id: 'clients', label: 'Mükellefler', icon: <IconBriefcase size={20} /> },
  { id: 'reports', label: 'Raporlar', icon: <IconChart size={20} /> },
  { id: 'tools', label: 'Araçlar', icon: <IconTool size={20} /> },
  { id: 'categories', label: 'Kategoriler', icon: <IconTag size={20} />, group: 'defs' },
  { id: 'parties', label: 'Cariler', icon: <IconUsers size={20} />, group: 'defs' },
]

export function App() {
  const store = useStore()
  const { db, rows, ready, loadError } = store
  const { run, state: importState, close: closeImport, batches, focus, showBatch } = useImporter()
  const [page, setPage] = useState<Page>('dashboard')
  const [filters, setFilters] = useState<InvoiceFilters>(() => ({ ...DEFAULT_FILTERS, period: initialPeriod() }))
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [phoneOpen, setPhoneOpen] = useState(false)
  const [processing, setProcessing] = useState<{ queue: string[]; start: number; title: string } | null>(null)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const theme = useTheme()
  const dragDepth = useRef(0)
  // Araçlar sayfasında bırakılan dosya içe aktarılmaz, dönüştürücüye gider
  const pageRef = useRef(page)
  pageRef.current = page
  // Sürükle-bırak dinleyicisi bir kez kurulur; seçili mükellefi ref'ten okur.
  const importClient = useRef<string | undefined>(undefined)
  importClient.current = db.settings.clients.some((c) => c.id === filters.client) ? filters.client : undefined

  // Telefondan gelen her fotoğraf arka planda (pencere açmadan) okunur; mükellef telefonda seçilir.
  useEffect(() => {
    if (phoneRegistered) return
    phoneRegistered = true
    api.onPhoneFile((path, clientId) => void run([path], { quiet: true, clientId, origin: 'phone' }))
    // Portal penceresinden indirilenler: belge ise o mükellefe aktarılır, değilse (Excel vb.) yalnız kaydedilir
    api.onPortalFile((path, clientId, importable) => {
      if (importable) void run([path], { quiet: true, clientId, origin: 'portal' })
      else storeRef.current.toast('Portaldan indirilen dosya kaydedildi (belge değil, içe aktarılmadı)', 'info', { label: 'Klasörü aç', run: () => void api.showInFolder(path) })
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
  useEffect(() => savePeriod(filters.period), [filters.period])

  /** Mükellef seçimi (kenar çubuğu, komut paleti): dönem değişmez; Raporlar'daysa orada kalınır. */
  const pickClient = (client: string) => {
    setFilters((f) => ({ ...f, client, status: f.client === client ? f.status : 'all', batch: null }))
    setSelectedKey(null)
    if (page !== 'reports') setPage('invoices')
  }

  /** Belgeler listesini bu süzgeçle açar (pano, raporlar, kategoriler); dönem verilmezse seçili dönem kalır. */
  const openList = (patch: Partial<InvoiceFilters>) => {
    setFilters((f) => ({ ...DEFAULT_FILTERS, period: f.period, ...patch }))
    setSelectedKey(null)
    setPage('invoices')
  }

  /** Panodaki "Sıradaki": mükellefin bu dönemde işlenmemiş belgeleri işleme modunda. */
  const processClient = (clientId: string) => {
    const client = db.settings.clients.find((c) => c.id === clientId)
    const queue = rows
      .filter((r) => r.clientId === clientId && inPeriod(r.period, filters.period) && r.status !== 'done' && r.status !== 'excluded')
      .sort((a, b) => b.inv.date.localeCompare(a.inv.date))
      .map((r) => r.key)
    if (!queue.length) return store.toast('İşlenecek belge yok', 'info')
    setFilters((f) => ({ ...DEFAULT_FILTERS, period: f.period, client: clientId }))
    setPage('invoices')
    setProcessing({ queue, start: 0, title: `${client?.name ?? ''} · ${filters.period === 'all' ? 'Tüm dönemler' : periodLabel(filters.period)}` })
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
    { id: 'dashboard', label: 'Dönem panosu', keywords: 'pano özet ilerleme', icon: <IconGrid size={16} />, run: () => setPage('dashboard') },
    { id: 'invoices', label: 'Belgeler', keywords: 'fatura fiş liste', icon: <IconInvoices size={16} />, run: () => setPage('invoices') },
    { id: 'reports', label: 'Raporlar', keywords: 'dönem raporu kdv ba bs numara', icon: <IconChart size={16} />, run: () => setPage('reports') },
    { id: 'clients', label: 'Mükellefler', keywords: 'mükellef ekle excel', icon: <IconBriefcase size={16} />, run: () => setPage('clients') },
    {
      id: 'tools',
      label: 'Excel dönüştürücü',
      keywords: 'araçlar şablon mal alış gider gelen fatura listesi dbs',
      icon: <IconTool size={16} />,
      run: () => setPage('tools'),
    },
    { id: 'categories', label: 'Kategoriler', keywords: 'anahtar kelime', icon: <IconTag size={16} />, run: () => setPage('categories') },
    { id: 'parties', label: 'Cariler', keywords: 'unvan karşı taraf', icon: <IconUsers size={16} />, run: () => setPage('parties') },
    { id: 'settings', label: 'Ayarlar', keywords: 'yedek güncelleme tema fiş okuma', icon: <IconSettings size={16} />, run: () => setPage('settings') },
    { id: 'files', label: 'Dosya ekle', keywords: 'yükle pdf xml zip fotoğraf', icon: <IconFilePlus size={16} />, run: () => void pickAndImport(api.pickFiles) },
    { id: 'folder', label: 'Klasör ekle', keywords: 'yükle', icon: <IconFolder size={16} />, run: () => void pickAndImport(api.pickFolder) },
    { id: 'phone', label: 'Telefondan gönder', keywords: 'fiş fotoğraf karekod', icon: <IconPhone size={16} />, run: () => setPhoneOpen(true) },
    { id: 'prev', label: 'Önceki dönem', hint: 'Alt+←', run: () => setFilters((f) => ({ ...f, period: shiftPeriod(f.period, -1) })) },
    { id: 'next', label: 'Sonraki dönem', hint: 'Alt+→', run: () => setFilters((f) => ({ ...f, period: shiftPeriod(f.period, 1) })) },
    { id: 'this', label: 'Geçen ay', keywords: 'dönem', run: () => setFilters((f) => ({ ...f, period: previousMonth() })) },
    { id: 'all', label: 'Tüm dönemler', keywords: 'dönem', run: () => setFilters((f) => ({ ...f, period: 'all' })) },
    {
      id: 'theme',
      label: theme.resolved === 'dark' ? 'Açık temaya geç' : 'Koyu temaya geç',
      keywords: 'tema karanlık',
      icon: theme.resolved === 'dark' ? <IconSun size={16} /> : <IconMoon size={16} />,
      run: () => setThemePref(theme.resolved === 'dark' ? 'light' : 'dark'),
    },
    { id: 'keys', label: 'Klavye kısayolları', hint: '?', icon: <IconKeyboard size={16} />, run: () => setShortcutsOpen(true) },
  ]

  // Genel kısayollar: Ctrl+K komut paleti, ? kısayol listesi, Alt+←/→ dönem
  useEffect(() => {
    if (processing) return
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen(true)
        return
      }
      const typing = (e.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable="true"]')
      if (typing || document.querySelector('.modal-backdrop')) return
      if (e.key === '?') {
        e.preventDefault()
        setShortcutsOpen(true)
      } else if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault()
        setFilters((f) => ({ ...f, period: shiftPeriod(f.period, e.key === 'ArrowLeft' ? -1 : 1) }))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [processing])

  // "Son yükleme": içe aktarma bitince (ya da bildirimdeki "Göster" ile) liste o yüklemenin belgelerine geçer (dönem korunur)
  useEffect(() => {
    if (!focus) return
    setFilters((f) => ({ ...DEFAULT_FILTERS, period: f.period, batch: focus.id }))
    setSelectedKey(null)
    setPage('invoices')
  }, [focus])
  const latestBatch = batches[0]

  // Dosya/klasör sürükle-bırak (her sayfada).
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
      if (paths.length && pageRef.current === 'tools') {
        window.dispatchEvent(new CustomEvent(TOOL_DROP_EVENT, { detail: paths }))
        return
      }
      if (paths.length) {
        setPage('invoices')
        void run(paths, { clientId: importClient.current })
      }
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
  const storeRef = useRef(store)
  storeRef.current = store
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
          const btn = document.querySelector<HTMLElement>('.bulk-bar .btn')
          const sel = document.querySelector<HTMLElement>('.bulk-bar select')
          const colors = (el: HTMLElement | null) => el && { color: getComputedStyle(el).color, background: getComputedStyle(el).backgroundColor }
          summary.bulkBar = { text: btn?.textContent, button: colors(btn), select: colors(sel) }
          document.querySelector<HTMLInputElement>('.grid thead input[type="checkbox"]')?.click()
          await sleep(200)
        }
        const first = storeRef.current.rows.find((r) => r.inv.otherTaxes) ?? storeRef.current.rows[0]
        if (first) {
          setSelectedKey(first.key)
          await sleep(1500)
          await api.selfTestShot('04-detay')
          clickTab('Belge')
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
          setFilters({ ...DEFAULT_FILTERS, docType: 'fis' })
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
          setFilters(DEFAULT_FILTERS)
        }
        // e-SMM: stopajlı + KDV tevkifatlı bir makbuzun ayrıntısı
        const smmRows = storeRef.current.rows.filter((r) => docKind(r.inv) === 'smm')
        const smm = smmRows.find((r) => r.inv.incomeTaxWithholding && r.inv.withholding) ?? smmRows[0]
        if (smm) {
          setFilters({ ...DEFAULT_FILTERS, docType: 'smm' })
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
          setFilters(DEFAULT_FILTERS)
        }
        // Araç satış sözleşmesi: fotoğraftan okunan alanlar (damga belge no dahil) ve düzenleme formu
        const vehicleRows = storeRef.current.rows.filter((r) => docKind(r.inv) === 'arac')
        if (vehicleRows.length) {
          setFilters({ ...DEFAULT_FILTERS, docType: 'arac' })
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
          setFilters(DEFAULT_FILTERS)
        }
        if (first) {
          setSelectedKey(first.key)
          await sleep(300)
          document.querySelector('.drawer-resizer')?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
          await sleep(300)
          clickTab('Bilgiler')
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
          setFilters({ ...DEFAULT_FILTERS, client: cid, period })
          setPage('invoices')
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
          setPage('dashboard')
          await sleep(600)
          await api.selfTestShot('03e-pano')
          summary.dashboard = {
            rows: document.querySelectorAll('.dash-table tbody tr').length,
            tiles: [...document.querySelectorAll('.dash-tile strong')].map((e) => e.textContent),
            sidebarRows: document.querySelectorAll('.client-row').length,
          }
          // Raporlar (bağlam çubuğundaki mükellef + dönem)
          setPage('reports')
          await sleep(800)
          await api.selfTestShot('09-raporlar')
          summary.report = document.querySelectorAll('.report-card').length
          // Koyu tema
          setThemePref('dark')
          setPage('invoices')
          await sleep(600)
          await api.selfTestShot('10-koyu-liste')
          const fisRow = storeRef.current.rows.find((r) => r.clientId === cid && r.period === period && r.inv.source.kind === 'photo')
          setSelectedKey((fisRow ?? storeRef.current.rows.find((r) => r.clientId === cid && r.period === period))?.key ?? null)
          await sleep(1800)
          await api.selfTestShot('10b-koyu-detay')
          setSelectedKey(null)
          setProcessing({ queue, start: 2, title: 'Otomatik test' })
          await sleep(2000)
          await api.selfTestShot('10c-koyu-isleme')
          setProcessing(null)
          setPage('reports')
          await sleep(800)
          await api.selfTestShot('10d-koyu-raporlar')
          summary.darkBg = getComputedStyle(document.body).backgroundColor
          setThemePref('light')
          setPage('invoices')
          setFilters(DEFAULT_FILTERS)
        }
        setPage('clients')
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
          sidebarRows: document.querySelectorAll('.client-row').length,
          sidebarMore: document.querySelector('.client-more, .client-group-toggle')?.textContent,
        }
        await api.selfTestShot('05c-mukellefler-cok')
        // Arama: sayfada ve kenar çubuğunda
        typeInto('.page .search input', 'mükellef 0042')
        typeInto('.client-search input', '0042')
        await sleep(400)
        summary.clientSearch = {
          pageRows: [...document.querySelectorAll('.page .table-wrap tbody tr')].map((r) => r.querySelector('.strong')?.textContent),
          sidebar: [...document.querySelectorAll('.client-row .client-name')].map((b) => b.textContent),
        }
        await api.selfTestShot('05d-mukellef-arama')
        typeInto('.page .search input', '')
        typeInto('.client-search input', '')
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
          const opened = await api.portalOpen({ accountId: acc.id, clientId: ayse.id, clientName: ayse.name, kind: acc.kind, url: acc.url, username: acc.username })
          await sleep(2500)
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
          // Mükellef formundaki portal hesabı (şifre alanı "kayıtlı" göstermeli, şifrenin kendisini değil)
          const ayseRow = [...document.querySelectorAll<HTMLTableRowElement>('.page .table-wrap tbody tr')].find((tr) => tr.textContent?.includes(ayse.name))
          ;[...(ayseRow?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find((b) => b.textContent === 'Düzenle')?.click()
          await sleep(600)
          await api.selfTestShot('05f-portal-hesabi')
          const pw = document.querySelector<HTMLInputElement>('.portal-row input[type="password"]')
          ;(summary.portal as Record<string, unknown>).formPassword = { value: pw?.value, placeholder: pw?.placeholder }
          ;[...document.querySelectorAll<HTMLButtonElement>('.modal-foot button')].find((b) => b.textContent === 'Vazgeç')?.click()
          await sleep(200)
        }
        // Yükleme akışı: mükellef seçilmeden dosya eklenince sorulur; bitince liste "Son yükleme"ye geçer
        if (cfg.paths.length && ayse) {
          setFilters(DEFAULT_FILTERS)
          setPage('invoices')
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
            sidebar: document.querySelector('.client-batch')?.textContent,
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
            setFilters({ ...DEFAULT_FILTERS, client: row.clientId })
            setPage('invoices')
            setSelectedKey(row.key)
            await sleep(1200)
            clickTab('Bilgiler')
            await sleep(300)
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
        setPage('categories')
        await sleep(500)
        await api.selfTestShot('05-kategoriler')
        setPage('parties')
        await sleep(400)
        await api.selfTestShot('06-cariler')
        setPage('settings')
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
          setPage('tools')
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
        setPage('invoices')
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }))
        await sleep(300)
        typeInto('.palette input', 'örnek 004')
        await sleep(300)
        await api.selfTestShot('11-komut-paleti')
        summary.palette = { open: !!document.querySelector('.palette'), items: [...document.querySelectorAll('.palette-item')].slice(0, 5).map((b) => b.textContent) }
        setPaletteOpen(false)
        setPage('invoices')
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

  return (
    <div className="app">
      <nav className="rail" aria-label="Sayfalar">
        <div className="rail-logo" title={`Aphos v${__APP_VERSION__}`}>
          A
        </div>
        {NAV.map((n, i) => (
          <Fragment key={n.id}>
            {n.group === 'defs' && NAV[i - 1]?.group !== 'defs' && <div className="rail-sep">Tanımlar</div>}
            <button
              type="button"
              className={`rail-item ${page === n.id ? 'active' : ''}`}
              onClick={() => {
                setPage(n.id)
                setSelectedKey(null)
              }}
              title={n.label}
            >
              {n.icon}
              <span className="rail-label">{n.label}</span>
              {n.id === 'categories' && uncategorized > 0 && (
                <span className="rail-badge" title="Kategorisiz belge">
                  {uncategorized > 999 ? '999+' : uncategorized}
                </span>
              )}
            </button>
          </Fragment>
        ))}
        <div className="rail-foot">
          {(upd.state === 'ready' || (upd.state === 'available' && upd.portable)) && (
            <button
              type="button"
              className="rail-item rail-update"
              title={updateText(upd, __APP_VERSION__)}
              onClick={() => (upd.state === 'ready' ? installUpdate() : setPage('settings'))}
            >
              <IconRefresh size={18} />
              <span className="rail-label">{upd.state === 'ready' ? 'Güncelle' : 'Yeni sürüm'}</span>
            </button>
          )}
          <button type="button" className="rail-item" onClick={() => setPaletteOpen(true)} title="Mükellef, sayfa ya da işlem ara (Ctrl+K)">
            <IconSearch size={18} />
            <span className="rail-label">Ara</span>
          </button>
          <button
            type="button"
            className="rail-item"
            onClick={() => setThemePref(theme.resolved === 'dark' ? 'light' : 'dark')}
            title={theme.resolved === 'dark' ? 'Açık temaya geç' : 'Koyu temaya geç'}
          >
            {theme.resolved === 'dark' ? <IconSun size={18} /> : <IconMoon size={18} />}
            <span className="rail-label">Tema</span>
          </button>
          <button type="button" className={`rail-item ${page === 'settings' ? 'active' : ''}`} onClick={() => setPage('settings')} title="Ayarlar">
            <IconSettings size={20} />
            <span className="rail-label">Ayarlar</span>
          </button>
          <div className="app-version">v{__APP_VERSION__}</div>
        </div>
      </nav>

      <aside className="client-panel" aria-label="Mükellefler">
        <ClientList
          rows={rows}
          clients={db.settings.clients}
          filters={filters}
          onPick={pickClient}
          onManage={() => setPage('clients')}
          onTogglePin={togglePin}
          batch={latestBatch && { id: latestBatch.id, count: latestBatch.keys.length }}
          onPickBatch={showBatch}
        />
      </aside>

      <main className="content">
        {loadError && (
          <div className="banner banner-error">
            Veri dosyası okunamadı: {loadError}. Değişiklikler kaydedilmiyor; Ayarlar › Veri'den bir yedeği geri yükleyin.
          </div>
        )}
        {page === 'dashboard' && (
          <DashboardPage
            filters={filters}
            setFilters={setFilters}
            onOpenList={openList}
            onProcessClient={processClient}
            onManageClients={() => setPage('clients')}
          />
        )}
        {page === 'invoices' && (
          <InvoicesPage
            filters={filters}
            setFilters={setFilters}
            selectedKey={selectedKey}
            setSelectedKey={setSelectedKey}
            onOpenPhone={() => setPhoneOpen(true)}
            onProcess={(queue, start, title) => setProcessing({ queue, start, title })}
            onManageClients={() => setPage('clients')}
            onOpenReport={() => setPage('reports')}
            keyboard={listKeys}
          />
        )}
        {page === 'reports' && <ReportsPage filters={filters} setFilters={setFilters} onShowList={openList} />}
        {page === 'tools' && <ToolsPage />}
        {page === 'clients' && <ClientsPage onShowClient={(id) => pickClient(id)} />}
        {page === 'categories' && (
          <CategoriesPage
            initialScope={filters.client}
            onShowInvoices={(categoryId, client) => openList({ category: categoryId, period: 'all', ...(client ? { client } : {}) })}
          />
        )}
        {page === 'parties' && (
          <PartiesPage initialScope={filters.client} onShowParty={(id, client) => openList({ search: id, period: 'all', ...(client ? { client } : {}) })} />
        )}
        {page === 'settings' && <SettingsPage />}
      </main>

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
      {processing && (
        <ProcessMode queue={processing.queue} start={processing.start} title={processing.title} onClose={() => setProcessing(null)} />
      )}
      {paletteOpen && <CommandPalette commands={commands} onPickClient={pickClient} onClose={() => setPaletteOpen(false)} />}
      {shortcutsOpen && <ShortcutSheet onClose={() => setShortcutsOpen(false)} />}
      {importState?.running && importState.quiet && (
        <div className="bg-task">
          <span className="spinner" /> Telefondan gelen fotoğraf okunuyor… ({importState.done + 1}/{importState.total})
        </div>
      )}
      <Toasts />
    </div>
  )
}
