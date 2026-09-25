import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { clientIndex } from '../../../core/categorize'
import { newId } from '../../../core/db'
import { isNotary, isReviewed, isSmm, isVehicle } from '../../../core/docTypes'
import { summarizeBatch } from '../../../core/importBatch'
import { buildExportPayload } from '../../../core/exportPayload'
import { findRow, suggestClients, totalsOf, type Row } from '../../../core/report'
import { isReceipt } from '../../../core/receipt/toInvoice'
import type { DocStatus } from '../../../core/types'
import { nextOpenPeriod, STATUS_LABEL, STATUS_ORDER } from '../../../core/work'
import { api } from '../api'
import { InvoiceDetail } from '../components/InvoiceDetail'
import { PortalButtons } from '../components/PortalAccounts'
import { Badge, Button, CategoryPill, PageHeader, Segmented, StatusPill } from '../components/ui'
import { DEFAULT_FILTERS, matchesClient, needsReview, rowMatches, type InvoiceFilters } from '../filters'
import { DIR_SHORT, money, monthLabel, periodLabel, SOURCE_SHORT, trDate, typeLabel } from '../format'
import {
  IconBriefcase,
  IconChart,
  IconExcel,
  IconFilePlus,
  IconFolder,
  IconLock,
  IconPhone,
  IconPlay,
  IconQuestion,
  IconSearch,
  IconUpload,
  IconWarn,
  IconX,
} from '../icons'
import { useImporter } from '../importer'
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
const DRAWER_DEFAULT = 560
const DRAWER_MIN = 380
/** Çekmece genişlerken listeye en az bu kadar yer bırakılır. */
const LIST_MIN = 360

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

/** Mükellefe gönderilecek soru listesi (WhatsApp / e-posta için düz metin). */
function questionsText(rows: Row[], heading: string): string {
  const lines = rows.map((r, i) => {
    const who = r.counterparty.name || r.counterparty.id || '-'
    return `${i + 1}. ${trDate(r.inv.date)} · ${who} · ${r.inv.no} · ${money(r.inv.payable)} TL${r.question ? `\n   ${r.question}` : ''}`
  })
  return `${heading}\n\n${lines.join('\n')}`
}

