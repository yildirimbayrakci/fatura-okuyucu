import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { clientIndex } from '../../../core/categorize'
import { CONVERTERS, type Converter } from '../../../core/convert'
import { newId } from '../../../core/db'
import { isNotary, isReviewed, isSmm, isVehicle } from '../../../core/docTypes'
import { summarizeBatch } from '../../../core/importBatch'
import { buildExportPayload } from '../../../core/exportPayload'
import { findRow, suggestClients, totalsOf, type Row } from '../../../core/report'
import { displayName } from '../../../core/nameCase'
import { babsLimitOf, babsReport } from '../../../core/reports'
import { isReceipt } from '../../../core/receipt/toInvoice'
import type { DocStatus } from '../../../core/types'
import { nextOpenPeriod, STATUS_LABEL, STATUS_ORDER } from '../../../core/work'
import { api } from '../api'
import { celebrate } from '../blerp'
import { useDeleteDocuments } from '../archiver'
import { clientFolder } from '../../../core/archive'
import { portalName } from '../../../core/portals'
import { ClientPickList, ContextBar, PeriodGrid } from '../components/ContextBar'
import { ask } from '../components/dialogs'
import { InvoiceDetail } from '../components/InvoiceDetail'
import { TemplateExportDialog } from '../components/TemplateExportDialog'
import { Badge, Button, CategoryPill, ClientAvatar, Dropdown, Field, MenuItem, PageHeader, Segmented, StatusPill, Tip, TipText } from '../components/ui'
import { needsReview, rowMatches, type InvoiceFilters } from '../filters'
import { DEFAULT_SUMMARY, loadSummary, saveSummary, SUMMARY_CARDS, SUMMARY_COUNT, toggleSummary, type SummaryCardId } from '../summaryCards'
import { DIR_SHORT, money, monthLabel, periodLabel, SOURCE_SHORT, trDate, typeLabel } from '../format'
import {
  IconArrowIn,
  IconArrowOut,
  IconBriefcase,
  IconCalendar,
  IconChart,
  IconCheck,
  IconCloudDown,
  IconDown,
  IconEdit,
  IconExcel,
  IconGlobe,
  IconFilePlus,
  IconFilter,
  IconCopy,
  IconFolder,
  IconFolderPlus,
  IconInbox,
  IconLock,
  IconMore,
  IconPhone,
  IconPhoneUp,
  IconPlay,
  IconSearch,
  IconSheet,
  IconTrash,
  IconUpload,
  IconWarn,
  IconX,
} from '../icons'
import { dragOut } from '../dragOut'
import { useImporter } from '../importer'
import { useNav } from '../nav'
import { useStore } from '../store'
import { assignClient, patchRows, setPeriodClosed } from '../workActions'

type SortKey = 'date' | 'no' | 'counterparty' | 'category' | 'base' | 'vat' | 'taxInclusive' | 'payable'

const MAX_ROWS = 3000

function sortValue(r: Row, k: SortKey): string | number {
  switch (k) {
    case 'date':
      return r.inv.date
    case 'no':
      return r.inv.no
    case 'counterparty':
      return r.counterparty.name ?? r.counterparty.id
    case 'category':
      return r.categoryName
    case 'base':
      return r.base
    case 'vat':
      return r.vat
    case 'taxInclusive':
      return r.inv.taxInclusive
    case 'payable':
      return r.inv.payable
  }
}

const DRAWER_KEY = 'aphos.drawerWidth'
const DRAWER_DEFAULT = 480
const DRAWER_MIN = 380
/** Çekmece genişlerken sol sütuna (başlık, özet, araç çubuğu, liste) en az bu kadar yer bırakılır. */
const LIST_MIN = 540

function loadDrawerWidth(): number {
  try {
    const v = Number(localStorage.getItem(DRAWER_KEY))
    return Number.isFinite(v) && v >= DRAWER_MIN ? v : DRAWER_DEFAULT
  } catch {
    return DRAWER_DEFAULT
  }
}

function saveDrawerWidth(w: number) {
  try {
    localStorage.setItem(DRAWER_KEY, String(Math.round(w)))
  } catch {
    // depolama kullanılamıyor: genişlik yalnız bu oturumda geçerli
  }
}

/** Sağ çekmecenin sol kenarından sürüklenerek değiştirilen genişliği. */
function useDrawerWidth() {
  const pageRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(loadDrawerWidth)

  const onResizeStart = (e: ReactPointerEvent) => {
    const page = pageRef.current
    if (!page || e.button !== 0) return
    e.preventDefault()
    const handle = e.currentTarget as HTMLElement
    try {
      handle.setPointerCapture(e.pointerId)
    } catch {
      // yapay (test) olaylarında yakalama yapılamaz
    }
    document.body.classList.add('resizing')
    let last = width
    const move = (ev: PointerEvent) => {
      const rect = page.getBoundingClientRect()
      const max = Math.max(DRAWER_MIN, rect.width - LIST_MIN)
      last = Math.min(max, Math.max(DRAWER_MIN, rect.right - ev.clientX))
      setWidth(last)
    }
    const up = () => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', up)
      handle.removeEventListener('pointercancel', up)
      document.body.classList.remove('resizing')
      saveDrawerWidth(last)
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', up)
    handle.addEventListener('pointercancel', up)
  }

  const onResetWidth = () => {
    setWidth(DRAWER_DEFAULT)
    saveDrawerWidth(DRAWER_DEFAULT)
  }

  return { pageRef, width, onResizeStart, onResetWidth }
}

