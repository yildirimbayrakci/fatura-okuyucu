import { useEffect, useRef, useState, type ReactNode } from 'react'
import { buildExportPayload } from '../../core/exportPayload'
import { newId } from '../../core/db'
import { docKind } from '../../core/docTypes'
import { suggestClients } from '../../core/report'
import { api } from './api'
import { ClientTree } from './components/ClientTree'
import { ImportDialog } from './components/ImportDialog'
import { PhoneDialog } from './components/PhoneDialog'
import { ProcessMode } from './components/ProcessMode'
import { Button, Toasts } from './components/ui'
import { DEFAULT_FILTERS, type InvoiceFilters } from './filters'
import { sleep } from './format'
import { IconBriefcase, IconChart, IconInvoices, IconMoon, IconRefresh, IconSettings, IconSun, IconTag, IconUpload, IconUsers } from './icons'
import { useImporter } from './importer'
import { CategoriesPage } from './pages/CategoriesPage'
import { ClientsPage } from './pages/ClientsPage'
import { InvoicesPage } from './pages/InvoicesPage'
import { PartiesPage } from './pages/PartiesPage'
import { ReportsPage } from './pages/ReportsPage'
import { SettingsPage } from './pages/SettingsPage'
import { useStore } from './store'
import { setThemePref, useTheme } from './theme'
import { updateText, useUpdateStatus } from './update'

type Page = 'invoices' | 'clients' | 'reports' | 'categories' | 'parties' | 'settings'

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
let updateChecked = false

function installUpdate() {
  if (confirm('Aphos kapanıp yeni sürüm kurulacak ve yeniden açılacak. Verileriniz korunur. Devam edilsin mi?')) void api.updateInstall()
}

const NAV: { id: Page; label: string; icon: ReactNode }[] = [
  { id: 'invoices', label: 'Belgeler', icon: <IconInvoices size={18} /> },
  { id: 'clients', label: 'Mükellefler', icon: <IconBriefcase size={18} /> },
  { id: 'reports', label: 'Raporlar', icon: <IconChart size={18} /> },
  { id: 'categories', label: 'Kategoriler', icon: <IconTag size={18} /> },
  { id: 'parties', label: 'Cariler', icon: <IconUsers size={18} /> },
  { id: 'settings', label: 'Ayarlar', icon: <IconSettings size={18} /> },
]