export function InvoicesPage({
  filters,
  setFilters,
  selectedKey,
  setSelectedKey,
  onOpenPhone,
  onProcess,
  onManageClients,
  onOpenReport,
}: {
  filters: InvoiceFilters
  setFilters: (f: InvoiceFilters) => void
  selectedKey: string | null
  setSelectedKey: (k: string | null) => void
  onOpenPhone: () => void
  onProcess: (queue: string[], start: number, title: string) => void
  onManageClients: () => void
  onOpenReport: (client: string, period: string) => void
}) {
  const { db, rows, update, toast } = useStore()
  const { run, batches } = useImporter()
  // "Son yükleme" görünümü: yalnız o içe aktarmanın getirdiği belgeler
  const batch = filters.batch ? batches.find((b) => b.id === filters.batch) : undefined
  const batchKeys = useMemo(() => (batch ? new Set(batch.keys) : undefined), [batch])
  const batchNew = useMemo(() => new Set(batch?.newKeys ?? []), [batch])
  const inBatch = (r: Row) => !batchKeys || batchKeys.has(r.inv.key)
  const drawer = useDrawerWidth()
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'date', desc: true })
  const [sel, setSel] = useState<Set<string>>(() => new Set())
  const [movePeriod, setMovePeriod] = useState('')
  const set = (patch: Partial<InvoiceFilters>) => setFilters({ ...filters, ...patch })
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

  const periods = useMemo(() => {
    const ps = new Set<string>()
    for (const r of rows) if (matchesClient(r, filters.client)) ps.add(r.period)
    const months = [...ps].filter(Boolean).sort().reverse()
    const years = [...new Set(months.map((m) => m.slice(0, 4)))]
    return { months, years, undated: ps.has('') }
  }, [rows, filters.client])

  const statusCounts = useMemo(() => {
    const c: Record<'all' | DocStatus, number> = { all: 0, new: 0, checked: 0, ask: 0, done: 0, excluded: 0 }
    for (const r of rows) {
      if (!inBatch(r) || !rowMatches(r, filters, true)) continue
      c[r.status]++
      if (r.status !== 'excluded') c.all++
    }
    return c
    // inBatch batchKeys'e bağlı
  }, [rows, filters, batchKeys])

  const filtered = useMemo(() => {
    const list = rows.filter((r) => inBatch(r) && rowMatches(r, filters))
    const dir = sort.desc ? -1 : 1
    return list.sort((a, b) => {
      const va = sortValue(a, sort.key)
      const vb = sortValue(b, sort.key)
      return (typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb), 'tr')) * dir
    })
  }, [rows, filters, sort, batchKeys])

  const totalsIn = useMemo(() => totalsOf(filtered.filter((r) => r.direction === 'in')), [filtered])
  const totalsOut = useMemo(() => totalsOf(filtered.filter((r) => r.direction === 'out')), [filtered])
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
  const periodStat = {
    total: periodRows.length,
    done: periodRows.filter((r) => r.status === 'done').length,
    ask: periodRows.filter((r) => r.status === 'ask').length,
  }

  const addClient = (id: string, name?: string) => {
    update((d) => ({ ...d, settings: { ...d.settings, clients: [...d.settings.clients, { id: newId('m'), name: name || id, taxIds: [id] }] } }))
    toast(`${name || id} mükellef olarak eklendi`, 'success')
  }

  const title = batch ? 'Son yükleme' : client ? client.name : filters.client === 'none' ? 'Atanmamış belgeler' : 'Belgeler'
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
      if (path) toast(`Excel kaydedildi: ${path.split(/[\\/]/).pop()}`, 'success', { label: 'Aç', run: () => api.openPath(path) })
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

  const copyQuestions = (list: Row[]) => {
    const heading = `${contextLabel} için sorularımız:`
    void api.copyText(questionsText(list, heading)).then(() => toast(`${list.length} soru panoya kopyalandı (WhatsApp / e-postaya yapıştırın)`, 'success'))
  }

  const togglePeriodClosed = () => {
    if (!client || !isMonth) return
    if (periodClosedAt) {
      if (!confirm(`${client.name} · ${monthLabel(filters.period)} dönemi yeniden açılsın mı?`)) return
      update((d) => setPeriodClosed(d, client.id, filters.period, false))
      toast('Dönem yeniden açıldı', 'info')
      return
    }
    const waiting = periodStat.total - periodStat.done
    const msg = waiting
      ? `${waiting} belge henüz "İşlendi" değil. ${monthLabel(filters.period)} dönemi yine de kapatılsın mı?`
      : `${client.name} · ${monthLabel(filters.period)} dönemi kapatılsın mı? (beyan edildi; belgeler kilitlenir)`
    if (!confirm(msg)) return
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
  const bulkMove = () => {
    if (!/^\d{4}-\d{2}$/.test(movePeriod)) return
    update((d) => patchRows(d, selectedRows, { period: movePeriod }))
    toast(`${selectedRows.filter((r) => !r.locked).length} belge ${monthLabel(movePeriod)} dönemine taşındı`, 'success')
    setSel(new Set())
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

  return (
    <div
      ref={drawer.pageRef}
      className={`page page-with-drawer ${selected ? 'drawer-open' : ''}`}
      style={selected ? { gridTemplateColumns: `minmax(${LIST_MIN}px, 1fr) min(${drawer.width}px, calc(100% - ${LIST_MIN}px))` } : undefined}
    >
      <div className="page-main">
        <PageHeader
          title={title}
          subtitle={
            <>
              {filters.period !== 'all' ? `${periodLabel(filters.period)} · ` : ''}
              {statusCounts.all} belge
              {(filters.client !== 'all' || filters.period !== 'all') && (
                <button type="button" className="link-btn clear-context" onClick={() => set({ client: 'all', period: 'all' })} title="Tüm mükellefler, tüm dönemler">
                  <IconX size={12} /> tümünü göster
                </button>
              )}
            </>
          }
          actions={
            <>
              <Button icon={<IconPhone />} onClick={onOpenPhone}>
                Telefondan
              </Button>
              <Button icon={<IconFolder />} onClick={pickFolder}>
                Klasör ekle
              </Button>
              <Button icon={<IconFilePlus />} onClick={pickFiles}>
                Dosya ekle
              </Button>
              <Button icon={<IconExcel />} onClick={exportExcel} className="btn-excel">
                Excel'e aktar
              </Button>
              <Button variant="primary" icon={<IconPlay size={14} />} onClick={startProcess} disabled={!filtered.length} title="Listedeki belgeleri sırayla işle">
                İşleme modu
              </Button>
            </>
          }
        />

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
        {db.settings.clients.length > 0 && unassigned > 0 && (isAll || filters.client === 'none') && (
          <div className="banner banner-subtle">
            <IconWarn />
            <div className="banner-text">
              <strong>{unassigned} belge</strong> hiçbir mükellefe bağlı değil (VKN/TCKN eşleşmedi ya da fişte alıcı yazmıyor).
              {suggestions[0] && (
                <>
                  {' '}
                  Bunlarda sık geçen: <strong>{suggestions[0].name ?? suggestions[0].id}</strong> <span className="mono">({suggestions[0].id})</span>.
                </>
              )}
            </div>
            <div className="banner-actions">
              {filters.client !== 'none' && (
                <Button size="sm" onClick={() => set({ client: 'none', period: 'all' })}>
                  Göster
                </Button>
              )}
              {suggestions[0] && (
                <Button size="sm" onClick={() => addClient(suggestions[0].id, suggestions[0].name)}>
                  Mükellef olarak ekle
                </Button>
              )}
            </div>
          </div>
        )}
        {lateRows.length > 0 && (
          <div className="banner banner-subtle">
            <IconLock />
            <div className="banner-text">
              <strong>{lateRows.length} belge</strong> kapatılmış (beyan edilmiş) bir döneme ait ama dönem kapatıldıktan sonra geldi.
            </div>
            <div className="banner-actions">
              <Button size="sm" onClick={moveLate}>
                Sonraki açık döneme taşı
              </Button>
            </div>
          </div>
        )}

        {batch &&
          (() => {
            const sum = summarizeBatch(batch, rows)
            const bc = batch.clientId ? clientById.get(batch.clientId) : undefined
            const when = new Date(batch.startedAt).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })
            const source = batch.origin === 'phone' ? 'Telefondan · ' : batch.origin === 'portal' ? 'Portaldan · ' : ''
            return (
              <div className="batch-banner">
                <IconUpload size={18} />
                <div className="batch-info">
                  <div>
                    <strong>Son yükleme</strong> · {when} · {source}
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
                <Button size="sm" onClick={() => setFilters({ ...DEFAULT_FILTERS, client: batch.clientId ?? 'all' })}>
                  {bc ? 'Mükellefin tüm belgeleri' : 'Tüm belgeler'}
                </Button>
                <button type="button" className="icon-btn" onClick={() => set({ batch: null })} aria-label="Son yükleme görünümünü kapat">
                  <IconX size={15} />
                </button>
              </div>
            )
          })()}

        {client && isMonth && (
          <div className={`period-bar ${periodClosedAt ? 'is-closed' : ''}`}>
            <div className="period-info">
              {periodClosedAt && <IconLock size={15} />}
              <strong>{monthLabel(filters.period)}</strong>
              <span>
                {periodStat.total} belge · {periodStat.done} işlendi
                {periodStat.ask > 0 && ` · ${periodStat.ask} sorulacak`}
                {periodStat.total - periodStat.done - periodStat.ask > 0 && ` · ${periodStat.total - periodStat.done - periodStat.ask} bekliyor`}
              </span>
              {periodClosedAt && <span className="muted">· {trDate(periodClosedAt.slice(0, 10))} tarihinde kapatıldı</span>}
            </div>
            <div className="period-actions">
              <PortalButtons client={client} />
              <Button size="sm" icon={<IconChart size={14} />} onClick={() => onOpenReport(client.id, filters.period)}>
                Dönem raporu
              </Button>
              {periodStat.ask > 0 && (
                <Button size="sm" icon={<IconQuestion size={14} />} onClick={() => copyQuestions(periodRows.filter((r) => r.status === 'ask'))}>
                  Soruları kopyala
                </Button>
              )}
              <Button size="sm" variant={periodClosedAt ? 'ghost' : 'secondary'} icon={periodClosedAt ? undefined : <IconLock size={14} />} onClick={togglePeriodClosed}>
                {periodClosedAt ? 'Dönemi yeniden aç' : 'Dönemi kapat (beyan edildi)'}
              </Button>
            </div>
          </div>
        )}

        <div className="filters">
          <Segmented
            value={filters.direction}
            onChange={(direction) => set({ direction })}
            options={[
              { value: 'all', label: 'Tümü' },
              { value: 'in', label: 'Alış' },
              { value: 'out', label: 'Satış' },
            ]}
          />
          <select value={filters.docType} onChange={(e) => set({ docType: e.target.value as InvoiceFilters['docType'] })} aria-label="Belge türü">
            <option value="all">Tüm belge türleri</option>
            <option value="fatura">Yalnız faturalar</option>
            <option value="fis">Yalnız fişler</option>
            <option value="noter">Yalnız noter makbuzları</option>
            <option value="smm">Yalnız e-SMM (serbest meslek makbuzu)</option>
            <option value="arac">Yalnız araç satış sözleşmeleri</option>
          </select>
          <select value={filters.period} onChange={(e) => set({ period: e.target.value })} aria-label="Dönem">
            <option value="all">Tüm dönemler</option>
            {periods.undated && <option value="none">Tarihsiz</option>}
            {periods.years.map((y) => (
              <optgroup key={y} label={y}>
                <option value={y}>{y} (tüm yıl)</option>
                {periods.months
                  .filter((m) => m.startsWith(y))
                  .map((m) => (
                    <option key={m} value={m}>
                      {monthLabel(m)}
                    </option>
                  ))}
              </optgroup>
            ))}
            {filters.period !== 'all' && filters.period !== 'none' && !periods.months.includes(filters.period) && !periods.years.includes(filters.period) && (
              <option value={filters.period}>{periodLabel(filters.period)}</option>
            )}
          </select>
          <select value={filters.category} onChange={(e) => set({ category: e.target.value })} aria-label="Kategori">
            <option value="all">Tüm kategoriler</option>
            <option value="none">Kategorisiz</option>
            {db.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <div className="search">
            <IconSearch size={15} />
            <input value={filters.search} placeholder="Ara: belge no, unvan, VKN, kalem, soru…" onChange={(e) => set({ search: e.target.value })} />
          </div>
          <label className="check">
            <input type="checkbox" checked={filters.onlyIssues} onChange={(e) => set({ onlyIssues: e.target.checked })} />
            Yalnız uyarılı
          </label>
          {JSON.stringify({ ...filters, client: 'all', period: 'all' }) !== JSON.stringify(DEFAULT_FILTERS) && (
            <button type="button" className="link-btn" onClick={() => setFilters({ ...DEFAULT_FILTERS, client: filters.client, period: filters.period })}>
              Filtreleri temizle
            </button>
          )}
        </div>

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
          {filters.status === 'ask' && filtered.length > 0 && (
            <Button size="sm" variant="ghost" icon={<IconQuestion size={14} />} onClick={() => copyQuestions(filtered)}>
              Soruları kopyala
            </Button>
          )}
        </div>

        {sel.size > 0 ? (
          <div className="bulk-bar">
            <strong>{sel.size} seçili</strong>
            <div className="bulk-group">
              {STATUS_ORDER.map((s) => (
                <Button key={s} size="sm" onClick={() => bulkStatus(s)}>
                  {STATUS_LABEL[s]}
                </Button>
              ))}
            </div>
            <div className="bulk-group">
              <select value="" onChange={(e) => e.target.value !== '' && bulkAssign(e.target.value === '__none' ? '' : e.target.value)} aria-label="Mükellefe ata">
                <option value="">Mükellefe ata…</option>
                {db.settings.clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
                <option value="__none">— Atamayı kaldır —</option>
              </select>
            </div>
            <div className="bulk-group">
              <input type="month" value={movePeriod} onChange={(e) => setMovePeriod(e.target.value)} aria-label="Taşınacak dönem" />
              <Button size="sm" disabled={!movePeriod} onClick={bulkMove}>
                Döneme taşı
              </Button>
            </div>
            <button type="button" className="link-btn" onClick={() => setSel(new Set())}>
              Seçimi kaldır
            </button>
          </div>
        ) : (
          <div className="cards">
            {(
              [
                ['in', 'Alışlar (gelen)', totalsIn],
                ['out', 'Satışlar (giden)', totalsOut],
              ] as const
            ).map(([dir, label, t]) => (
              <div key={dir} className={`card card-${dir}`}>
                <div className="card-title">
                  {label} <span className="muted">· {t.count} belge</span>
                </div>
                <div className="card-metrics">
                  <div>
                    <span>KDV matrahı</span>
                    <strong>{money(t.base)}</strong>
                  </div>
                  <div>
                    <span>KDV</span>
                    <strong>{money(t.vat)}</strong>
                  </div>
                  <div>
                    <span>Vergiler dahil</span>
                    <strong>{money(t.taxInclusive)}</strong>
                  </div>
                  <div>
                    <span>Tevkifat</span>
                    <strong>{money(t.withholding)}</strong>
                  </div>
                </div>
              </div>
            ))}
            <div className="card card-side">
              <button type="button" className="chip-btn" onClick={() => set({ category: 'none' })} disabled={!uncategorized}>
                <strong>{uncategorized}</strong> kategorisiz
              </button>
              <button type="button" className="chip-btn chip-warn" onClick={() => set({ onlyIssues: true })} disabled={!withIssues}>
                <strong>{withIssues}</strong> uyarılı
              </button>
              {unreviewed > 0 && (
                <button
                  type="button"
                  className="chip-btn chip-review"
                  onClick={() => set({ onlyUnreviewed: true, docType: !unreviewedContracts ? 'fis' : unreviewedContracts === unreviewed ? 'arac' : 'all' })}
                >
                  <strong>{unreviewed}</strong> {!unreviewedContracts ? 'fiş' : unreviewedContracts === unreviewed ? 'sözleşme' : 'fiş / sözleşme'} kontrol bekliyor
                </button>
              )}
            </div>
          </div>
        )}

        <div className="table-wrap">
          <table className="grid">
            <thead>
              <tr>
                <th className="col-check">
                  <input type="checkbox" checked={allSelected} onChange={toggleAll} aria-label="Tümünü seç" />
                </th>
                <th className="col-flag" />
                {th('date', 'Tarih')}
                <th>Yön</th>
                {th('no', 'Belge No')}
                {th('counterparty', 'Karşı Taraf')}
                {isAll && <th>Mükellef</th>}
                <th>Durum</th>
                {th('category', 'Kategori')}
                {th('base', 'Matrah', 'num')}
                {th('vat', 'KDV', 'num')}
                {th('taxInclusive', 'Toplam', 'num')}
                {th('payable', 'Ödenecek', 'num')}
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
                return (
                  <tr
                    key={r.key}
                    className={[r.key === selectedKey && 'selected', sel.has(r.key) && 'checked', r.status === 'excluded' && 'is-excluded', r.status === 'done' && 'is-done']
                      .filter(Boolean)
                      .join(' ')}
                    onClick={() => setSelectedKey(r.key === selectedKey ? null : r.key)}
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
                    <td>
                      <Badge tone={r.direction === 'in' ? 'in' : r.direction === 'out' ? 'out' : 'neutral'}>{DIR_SHORT[r.direction]}</Badge>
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
                        {r.counterparty.name || <span className="muted">—</span>}
                      </div>
                      <div className="mono muted small">{r.counterparty.id}</div>
                    </td>
                    {isAll && (
                      <td className="cp">
                        <div className="ellipsis small">{r.clientId ? clientById.get(r.clientId)?.name : <span className="muted">atanmamış</span>}</div>
                      </td>
                    )}
                    <td title={r.question}>
                      <StatusPill status={r.status} />
                    </td>
                    <td>
                      <CategoryPill name={r.categoryName} color={r.categoryId ? catColor.get(r.categoryId) : undefined} muted={r.categoryId === null} />
                    </td>
                    <td className="num">{money(r.base)}</td>
                    <td className="num">{money(r.vat)}</td>
                    <td className="num">{money(r.inv.taxInclusive)}</td>
                    <td className="num strong">{money(r.inv.payable)}</td>
                  </tr>
                )
              })}
              {!filtered.length && (
                <tr>
                  <td colSpan={isAll ? 13 : 12} className="empty-row">
                    Filtreye uyan belge yok.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          {filtered.length > MAX_ROWS && (
            <div className="muted small pad">İlk {MAX_ROWS} satır gösteriliyor; daraltmak için filtre kullanın (Excel'e hepsi aktarılır).</div>
          )}
        </div>
      </div>
      {selected && (
        <InvoiceDetail
          key={selected.inv.key}
          row={selected}
          onClose={() => setSelectedKey(null)}
          onResizeStart={drawer.onResizeStart}
          onResetWidth={drawer.onResetWidth}
        />
      )}
    </div>
  )
}