export function InvoicesPage({
  filters,
  setFilters,
  selectedKey,
  setSelectedKey,
  onOpenPhone,
  onProcess,
  onManageClients,
  keyboard,
}: {
  filters: InvoiceFilters
  setFilters: (f: InvoiceFilters) => void
  selectedKey: string | null
  setSelectedKey: (k: string | null) => void
  onOpenPhone: () => void
  onProcess: (queue: string[], start: number, title: string) => void
  onManageClients: () => void
  /** Liste kısayolları (/, ↑/↓, Esc) açık mı (işleme modu, pencereler kapalıyken) */
  keyboard: boolean
}) {
  const { db, rows, update, toast } = useStore()
  const { run, batches } = useImporter()
  const nav = useNav()
  // "Son yükleme" görünümü: yalnız o içe aktarmanın getirdiği belgeler
  const batch = filters.batch ? batches.find((b) => b.id === filters.batch) : undefined
  const batchKeys = useMemo(() => (batch ? new Set(batch.keys) : undefined), [batch])
  const batchNew = useMemo(() => new Set(batch?.newKeys ?? []), [batch])
  const inBatch = (r: Row) => !batchKeys || batchKeys.has(r.inv.key)
  const drawer = useDrawerWidth()
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'date', desc: true })
  const [sel, setSel] = useState<Set<string>>(() => new Set())
  // Excel › dönüştürücü şablonu seçildi: önizleme + kaydet penceresi
  const [templateExport, setTemplateExport] = useState<Converter | null>(null)
  const set = (patch: Partial<InvoiceFilters>) => setFilters({ ...filters, ...patch })
  // "Son yükleme" görünümü yüklemenin tüm belgelerini gösterir: mükellef ve dönem seçimi uygulanmaz
  const match: InvoiceFilters = batch ? { ...filters, client: 'all', period: 'all' } : filters
  const searchRef = useRef<HTMLInputElement>(null)
  const catColor = useMemo(() => new Map(db.categories.map((c) => [c.id, c.color])), [db.categories])
  const clientById = useMemo(() => new Map(db.settings.clients.map((c) => [c.id, c])), [db.settings.clients])
  const client = clientById.get(filters.client)
  const importClient = client?.id

  // Filtre değişince seçim temizlenir (görünmeyen satırlar yanlışlıkla değişmesin).
  useEffect(() => setSel(new Set()), [filters])
  // Oturumdan düşmüş bir yüklemeye bakılıyorsa (en çok 10 tutulur) normal listeye dön
  useEffect(() => {
    if (filters.batch && !batch) setFilters({ ...filters, batch: null })
  }, [filters, batch, setFilters])

  const statusCounts = useMemo(() => {
    const c: Record<'all' | DocStatus, number> = { all: 0, new: 0, checked: 0, ask: 0, done: 0, excluded: 0 }
    for (const r of rows) {
      if (!inBatch(r) || !rowMatches(r, match, true)) continue
      c[r.status]++
      if (r.status !== 'excluded') c.all++
    }
    return c
    // inBatch batchKeys'e bağlı
  }, [rows, filters, batchKeys])

  // Özet kartları: durum sekmesinden bağımsız, hariç tutulanlar olmadan (sayımlarla aynı kapsam)
  const scopeRows = useMemo(
    () => rows.filter((r) => inBatch(r) && r.status !== 'excluded' && rowMatches(r, match, true)),
    // inBatch batchKeys'e bağlı
    [rows, filters, batchKeys],
  )
  const scopeIn = useMemo(() => totalsOf(scopeRows.filter((r) => r.direction === 'in')), [scopeRows])
  const scopeOut = useMemo(() => totalsOf(scopeRows.filter((r) => r.direction === 'out')), [scopeRows])
  const stopaj = useMemo(() => {
    const s = { in: 0, out: 0 }
    for (const r of scopeRows) if (r.direction === 'in' || r.direction === 'out') s[r.direction] += r.inv.incomeTaxWithholding ?? 0
    return { in: Math.round(s.in * 100) / 100, out: Math.round(s.out * 100) / 100 }
  }, [scopeRows])
  // Özet kartlarının seçimi (kalem): kaydedilen dört kart ve menüdeki taslak (dördü tamamlanınca kaydedilir)
  const [cards, setCards] = useState<SummaryCardId[]>(loadSummary)
  const [draftCards, setDraftCards] = useState<SummaryCardId[]>(cards)

  const filtered = useMemo(() => {
    const list = rows.filter((r) => inBatch(r) && rowMatches(r, match))
    const dir = sort.desc ? -1 : 1
    return list.sort((a, b) => {
      const va = sortValue(a, sort.key)
      const vb = sortValue(b, sort.key)
      return (typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb), 'tr')) * dir
    })
  }, [rows, filters, sort, batchKeys])

  const totalsIn = useMemo(() => totalsOf(filtered.filter((r) => r.direction === 'in')), [filtered])
  const filteredIn = totalsIn.count
  const totalsOut = useMemo(() => totalsOf(filtered.filter((r) => r.direction === 'out')), [filtered])
  const filteredOut = totalsOut.count
  const uncategorized = filtered.filter((r) => r.categoryId === null).length
  const withIssues = filtered.filter((r) => r.inv.issues.some((i) => i.level === 'warn') || r.late).length
  const unreviewedRows = filtered.filter(needsReview)
  const unreviewed = unreviewedRows.length
  const unreviewedContracts = unreviewedRows.filter((r) => isVehicle(r.inv)).length
  const lateRows = filtered.filter((r) => r.late)
  const unassigned = useMemo(() => rows.filter((r) => !r.clientId && r.status !== 'excluded').length, [rows])
  const suggestions = useMemo(() => suggestClients(db, 3), [db])
  const selected = selectedKey ? findRow(rows, selectedKey) : undefined
  // Belge başka mükellefe atanınca satır anahtarı değişir; seçimi yeni anahtara taşı.
  useEffect(() => {
    if (selected && selected.key !== selectedKey) setSelectedKey(selected.key)
  }, [selected, selectedKey, setSelectedKey])
  const selectedRows = filtered.filter((r) => sel.has(r.key))

  // Seçili mükellef + ay: dönem özeti ve kapatma
  const isMonth = /^\d{4}-\d{2}$/.test(filters.period)
  const periodRows = useMemo(
    () => (client && isMonth ? rows.filter((r) => r.clientId === client.id && r.period === filters.period && r.status !== 'excluded') : []),
    [rows, client, isMonth, filters.period],
  )
  const periodClosedAt = client && isMonth ? client.closed?.[filters.period] : undefined
  // Ba / Bs kartı: yalnız bir mükellef ve ay seçiliyken ve kart seçiliyse hesaplanır
  const babs = useMemo(() => (cards.includes('babs') && client && isMonth ? babsReport(periodRows, db) : null), [cards, client, isMonth, periodRows, db])
  const periodStat = {
    total: periodRows.length,
    done: periodRows.filter((r) => r.status === 'done').length,
    ask: periodRows.filter((r) => r.status === 'ask').length,
  }

  const addClient = (id: string, name?: string) => {
    update((d) => ({ ...d, settings: { ...d.settings, clients: [...d.settings.clients, { id: newId('m'), name: name || id, taxIds: [id] }] } }))
    toast(`${name || id} mükellef olarak eklendi`, 'success')
  }

  const contextLabel = [client?.name ?? (filters.client === 'none' ? 'Atanmamış' : 'Tüm mükellefler'), filters.period !== 'all' && periodLabel(filters.period)]
    .filter(Boolean)
    .join(' · ')

  const describeFilters = () => {
    const parts: string[] = [contextLabel]
    if (filters.status !== 'all') parts.push(`Durum: ${STATUS_LABEL[filters.status]}`)
    if (filters.direction !== 'all') parts.push(DIR_SHORT[filters.direction])
    if (filters.docType !== 'all')
      parts.push(
        { fatura: 'Yalnız faturalar', fis: 'Yalnız fişler', noter: 'Yalnız noter makbuzları', smm: 'Yalnız e-SMM', arac: 'Yalnız araç satış sözleşmeleri' }[
          filters.docType
        ],
      )
    if (filters.onlyUnreviewed) parts.push(filters.docType === 'arac' ? 'Kontrol bekleyen sözleşmeler' : filters.docType === 'fis' ? 'Kontrol bekleyen fişler' : 'Kontrol bekleyen fiş / sözleşmeler')
    if (filters.category !== 'all')
      parts.push(`Kategori: ${filters.category === 'none' ? 'Kategorisiz' : db.categories.find((c) => c.id === filters.category)?.name}`)
    if (filters.search) parts.push(`Arama: "${filters.search}"`)
    if (filters.onlyIssues) parts.push('Yalnız uyarılı')
    return parts.join(', ')
  }

  const exportExcel = async () => {
    if (!filtered.length) return toast('Dışa aktarılacak belge yok', 'error')
    const payload = buildExportPayload(filtered, db, describeFilters())
    const stamp = filters.period !== 'all' ? filters.period : new Date().toISOString().slice(0, 10)
    const who = (client?.name ?? 'Belgeler').replace(/[<>:"/\\|?*]+/g, ' ').trim().slice(0, 40)
    try {
      const path = await api.exportExcel(payload, `${who}-${stamp}.xlsx`)
      if (path) {
        toast(`Excel kaydedildi: ${path.split(/[\\/]/).pop()}`, 'success', { label: 'Aç', run: () => api.openPath(path) })
        celebrate()
      }
    } catch (err) {
      toast(`Excel yazılamadı: ${(err as Error).message} (dosya Excel'de açık olabilir)`, 'error')
    }
  }

  const pickFiles = async () => run(await api.pickFiles(), { clientId: importClient })
  const pickFolder = async () => run(await api.pickFolder(), { clientId: importClient })

  const startProcess = () => {
    if (!filtered.length) return toast('İşlenecek belge yok', 'error')
    const keys = filtered.map((r) => r.key)
    const start = selectedKey ? Math.max(0, keys.indexOf(selectedKey)) : 0
    setSelectedKey(null)
    onProcess(keys, start, contextLabel + (filters.status !== 'all' ? ` · ${STATUS_LABEL[filters.status]}` : ''))
  }

  const togglePeriodClosed = async () => {
    if (!client || !isMonth) return
    if (periodClosedAt) {
      const ok = await ask({
        title: 'Dönemi yeniden aç',
        message: `${displayName(client.name)} · ${monthLabel(filters.period)} dönemi yeniden açılsın mı? Belgelerin kilidi kalkar.`,
        ok: 'Yeniden aç',
      })
      if (!ok) return
      update((d) => setPeriodClosed(d, client.id, filters.period, false))
      toast('Dönem yeniden açıldı', 'info')
      return
    }
    const waiting = periodStat.total - periodStat.done
    const msg = waiting
      ? `${waiting} belge henüz "İşlendi" değil. ${monthLabel(filters.period)} dönemi yine de kapatılsın mı?`
      : `${displayName(client.name)} · ${monthLabel(filters.period)} dönemi kapatılsın mı? (beyan edildi; belgeler kilitlenir)`
    if (!(await ask({ title: 'Dönemi kapat', message: msg, ok: 'Dönemi kapat' }))) return
    update((d) => setPeriodClosed(d, client.id, filters.period, true))
    toast('Dönem kapatıldı; bu döneme sonradan gelen belgeler uyarıyla gösterilir', 'success')
  }

  // Toplu işlemler
  const bulkStatus = (status: DocStatus) => {
    const locked = selectedRows.filter((r) => r.locked).length
    update((d) => patchRows(d, selectedRows, { status }))
    toast(`${selectedRows.length - locked} belge: ${STATUS_LABEL[status]}${locked ? ` (${locked} kapalı dönemde, değişmedi)` : ''}`, 'success')
    setSel(new Set())
  }
  const bulkAssign = (clientId: string) => {
    const ix = clientIndex(db.settings.clients)
    const assignable = selectedRows.filter((r) => !r.locked && (isReceipt(r.inv) || !(ix.byTaxId.has(r.inv.buyer.id) || ix.byTaxId.has(r.inv.seller.id))))
    update((d) => assignClient(d, assignable.map((r) => r.inv.key), clientId || undefined))
    const skipped = selectedRows.length - assignable.length
    toast(
      `${assignable.length} belge ${clientId ? `${clientById.get(clientId)?.name} mükellefine atandı` : 'atanmamış yapıldı'}${skipped ? ` · ${skipped} belge VKN/TCKN ile eşleştiği ya da dönemi kapalı olduğu için değişmedi` : ''}`,
      'success',
    )
    setSel(new Set())
  }
  const bulkMove = (period: string) => {
    if (!/^\d{4}-\d{2}$/.test(period)) return
    update((d) => patchRows(d, selectedRows, { period }))
    toast(`${selectedRows.filter((r) => !r.locked).length} belge ${monthLabel(period)} dönemine taşındı`, 'success')
    setSel(new Set())
  }
  /** Satırların dosyaları (aynı dosyadan çıkan belgeler tek dosya). */
  const filesOf = (list: Row[]) => [...new Set(list.map((r) => r.inv.source.file).filter(Boolean))]
  const copySelectedFiles = async () => {
    const files = filesOf(selectedRows)
    const r = await api.copyFilesTo(files)
    if (!r) return
    toast(`${r.copied} dosya kopyalandı${r.missing ? ` · ${r.missing} dosya bulunamadı` : ''}`, r.missing ? 'error' : 'success', {
      label: 'Klasörü aç',
      run: () => void api.openPath(r.folder),
    })
    if (r.copied) celebrate()
  }
  const moveLate = () => {
    update((d) => {
      let next = d
      for (const r of lateRows) next = patchRows(next, [r], { period: nextOpenPeriod(clientById.get(r.clientId ?? ''), r.period) }, { force: true })
      return next
    })
    toast(`${lateRows.length} belge sonraki açık döneme taşındı`, 'success')
  }

  const visible = filtered.slice(0, MAX_ROWS)
  const allSelected = visible.length > 0 && visible.every((r) => sel.has(r.key))
  const toggleAll = () => setSel(allSelected ? new Set() : new Set(visible.map((r) => r.key)))
  const toggleOne = (key: string) =>
    setSel((s) => {
      const n = new Set(s)
      if (n.has(key)) n.delete(key)
      else n.add(key)
      return n
    })

  // Silme: seçili (işaretli) belgeler toplu, açık belge tek tek; açık belge silinince listede sonrakine geçilir
  const deleteDocuments = useDeleteDocuments()
  const neighborOf = (key: string) => {
    const i = visible.findIndex((r) => r.key === key)
    return i < 0 ? null : ((visible[i + 1] ?? visible[i - 1])?.key ?? null)
  }
  const nextAfterSelected = selected ? neighborOf(selected.key) : null
  const bulkDelete = async () => {
    if (!(await deleteDocuments(selectedRows))) return
    setSel(new Set())
    if (selected && selectedRows.some((r) => r.inv.key === selected.inv.key)) setSelectedKey(null)
  }
  const deleteOpen = async () => {
    if (selected && (await deleteDocuments([selected]))) setSelectedKey(nextAfterSelected)
  }
  /** Satırdaki çöp kutusu: açık belge silinirse panel sonraki belgeye geçer */
  const deleteRow = async (r: Row) => {
    const next = r.key === selectedKey ? neighborOf(r.key) : selectedKey
    if (!(await deleteDocuments([r]))) return
    setSelectedKey(next)
    setSel((s) => {
      if (!s.has(r.key)) return s
      const n = new Set(s)
      n.delete(r.key)
      return n
    })
  }

  // Liste kısayolları: "/" arama, ↑/↓ önceki / sonraki belge (ayrıntı açılır), Esc ayrıntıyı kapatır
  useEffect(() => {
    if (!keyboard) return
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable="true"]')
      if (typing || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('.modal-backdrop, .dropdown-panel, .ctab-panel')) return
      if (e.key === '/') {
        e.preventDefault()
        searchRef.current?.focus()
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const keys = visible.map((r) => r.key)
        if (!keys.length) return
        e.preventDefault()
        const i = selectedKey ? keys.indexOf(selectedKey) : -1
        const next = e.key === 'ArrowDown' ? Math.min(keys.length - 1, i + 1) : Math.max(0, i - 1)
        setSelectedKey(keys[next])
        requestAnimationFrame(() => document.querySelector('.grid tbody tr.selected')?.scrollIntoView({ block: 'nearest' }))
      } else if (e.key === 'Escape' && selectedKey) {
        setSelectedKey(null)
      } else if (e.key === 'Delete' && (sel.size || selected)) {
        e.preventDefault()
        if (sel.size) bulkDelete()
        else deleteOpen()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // bulkDelete / deleteOpen seçime ve listeye bağlı
  }, [keyboard, visible, selectedKey, setSelectedKey, sel, selected])

  const th = (key: SortKey, label: string, cls = '') => (
    <th className={`sortable ${cls}`} onClick={() => setSort((s) => ({ key, desc: s.key === key ? !s.desc : key !== 'counterparty' && key !== 'no' && key !== 'category' }))}>
      {label}
      {sort.key === key && <span className="sort-arrow">{sort.desc ? '▾' : '▴'}</span>}
    </th>
  )

  if (!rows.length) {
    return (
      <div className="page">
        <PageHeader title="Belgeler" />
        <div className="empty-drop">
          <IconUpload size={40} />
          <h2>Faturaları ve fişleri buraya sürükleyip bırakın</h2>
          <p>
            e-Fatura / e-Arşiv <strong>PDF</strong> (karekodlu veya karekodsuz), <strong>XML</strong> (UBL-TR), bunları içeren <strong>ZIP</strong>{' '}
            dosyaları ya da yazar kasa fişlerinin <strong>fotoğrafları</strong> (JPG/PNG; bir fotoğrafta birden çok fiş olabilir). Klasör de
            bırakabilirsiniz.
          </p>
          <div className="btn-row center">
            <Button variant="primary" icon={<IconFilePlus />} onClick={pickFiles}>
              Dosya seç
            </Button>
            <Button icon={<IconFolder />} onClick={pickFolder}>
              Klasör seç
            </Button>
            <Button icon={<IconPhone />} onClick={onOpenPhone}>
              Telefondan gönder
            </Button>
          </div>
          <p className="muted small">
            Belgeler, alıcı / satıcı VKN-TCKN'si eşleşen mükellefe otomatik bağlanır.{' '}
            <button type="button" className="link-btn" onClick={onManageClients}>
              Mükellefleri tanımlayın
            </button>
          </p>
        </div>
      </div>
    )
  }

  const isAll = filters.client === 'all'
  const docTypeLabel: Record<InvoiceFilters['docType'], string> = {
    all: 'Tüm belge türleri',
    fatura: 'Faturalar',
    fis: 'Fişler',
    noter: 'Noter makbuzları',
    smm: 'e-SMM',
    arac: 'Araç satış sözleşmeleri',
  }
  const chips: { label: string; clear: Partial<InvoiceFilters> }[] = [
    ...(filters.docType !== 'all' ? [{ label: `Tür: ${docTypeLabel[filters.docType]}`, clear: { docType: 'all' as const } }] : []),
    ...(filters.category !== 'all'
      ? [
          {
            label: `Kategori: ${filters.category === 'none' ? 'Kategorisiz' : (db.categories.find((c) => c.id === filters.category)?.name ?? '?')}`,
            clear: { category: 'all' },
          },
        ]
      : []),
    ...(filters.onlyIssues ? [{ label: 'Yalnız uyarılı', clear: { onlyIssues: false } }] : []),
    ...(filters.onlyUnreviewed ? [{ label: 'Kontrol bekleyen', clear: { onlyUnreviewed: false } }] : []),
  ]
  const showUnassigned = db.settings.clients.length > 0 && unassigned > 0 && (isAll || filters.client === 'none')
  // Yükleme ipuçlarında: yüklenenlerin kime atanacağı
  const toWhom = client && `Yüklenenler ${displayName(client.name)} mükellefine atanır`
  const portals = client?.portals ?? []
  // Dönem işlemleri tek "⋯" menüsünde (gruplu); başlık satırı dolmasın
  const monthActions = client && isMonth && !batch && (
    <Dropdown
      trigger={<IconMore size={18} />}
      triggerClass="btn btn-secondary btn-sm btn-icon"
      label="Dönem işlemleri"
      title="Dönem işlemleri"
      align="right"
      panelClass="menu-panel"
    >
      {(close) => (
        <>
          <div className="menu-group">Dönem · {monthLabel(filters.period)}</div>
          <MenuItem
            icon={<IconChart size={15} />}
            onClick={() => {
              close()
              nav.openClient(client.id, { section: 'report' })
            }}
          >
            Dönem raporu
          </MenuItem>
          <MenuItem
            icon={<IconLock size={15} />}
            hint={periodClosedAt ? `kapalı · ${trDate(periodClosedAt.slice(0, 10))}` : undefined}
            onClick={() => {
              close()
              togglePeriodClosed()
            }}
          >
            {periodClosedAt ? 'Dönemi yeniden aç' : 'Dönemi kapat'}
          </MenuItem>
        </>
      )}
    </Dropdown>
  )

  // Belgeler sekmesinin görünümleri (mükellef sekmesinde yok): tüm mükellefler, atanmamış, son yükleme
  const latestBatch = batches[0]
  const viewSwitch = !client && (
    <Segmented
      value={batch ? 'batch' : filters.client === 'none' ? 'none' : 'all'}
      onChange={(v) => (v === 'batch' ? latestBatch && set({ batch: latestBatch.id }) : set({ client: v, batch: null }))}
      options={[
        { value: 'all', label: 'Tüm mükellefler' },
        ...(unassigned > 0 || filters.client === 'none' ? [{ value: 'none', label: `Atanmamış (${unassigned})` }] : []),
        ...(latestBatch ? [{ value: 'batch', label: `Son yükleme (${latestBatch.keys.length})` }] : []),
      ]}
    />
  )

  // Dikkat isteyenler tek satırda: en çok üçü görünür, gerisi "+N daha" altında
  const attentionItems = [
    showUnassigned && (
      <span key="unassigned" className="attention-item">
        <strong>{unassigned} belge</strong> hiçbir mükellefe bağlı değil
        {suggestions[0] && (
          <>
            {' '}
            (sık geçen: <strong>{suggestions[0].name ?? suggestions[0].id}</strong>)
          </>
        )}
        {filters.client !== 'none' && (
          <button type="button" className="link-btn" onClick={() => set({ client: 'none', period: 'all' })}>
            Göster
          </button>
        )}
        {suggestions[0] && (
          <button type="button" className="link-btn" onClick={() => addClient(suggestions[0].id, suggestions[0].name)}>
            Mükellef olarak ekle
          </button>
        )}
      </span>
    ),
    lateRows.length > 0 && (
      <span key="late" className="attention-item">
        <strong>{lateRows.length} belge</strong> kapatılmış döneme sonradan geldi
        <button type="button" className="link-btn" onClick={moveLate}>
          Sonraki açık döneme taşı
        </button>
      </span>
    ),
    unreviewed > 0 && (
      <button
        key="review"
        type="button"
        className="attention-item attention-link"
        onClick={() => set({ onlyUnreviewed: true, docType: !unreviewedContracts ? 'fis' : unreviewedContracts === unreviewed ? 'arac' : 'all' })}
      >
        <strong>{unreviewed}</strong> {!unreviewedContracts ? 'fiş' : unreviewedContracts === unreviewed ? 'sözleşme' : 'fiş / sözleşme'} kontrol bekliyor
      </button>
    ),
    withIssues > 0 && (
      <button key="issues" type="button" className="attention-item attention-link" onClick={() => set({ onlyIssues: true })}>
        <strong>{withIssues}</strong> uyarılı belge
      </button>
    ),
    uncategorized > 0 && (
      <button key="uncat" type="button" className="attention-item attention-link" onClick={() => set({ category: 'none' })}>
        <strong>{uncategorized}</strong> kategorisiz
      </button>
    ),
  ].filter(Boolean)

  // Özet kartları: her zaman dört kart; hangileri olduğu kalem düğmesiyle seçilir (varsayılan satış, alış, KDV farkı, ilerleme)
  const vatDiff = scopeOut.vat - scopeOut.withholding - scopeIn.vat
  const progressTotal = statusCounts.all
  const pct = (n: number) => (progressTotal ? `${(n / progressTotal) * 100}%` : '0%')
  const cardBody: Record<SummaryCardId, ReactNode> = {
    sales: (
      <div key="sales" className="sum-card">
        <div className="sum-label">Satışlar · {scopeOut.count} belge</div>
        <div className="sum-value">
          {money(scopeOut.base)} <small>matrah</small>
        </div>
        <div className="sum-sub">
          KDV {money(scopeOut.vat)}
          {scopeOut.withholding > 0 && ` · tevkifat ${money(scopeOut.withholding)}`}
        </div>
      </div>
    ),
    purchases: (
      <div key="purchases" className="sum-card">
        <div className="sum-label">Alışlar · {scopeIn.count} belge</div>
        <div className="sum-value">
          {money(scopeIn.base)} <small>matrah</small>
        </div>
        <div className="sum-sub">İndirilecek KDV {money(scopeIn.vat)}</div>
      </div>
    ),
    vatDiff: (
      <div
        key="vatDiff"
        className="sum-card"
        title="Satışlardaki KDV − alıcının tevkif ettiği KDV − alışlardaki KDV. Devreden KDV dahil değildir; beyanname öncesi muhasebe kayıtlarıyla karşılaştırın."
      >
        <div className="sum-label">KDV farkı (kontrol amaçlı)</div>
        <div className="sum-value">{money(vatDiff)}</div>
        <div className="sum-sub">Devreden KDV hariç</div>
      </div>
    ),
    progress: (
      <div key="progress" className="sum-card sum-progress">
        <div className="sum-label">
          İlerleme · {statusCounts.done} / {progressTotal} işlendi
        </div>
        <div className="sum-meter" aria-hidden="true">
          <i className="m-done" style={{ width: pct(statusCounts.done) }} />
          <i className="m-checked" style={{ width: pct(statusCounts.checked) }} />
          <i className="m-ask" style={{ width: pct(statusCounts.ask) }} />
        </div>
        <div className="sum-legend">
          <span className="m-done">İşlendi {statusCounts.done}</span>
          <span className="m-checked">Kontrol {statusCounts.checked}</span>
          <span className="m-ask">Soru {statusCounts.ask}</span>
          <span className="m-new">Yeni {statusCounts.new}</span>
        </div>
      </div>
    ),
    withholding: (
      <div key="withholding" className="sum-card" title="KDV tevkifatı: satışlarda alıcının tevkif ettiği, alışlarda mükellefin sorumlu sıfatıyla beyan edeceği (KDV-2)">
        <div className="sum-label">Tevkifat</div>
        <div className="sum-value">{money(scopeOut.withholding + scopeIn.withholding)}</div>
        <div className="sum-sub">
          Satış {money(scopeOut.withholding)} · Alış (KDV-2) {money(scopeIn.withholding)}
        </div>
      </div>
    ),
    stopaj: (
      <div key="stopaj" className="sum-card" title="Gelir vergisi stopajı (e-SMM vb.)">
        <div className="sum-label">Stopaj · G.V.</div>
        <div className="sum-value">{money(stopaj.in + stopaj.out)}</div>
        <div className="sum-sub">
          Alış {money(stopaj.in)} · Satış {money(stopaj.out)}
        </div>
      </div>
    ),
    babs: babs ? (
      <button
        key="babs"
        type="button"
        className="sum-card sum-card-btn"
        onClick={() => client && nav.openClient(client.id, { section: 'report' })}
        title="Aynı karşı tarafla aylık KDV hariç toplamı sınırı aşanlar; ayrıntı Dönem raporunda"
      >
        <div className="sum-label">Ba / Bs · sınır {money(babsLimitOf(db))}</div>
        <div className="sum-value">
          {babs.ba.length} / {babs.bs.length} <small>karşı taraf</small>
        </div>
        <div className="sum-sub">Form Ba (alış) · Form Bs (satış)</div>
      </button>
    ) : (
      <div key="babs" className="sum-card">
        <div className="sum-label">Ba / Bs</div>
        <div className="sum-value">—</div>
        <div className="sum-sub">Bir mükellef ve ay seçin</div>
      </div>
    ),
    questions: (
      <button key="questions" type="button" className="sum-card sum-card-btn" onClick={() => set({ status: 'ask' })} disabled={!statusCounts.ask}>
        <div className="sum-label">Açık sorular</div>
        <div className={`sum-value ${statusCounts.ask ? 'tone-ask' : ''}`}>
          {statusCounts.ask} <small>belge</small>
        </div>
        <div className="sum-sub">{statusCounts.ask ? 'Sorulacak belgeleri göster' : 'Sorulacak belge yok'}</div>
      </button>
    ),
  }
  const summaryCards = (
    <section className="sum-cards" aria-label="Dönem özeti">
      {cards.map((id) => cardBody[id])}
      <Dropdown
        trigger={<IconEdit size={14} />}
        triggerClass="icon-btn sum-edit"
        label="Özet kartlarını seç"
        title="Özet kartlarını seç"
        align="right"
        panelClass="menu-panel sum-edit-panel"
      >
        {() => {
          const toggle = (id: SummaryCardId) => {
            const next = toggleSummary(draftCards, id)
            setDraftCards(next)
            if (next.length === SUMMARY_COUNT) {
              setCards(next)
              saveSummary(next)
            }
          }
          return (
            <>
              <div className="menu-group">Özet kartları · {draftCards.length} / {SUMMARY_COUNT}</div>
              {SUMMARY_CARDS.map((c) => {
                const on = draftCards.includes(c.id)
                return (
                  <MenuItem
                    key={c.id}
                    icon={<span className={`sum-check ${on ? 'on' : ''}`}>{on && <IconCheck size={11} />}</span>}
                    hint={on ? `${draftCards.indexOf(c.id) + 1}.` : c.hint}
                    onClick={() => toggle(c.id)}
                  >
                    {c.label}
                  </MenuItem>
                )
              })}
              <div className="menu-note">
                {draftCards.length < SUMMARY_COUNT
                  ? `${SUMMARY_COUNT - draftCards.length} kart daha seçin.`
                  : 'Kartlar seçim sırasıyla gösterilir.'}{' '}
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => {
                    setDraftCards(DEFAULT_SUMMARY)
                    setCards(DEFAULT_SUMMARY)
                    saveSummary(DEFAULT_SUMMARY)
                  }}
                >
                  Varsayılana dön
                </button>
              </div>
            </>
          )
        }}
      </Dropdown>
    </section>
  )

  // Tek satırlık özet: sol sütun daralınca (belge paneli açıkken) dört kartın yerine aynı dört değer tek satırda
  const stripItem: Record<SummaryCardId, { label: string; value: ReactNode; title?: string }> = {
    sales: { label: 'Satış', value: money(scopeOut.base), title: `Satışlar · ${scopeOut.count} belge · KDV ${money(scopeOut.vat)}` },
    purchases: { label: 'Alış', value: money(scopeIn.base), title: `Alışlar · ${scopeIn.count} belge · KDV ${money(scopeIn.vat)}` },
    vatDiff: { label: 'KDV farkı', value: money(vatDiff), title: 'Kontrol amaçlı; devreden KDV hariç' },
    progress: {
      label: 'İşlendi',
      value: (
        <>
          {statusCounts.done}/{progressTotal}
          <span className="sum-meter strip-meter" aria-hidden="true">
            <i className="m-done" style={{ width: pct(statusCounts.done) }} />
            <i className="m-checked" style={{ width: pct(statusCounts.checked) }} />
            <i className="m-ask" style={{ width: pct(statusCounts.ask) }} />
          </span>
        </>
      ),
    },
    withholding: { label: 'Tevkifat', value: money(scopeOut.withholding + scopeIn.withholding) },
    stopaj: { label: 'Stopaj', value: money(stopaj.in + stopaj.out) },
    babs: { label: 'Ba/Bs', value: babs ? `${babs.ba.length}/${babs.bs.length}` : '—', title: babs ? undefined : 'Bir mükellef ve ay seçin' },
    questions: { label: 'Soru', value: <span className={statusCounts.ask ? 'tone-ask' : ''}>{statusCounts.ask}</span> },
  }
  const summaryStrip = (
    <section className="sum-strip" aria-label="Dönem özeti">
      {cards.map((id) => (
        <span key={id} className="strip-item" title={stripItem[id].title}>
          <span className="strip-label">{stripItem[id].label}</span>
          <strong>{stripItem[id].value}</strong>
        </span>
      ))}
    </section>
  )

  // Belge paneli kapalı başlar; bir belge açılınca sağda sekme çubuğunun altından sayfanın dibine kadar açılır (başlık, özet,
  // araç çubuğu ve liste solda daralır), ✕ / Esc ile kapanır. Kapalıyken yer ayrılmaz.
  const panelOpen = !!selected

  return (
    <div
      ref={drawer.pageRef}
      className={`page page-with-drawer ${panelOpen ? 'drawer-open' : ''}`}
      style={panelOpen ? { gridTemplateColumns: `minmax(${LIST_MIN}px, 1fr) min(${drawer.width}px, calc(100% - ${LIST_MIN}px))` } : undefined}
    >
      <div className="page-main list-layout">
        {batch ? (
          <header className="context-bar">
            <div className="context-row">
              <div className="context-main">
                <span className="avatar avatar-all" style={{ width: 26, height: 26 }}>
                  <IconUpload size={14} />
                </span>
                <span className="context-title context-title-plain">Son yükleme</span>
              </div>
              <div className="context-actions">{viewSwitch}</div>
            </div>
          </header>
        ) : (
          <ContextBar filters={filters} onChange={set} showDirection right={monthActions || viewSwitch} />
        )}
        {!batch && summaryCards}
        {!batch && summaryStrip}

        {!db.settings.clients.length && (
          <div className="banner">
            <IconBriefcase />
            <div className="banner-text">
              <strong>Mükelleflerinizi ekleyin.</strong> Belgeler alıcı / satıcı VKN-TCKN'sine göre mükellefe bağlanır; alış / satış ayrımı buna göre yapılır.
              {suggestions.length > 0 && ' Belgelerde sık geçenler:'}
            </div>
            <div className="banner-actions">
              {suggestions.map((s) => (
                <Button key={s.id} size="sm" onClick={() => addClient(s.id, s.name)}>
                  {s.name ?? s.id} <span className="mono muted">({s.id})</span>
                </Button>
              ))}
              <Button size="sm" variant="ghost" onClick={onManageClients}>
                Mükellefler…
              </Button>
            </div>
          </div>
        )}
        {attentionItems.length > 0 && (
          <div className="attention">
            <IconWarn size={15} className="warn-icon" />
            {attentionItems.slice(0, 3)}
            {attentionItems.length > 3 && (
              <Dropdown trigger={<span>+{attentionItems.length - 3} daha</span>} triggerClass="attention-more" panelClass="menu-panel attention-panel">
                {() => <div className="attention-list">{attentionItems.slice(3)}</div>}
              </Dropdown>
            )}
          </div>
        )}

        {batch &&
          (() => {
            const sum = summarizeBatch(batch, rows)
            const bc = batch.clientId ? clientById.get(batch.clientId) : undefined
            const when = new Date(batch.startedAt).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })
            const source =
              batch.origin === 'phone' ? 'Telefondan · ' : batch.origin === 'portal' ? 'Portaldan · ' : batch.origin === 'inbox' ? 'Gelen kutusundan · ' : ''
            return (
              <div className="batch-banner">
                <IconUpload size={18} />
                <div className="batch-info">
                  <div>
                    {when} · {source}
                    {bc ? <strong>{bc.name}</strong> : 'mükellef seçilmeden'} · {batch.files} dosya → {sum.docs} belge
                  </div>
                  <div className="batch-stats">
                    <Badge tone="good">{sum.fresh} yeni</Badge>
                    {sum.existing > 0 && <Badge title="Bu belgeler daha önce yüklenmişti; yenisi eklenmedi">{sum.existing} zaten kayıtlıydı</Badge>}
                    {batch.problems.length > 0 && (
                      <Badge tone="warn" title={batch.problems.map((p) => `${p.fileName}: ${p.msg}`).join('\n')}>
                        {batch.problems.length} sorunlu dosya
                      </Badge>
                    )}
                    {bc && sum.elsewhere > 0 && (
                      <span className="batch-warn">
                        <IconWarn size={13} /> {sum.elsewhere} belge {bc.name} yerine başka mükellefe ya da atanmamışa gitti (alıcı / satıcı VKN'si
                        farklı)
                      </span>
                    )}
                  </div>
                </div>
                <Button size="sm" onClick={() => setFilters({ ...filters, client: batch.clientId ?? 'all', batch: null })}>
                  {bc ? 'Mükellefin belgeleri' : 'Tüm belgeler'}
                </Button>
                <button type="button" className="icon-btn" onClick={() => set({ batch: null })} aria-label="Son yükleme görünümünü kapat">
                  <IconX size={15} />
                </button>
              </div>
            )
          })()}

        <div className="toolbar">
          <div className="search">
            <IconSearch size={15} />
            <input
              ref={searchRef}
              value={filters.search}
              placeholder="Ara: belge no, unvan, VKN, kalem, soru…  ( / )"
              onChange={(e) => set({ search: e.target.value })}
              onKeyDown={(e) => e.key === 'Escape' && (e.currentTarget.blur(), filters.search && set({ search: '' }))}
            />
          </div>
          <Dropdown
            trigger={
              <>
                <IconFilter size={14} />
                <span>Filtre{chips.length ? ` (${chips.length})` : ''}</span>
              </>
            }
            triggerClass={`btn btn-${chips.length ? 'primary' : 'secondary'} btn-sm`}
            panelClass="filter-panel"
          >
            {() => (
              <div className="filter-form">
                <Field label="Belge türü">
                  <select value={filters.docType} onChange={(e) => set({ docType: e.target.value as InvoiceFilters['docType'] })}>
                    <option value="all">Tüm belge türleri</option>
                    <option value="fatura">Yalnız faturalar</option>
                    <option value="fis">Yalnız fişler</option>
                    <option value="noter">Yalnız noter makbuzları</option>
                    <option value="smm">Yalnız e-SMM (serbest meslek makbuzu)</option>
                    <option value="arac">Yalnız araç satış sözleşmeleri</option>
                  </select>
                </Field>
                <Field label="Kategori">
                  <select value={filters.category} onChange={(e) => set({ category: e.target.value })}>
                    <option value="all">Tüm kategoriler</option>
                    <option value="none">Kategorisiz</option>
                    {db.categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <label className="check">
                  <input type="checkbox" checked={filters.onlyIssues} onChange={(e) => set({ onlyIssues: e.target.checked })} />
                  Yalnız uyarılı
                </label>
                <label className="check">
                  <input type="checkbox" checked={filters.onlyUnreviewed} onChange={(e) => set({ onlyUnreviewed: e.target.checked })} />
                  Yalnız kontrol bekleyen fiş / sözleşme
                </label>
                {chips.length > 0 && (
                  <button type="button" className="link-btn" onClick={() => set({ docType: 'all', category: 'all', onlyIssues: false, onlyUnreviewed: false })}>
                    Filtreleri temizle
                  </button>
                )}
              </div>
            )}
          </Dropdown>
          {chips.map((c) => (
            <span key={c.label} className="filter-chip">
              {c.label}
              <button type="button" onClick={() => set(c.clear)} aria-label={`${c.label} filtresini kaldır`}>
                <IconX size={11} />
              </button>
            </span>
          ))}
          <span className="toolbar-spacer" />
          {/* Yükleme ve dışa aktarma: yalnız simgeler, açıklama ipucunda */}
          <div className="icon-bar" role="toolbar" aria-label="Belge ekle ve dışa aktar">
            <Tip text={<TipText title="Dosya ekle" lines={['PDF, XML, ZIP ya da fiş / sözleşme fotoğrafı', 'Pencereye sürükleyip bırakarak da eklenebilir', toWhom]} />}>
              <button type="button" className="icon-btn" aria-label="Dosya ekle" onClick={() => void pickFiles()}>
                <IconFilePlus size={17} />
              </button>
            </Tip>
            <Tip text={<TipText title="Klasör ekle" lines={['Klasördeki tüm belgeler (alt klasörler dahil)', toWhom]} />}>
              <button type="button" className="icon-btn" aria-label="Klasör ekle" onClick={() => void pickFolder()}>
                <IconFolderPlus size={17} />
              </button>
            </Tip>
            <Tip text={<TipText title="Telefondan gönder" lines={['Telefonla QR kodu okutup fotoğraf / dosya gönderin', toWhom]} />}>
              <button type="button" className="icon-btn" aria-label="Telefondan gönder" onClick={onOpenPhone}>
                <IconPhoneUp size={17} />
              </button>
            </Tip>
            {client && portals.length === 1 && (
              <Tip text={<TipText title={`Portaldan indir: ${portalName(portals[0])}`} lines={['Portal bu mükellefin sekmesinde açılır; indirilenler kendiliğinden aktarılır']} />}>
                <button type="button" className="icon-btn" aria-label="Portaldan indir" onClick={() => nav.openClient(client.id, { section: `portal:${portals[0].id}` })}>
                  <IconCloudDown size={17} />
                </button>
              </Tip>
            )}
            {client && portals.length > 1 && (
              <Tip text={<TipText title="Portaldan indir" lines={[`${portals.length} portal hesabı; indirilenler kendiliğinden aktarılır`]} />}>
                <Dropdown trigger={<IconCloudDown size={17} />} triggerClass="icon-btn" label="Portaldan indir" align="right" panelClass="menu-panel">
                  {(close) =>
                    portals.map((a) => (
                      <MenuItem
                        key={a.id}
                        icon={<IconGlobe size={15} />}
                        onClick={() => {
                          close()
                          nav.openClient(client.id, { section: `portal:${a.id}` })
                        }}
                      >
                        {portalName(a)}
                      </MenuItem>
                    ))
                  }
                </Dropdown>
              </Tip>
            )}
            <Tip
              text={
                <TipText
                  title={client ? 'Gelen kutusu klasörü' : 'Gelen kutusu'}
                  lines={['Gezginde açılır; buraya yapıştırılan dosyalar kendiliğinden aktarılır']}
                />
              }
            >
              <button type="button" className="icon-btn" aria-label="Gelen kutusu" onClick={() => void api.inboxOpen(client ? clientFolder(client) : undefined)}>
                <IconInbox size={17} />
              </button>
            </Tip>
            <Tip text={<TipText title="Excel'e aktar" lines={['Fatura raporu ya da muhasebe şablonları']} />}>
              <Dropdown
                trigger={<IconSheet size={17} />}
                triggerClass="icon-btn icon-btn-excel"
                align="right"
                panelClass="menu-panel"
                label="Excel'e aktar"
              >
                {(close) => (
                  <>
                    <MenuItem
                      icon={<IconExcel size={15} />}
                      hint="Varsayılan"
                      onClick={() => {
                        close()
                        void exportExcel()
                      }}
                    >
                      Fatura raporu
                    </MenuItem>
                    {CONVERTERS.map((c) => {
                      const n = c.kind === 'purchase' ? filteredIn : filteredOut
                      return (
                        <MenuItem
                          key={c.id}
                          icon={<IconExcel size={15} />}
                          hint={`${n.toLocaleString('tr-TR')} ${c.kind === 'purchase' ? 'alış' : 'satış'}`}
                          onClick={() => {
                            close()
                            if (!filtered.length) return toast('Dışa aktarılacak belge yok', 'error')
                            setTemplateExport(c)
                          }}
                        >
                          {c.exportName}
                        </MenuItem>
                      )
                    })}
                    <div className="menu-note">
                      Şablonlar Araçlar › Excel dönüştürücü'dekilerle aynı: gider şablonuna listedeki alışlar, satışlar şablonuna satışlar yazılır.
                    </div>
                  </>
                )}
              </Dropdown>
            </Tip>
          </div>
          <Button variant="primary" icon={<IconPlay size={14} />} onClick={startProcess} disabled={!filtered.length} title="Listedeki belgeleri sırayla işle">
            İşleme modu
          </Button>
        </div>

        {sel.size > 0 ? (
          <div className="bulk-bar" role="toolbar" aria-label="Seçili belgeler">
            <span className="bulk-count">
              <strong>{sel.size.toLocaleString('tr-TR')}</strong> seçili
              <Tip text="Seçimi kaldır">
                <button type="button" className="icon-btn" aria-label="Seçimi kaldır" onClick={() => setSel(new Set())}>
                  <IconX size={14} />
                </button>
              </Tip>
            </span>
            <Dropdown
              trigger={
                <>
                  <IconCheck size={15} />
                  <span>Durum</span>
                  <IconDown size={12} />
                </>
              }
              triggerClass="btn btn-secondary btn-sm"
              panelClass="menu-panel"
              label="Durumu değiştir"
            >
              {(close) => (
                <>
                  <div className="menu-group">Seçili belgelerin durumu</div>
                  {STATUS_ORDER.map((s) => (
                    <MenuItem
                      key={s}
                      onClick={() => {
                        close()
                        bulkStatus(s)
                      }}
                    >
                      <StatusPill status={s} />
                    </MenuItem>
                  ))}
                </>
              )}
            </Dropdown>
            <Dropdown
              trigger={
                <>
                  <IconBriefcase size={15} />
                  <span>Mükellefe ata</span>
                  <IconDown size={12} />
                </>
              }
              triggerClass="btn btn-secondary btn-sm"
              panelClass="client-switch-panel"
              label="Mükellefe ata"
            >
              {(close) => (
                <ClientPickList
                  onPick={(id) => {
                    close()
                    bulkAssign(id === '_none' ? '' : id)
                  }}
                  top={(pick) => (
                    <MenuItem icon={<IconX size={15} />} onClick={() => pick('_none')}>
                      Atamayı kaldır
                    </MenuItem>
                  )}
                />
              )}
            </Dropdown>
            <Dropdown
              trigger={
                <>
                  <IconCalendar size={15} />
                  <span>Döneme taşı</span>
                  <IconDown size={12} />
                </>
              }
              triggerClass="btn btn-secondary btn-sm"
              panelClass="period-panel"
              label="Döneme taşı"
            >
              {(close) => (
                <>
                  <div className="menu-group">Kayıt dönemi: seçili belgeler bu aya işlenir</div>
                  <PeriodGrid
                    value=""
                    onPick={(ym) => {
                      close()
                      bulkMove(ym)
                    }}
                  />
                </>
              )}
            </Dropdown>
            <span className="toolbar-spacer" />
            <Tip text={<TipText title="Dosyaları kopyala…" lines={['Seçili belgelerin dosyalarını bir klasöre kopyalar']} />}>
              <button type="button" className="icon-btn" aria-label="Dosyaları kopyala" onClick={() => void copySelectedFiles()}>
                <IconCopy size={16} />
              </button>
            </Tip>
            <Tip text={<TipText title="Sil" lines={['Seçili belgeleri listeden siler (Delete); dosyalar _Silinenler klasörüne taşınır']} />}>
              <button type="button" className="icon-btn icon-btn-danger" aria-label="Sil" onClick={bulkDelete}>
                <IconTrash size={16} />
              </button>
            </Tip>
          </div>
        ) : (
          <div className="status-tabs" role="tablist" aria-label="Durum">
            {(['all', ...STATUS_ORDER] as const).map((s) => (
              <button
                key={s}
                type="button"
                role="tab"
                aria-selected={filters.status === s}
                className={`status-tab st-${s} ${filters.status === s ? 'active' : ''}`}
                onClick={() => set({ status: s })}
              >
                {s === 'all' ? 'Tümü' : STATUS_LABEL[s]}
                <span className="status-count">{statusCounts[s]}</span>
              </button>
            ))}
          </div>
        )}

        <div className="list-split">
          <div className="table-wrap">
            <table className="grid">
              <thead>
                <tr>
                  <th className="col-check">
                    <input type="checkbox" checked={allSelected} onChange={toggleAll} aria-label="Tümünü seç" />
                  </th>
                  <th className="col-flag" />
                  {th('date', 'Belge Tarihi')}
                  <th className="col-dir" title="Yön: ↙ alış, ↗ satış" />
                  {th('no', 'Belge No')}
                  {th('counterparty', 'Karşı Taraf')}
                  {isAll && <th className="col-client">Mükellef</th>}
                  <th>Durum</th>
                  {th('category', 'Kategori', 'col-cat')}
                  {th('base', 'Matrah', 'num col-base')}
                  {th('vat', 'KDV', 'num col-vat')}
                  {th('taxInclusive', 'Toplam', 'num col-total')}
                  {th('payable', 'Ödenecek', 'num')}
                  <th className="col-act" aria-label="İşlem" />
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => {
                  const warn = r.inv.issues.find((i) => i.level === 'warn')
                  const t = isNotary(r.inv)
                    ? 'Noter makbuzu'
                    : isSmm(r.inv)
                      ? 'e-SMM'
                      : isVehicle(r.inv)
                        ? 'Araç satış sözleşmesi'
                        : r.inv.type && r.inv.type !== 'SATIS' && r.inv.type !== 'FIS' ? typeLabel(r.inv.type) : ''
                  const rowClient = r.clientId ? clientById.get(r.clientId) : undefined
                  return (
                    <tr
                      key={r.key}
                      className={[r.key === selectedKey && 'selected', sel.has(r.key) && 'checked', r.status === 'excluded' && 'is-excluded', r.status === 'done' && 'is-done']
                        .filter(Boolean)
                        .join(' ')}
                      onClick={() => setSelectedKey(r.key === selectedKey ? null : r.key)}
                      draggable
                      onDragStart={(e) => {
                        // Dosyanın kendisi sürüklenir (Gezgin'e bırakınca kopyalanır); seçiliyse seçilenlerin hepsi
                        e.preventDefault()
                        const files = filesOf(sel.has(r.key) ? selectedRows : [r])
                        if (!files.length) return
                        dragOut.start()
                        api.startDrag(files)
                      }}
                    >
                      <td className="col-check" onClick={(e) => e.stopPropagation()}>
                        <input type="checkbox" checked={sel.has(r.key)} onChange={() => toggleOne(r.key)} aria-label="Seç" />
                      </td>
                      <td className="col-flag">
                        {r.locked ? (
                          <IconLock size={13} className="muted" aria-label="Dönem kapalı" />
                        ) : (
                          warn && <IconWarn size={14} className="warn-icon" aria-label={warn.msg} />
                        )}
                        {r.late && <IconWarn size={14} className="warn-icon" aria-label="Kapalı döneme sonradan geldi" />}
                      </td>
                      <td className="nowrap">
                        {trDate(r.inv.date)}
                        {r.period !== r.inv.date.slice(0, 7) && <div className="muted small">→ {monthLabel(r.period)}</div>}
                      </td>
                      <td className="col-dir">
                        <span className={`dir dir-${r.direction}`} title={DIR_SHORT[r.direction]}>
                          {r.direction === 'in' ? <IconArrowIn size={15} /> : r.direction === 'out' ? <IconArrowOut size={15} /> : '?'}
                        </span>
                      </td>
                      <td>
                        <div className="mono">{r.inv.no}</div>
                        <div
                          className={`src-tag src-${r.inv.source.kind} ${needsReview(r) ? 'src-review' : ''}`}
                          title={isReceipt(r.inv) || isVehicle(r.inv) ? (isReviewed(r.inv) ? 'Onaylandı' : 'Kontrol bekliyor') : undefined}
                        >
                          {SOURCE_SHORT[r.inv.source.kind]}
                          {(isReceipt(r.inv) || isVehicle(r.inv)) && (isReviewed(r.inv) ? ' ✓' : ' ?')}
                          {t && <span className="type-tag"> · {t}</span>}
                          {batch && !batchNew.has(r.inv.key) && <span className="type-tag"> · zaten kayıtlıydı</span>}
                        </div>
                      </td>
                      <td className="cp">
                        <div className="ellipsis" title={r.counterparty.name}>
                          {displayName(r.counterparty.name) || <span className="muted">—</span>}
                        </div>
                        <div className="mono muted small">{r.counterparty.id}</div>
                      </td>
                      {isAll && (
                        <td className="cp col-client">
                          {rowClient ? (
                            <div className="row-client" title={rowClient.name}>
                              <ClientAvatar client={rowClient} size={18} />
                              <span className="ellipsis small">{rowClient.name}</span>
                            </div>
                          ) : (
                            <span className="muted small">atanmamış</span>
                          )}
                        </td>
                      )}
                      <td title={r.question}>
                        <StatusPill status={r.status} />
                      </td>
                      <td className="col-cat">
                        <CategoryPill name={r.categoryName} color={r.categoryId ? catColor.get(r.categoryId) : undefined} muted={r.categoryId === null} />
                      </td>
                      <td className="num col-base">{money(r.base)}</td>
                      <td className="num col-vat">{money(r.vat)}</td>
                      <td className="num col-total">{money(r.inv.taxInclusive)}</td>
                      <td className="num strong">{money(r.inv.payable)}</td>
                      <td className="col-act" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="icon-btn icon-btn-danger row-del"
                          onClick={() => deleteRow(r)}
                          disabled={r.locked}
                          aria-label="Belgeyi sil"
                          title={r.locked ? 'Kapatılmış dönemdeki belge silinemez' : 'Belgeyi listeden sil (Delete)'}
                        >
                          <IconTrash size={15} />
                        </button>
                      </td>
                    </tr>
                  )
                })}
                {!filtered.length && (
                  <tr>
                    <td colSpan={isAll ? 14 : 13} className="empty-row">
                      {chips.length || filters.search || filters.status !== 'all'
                        ? 'Filtreye uyan belge yok.'
                        : `${contextLabel} için belge yok. Başka bir dönem seçin ya da “Yükle” ile belge ekleyin.`}
                    </td>
                  </tr>
                )}
              </tbody>
              <tfoot>
                {(
                  [
                    ['in', 'Alış', totalsIn],
                    ['out', 'Satış', totalsOut],
                  ] as const
                ).map(
                  ([dir, label, t]) =>
                    t.count > 0 && (
                      <tr key={dir}>
                        <td className="col-check" />
                        <td className="col-flag" />
                        <td className="tot-label">
                          {/* Etiket sütun genişliğine katılmaz (Tarih sütunu genişlemesin), yandaki boş hücrelere taşar */}
                          <span className="tot-text">
                            <strong>{label}</strong> · {t.count} belge
                            {t.withholding > 0 && <> · tevkifat {money(t.withholding)}</>}
                          </span>
                        </td>
                        <td className="col-dir" />
                        <td />
                        <td />
                        {isAll && <td className="col-client" />}
                        <td />
                        <td className="col-cat" />
                        <td className="num col-base">{money(t.base)}</td>
                        <td className="num col-vat">{money(t.vat)}</td>
                        <td className="num col-total">{money(t.taxInclusive)}</td>
                        <td className="num strong">{money(t.payable)}</td>
                        <td className="col-act" />
                      </tr>
                    ),
                )}
              </tfoot>
            </table>
            {filtered.length > MAX_ROWS && (
              <div className="muted small pad">İlk {MAX_ROWS} satır gösteriliyor; daraltmak için filtre kullanın (Excel'e hepsi aktarılır).</div>
            )}
          </div>
        </div>
      </div>
      {/* Belge paneli: sayfanın sağında tam yükseklikte; sol kenarı sürüklenerek genişletilir */}
      {selected ? (
        <InvoiceDetail
          key={selected.inv.key}
          row={selected}
          onClose={() => setSelectedKey(null)}
          onResizeStart={drawer.onResizeStart}
          onResetWidth={drawer.onResetWidth}
        />
      ) : null}
      {templateExport && (
        <TemplateExportDialog
          converter={templateExport}
          rows={filtered}
          clientName={client?.name}
          period={isMonth ? filters.period : undefined}
          onClose={() => setTemplateExport(null)}
        />
      )}
    </div>
  )
}