export function App() {
  const store = useStore()
  const { db, rows, ready, loadError } = store
  const { run, state: importState, close: closeImport, batches, focus, showBatch } = useImporter()
  const [page, setPage] = useState<Page>('invoices')
  const [filters, setFilters] = useState<InvoiceFilters>(DEFAULT_FILTERS)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [phoneOpen, setPhoneOpen] = useState(false)
  const [processing, setProcessing] = useState<{ queue: string[]; start: number; title: string } | null>(null)
  const [reportCtx, setReportCtx] = useState<{ client?: string; period?: string }>({})
  const theme = useTheme()
  const dragDepth = useRef(0)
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

  const pickClient = (client: string, period: string) => {
    setFilters({ ...filters, client, period, status: filters.client === client ? filters.status : 'all', batch: null })
    setSelectedKey(null)
    setPage('invoices')
  }

  // "Son yükleme": içe aktarma bitince (ya da bildirimdeki "Göster" ile) liste o yüklemenin belgelerine geçer
  useEffect(() => {
    if (!focus) return
    setFilters({ ...DEFAULT_FILTERS, batch: focus.id })
    setSelectedKey(null)
    setPage('invoices')
  }, [focus])
  const latestBatch = batches[0]

  // Dosya/klasör sürükle-bırak (her sayfada).
  useEffect(() => {
    const onDragEnter = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return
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
      const paths = [...(e.dataTransfer?.files ?? [])].map((f) => api.getPathForFile(f)).filter(Boolean)
      if (paths.length) {
        setPage('invoices')
        void run(paths, { clientId: importClient.current })
      }
    }
    window.addEventListener('dragenter', onDragEnter)
    window.addEventListener('dragleave', onDragLeave)
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('drop', onDrop)
    return () => {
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
          if (fis.inv.source.region) {
            const t = performance.now()
            const [variants] = await api.ocrRegions(fis.inv.source.file, [fis.inv.source.region])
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
          summary.at03b = { title: document.querySelector('.page-head h1')?.textContent, drawer: !!document.querySelector('.drawer') }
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
          // Raporlar
          setReportCtx({ client: cid, period })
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
          treeGroups: document.querySelectorAll('.tree-group').length,
          treeMore: document.querySelector('.tree-more')?.textContent,
        }
        await api.selfTestShot('05c-mukellefler-cok')
        // Arama: sayfada ve kenar çubuğunda
        typeInto('.page .search input', 'mükellef 0042')
        typeInto('.tree-search input', '0042')
        await sleep(400)
        summary.clientSearch = {
          pageRows: [...document.querySelectorAll('.page .table-wrap tbody tr')].map((r) => r.querySelector('.strong')?.textContent),
          treeGroups: [...document.querySelectorAll('.tree-group .tree-link')].map((b) => b.textContent),
        }
        await api.selfTestShot('05d-mukellef-arama')
        typeInto('.page .search input', '')
        typeInto('.tree-search input', '')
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
            title: document.querySelector('.page-head h1')?.textContent,
            banner: document.querySelector('.batch-banner')?.textContent,
            rows: document.querySelectorAll('.table-wrap tbody tr').length,
            sidebar: document.querySelector('.tree-batch')?.textContent,
          }
          await api.selfTestShot('05h-son-yukleme')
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
        await api.selfTestShot('07-ayarlar')
        setPage('invoices')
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

  return (
    <div className="app">
      <nav className="sidebar">
        <div className="brand">
          <div className="brand-logo">A</div>
          <div>
            <div className="brand-name">Aphos</div>
            <div className="brand-sub">e-Fatura · e-Arşiv · Fiş</div>
          </div>
        </div>
        {NAV.map((n) => (
          <button
            key={n.id}
            type="button"
            className={`nav-item ${page === n.id ? 'active' : ''}`}
            onClick={() => {
              if (n.id === 'reports') setReportCtx({ client: filters.client, period: filters.period })
              setPage(n.id)
            }}
          >
            {n.icon}
            <span>{n.label}</span>
            {n.id === 'invoices' && rows.length > 0 && <span className="nav-count">{db.invoices.length}</span>}
            {n.id === 'categories' && uncategorized > 0 && (
              <span className="nav-count nav-count-warn" title="Kategorisiz fatura">
                {uncategorized}
              </span>
            )}
          </button>
        ))}
        <ClientTree
          rows={rows}
          clients={db.settings.clients}
          filters={filters}
          onPick={pickClient}
          onManage={() => setPage('clients')}
          batch={latestBatch && { id: latestBatch.id, count: latestBatch.keys.length }}
          onPickBatch={showBatch}
        />
        <div className="sidebar-foot">
          {(upd.state === 'ready' || (upd.state === 'available' && upd.portable)) && (
            <Button
              size="sm"
              variant="primary"
              icon={<IconRefresh size={14} />}
              title={updateText(upd, __APP_VERSION__)}
              onClick={() => (upd.state === 'ready' ? installUpdate() : setPage('settings'))}
            >
              {upd.state === 'ready' ? `Güncelle: v${upd.version}` : `Yeni sürüm: v${upd.version}`}
            </Button>
          )}
          <div className="app-version">Aphos v{__APP_VERSION__}</div>
          <button
            type="button"
            className="theme-toggle"
            onClick={() => setThemePref(theme.resolved === 'dark' ? 'light' : 'dark')}
            title={theme.resolved === 'dark' ? 'Açık temaya geç' : 'Koyu temaya geç'}
            aria-label={theme.resolved === 'dark' ? 'Açık temaya geç' : 'Koyu temaya geç'}
          >
            {theme.resolved === 'dark' ? <IconSun size={16} /> : <IconMoon size={16} />}
          </button>
        </div>
      </nav>

      <main className="content">
        {loadError && <div className="banner banner-error">Veri dosyası okunamadı: {loadError}</div>}
        {page === 'invoices' && (
          <InvoicesPage
            filters={filters}
            setFilters={setFilters}
            selectedKey={selectedKey}
            setSelectedKey={setSelectedKey}
            onOpenPhone={() => setPhoneOpen(true)}
            onProcess={(queue, start, title) => setProcessing({ queue, start, title })}
            onManageClients={() => setPage('clients')}
            onOpenReport={(client, period) => {
              setReportCtx({ client, period })
              setPage('reports')
            }}
          />
        )}
        {page === 'reports' && (
          <ReportsPage
            key={`${reportCtx.client}|${reportCtx.period}`}
            initialClient={reportCtx.client}
            initialPeriod={reportCtx.period}
            onShowList={(f) => {
              setFilters({ ...DEFAULT_FILTERS, ...f })
              setSelectedKey(null)
              setPage('invoices')
            }}
          />
        )}
        {page === 'clients' && <ClientsPage onShowClient={(id) => pickClient(id, 'all')} />}
        {page === 'categories' && (
          <CategoriesPage
            onShowInvoices={(categoryId) => {
              setFilters({ ...DEFAULT_FILTERS, category: categoryId })
              setPage('invoices')
            }}
          />
        )}
        {page === 'parties' && (
          <PartiesPage
            onShowParty={(id) => {
              setFilters({ ...DEFAULT_FILTERS, search: id })
              setPage('invoices')
            }}
          />
        )}
        {page === 'settings' && <SettingsPage />}
      </main>

      {dragging && !importState && (
        <div className="drop-overlay">
          <div className="drop-box">
            <IconUpload size={44} />
            <div>Bırakın — PDF, XML, ZIP, fotoğraf veya klasör</div>
            {importClient.current && (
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
      {importState?.running && importState.quiet && (
        <div className="bg-task">
          <span className="spinner" /> Telefondan gelen fotoğraf okunuyor… ({importState.done + 1}/{importState.total})
        </div>
      )}
      <Toasts />
    </div>
  )
}
