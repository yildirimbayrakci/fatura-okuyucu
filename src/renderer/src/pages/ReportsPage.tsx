// Raporlar: seçilen mükellef ve ay için dönem durumu, KDV özeti, Ba/Bs listesi ve satış faturası numara boşlukları.

import { useMemo, useState } from 'react'
import { isMonthPeriod, previousMonth } from '../../../core/dashboard'
import { formatRate } from '../../../core/money'
import { displayName } from '../../../core/nameCase'
import {
  babsLimitOf,
  babsReport,
  invoiceNumberGaps,
  periodChecklist,
  periodRows,
  vatReport,
  type BaBsRow,
  type ReportPayload,
  type VatSide,
} from '../../../core/reports'
import { api } from '../api'
import { celebrate } from '../blerp'
import { ContextBar } from '../components/ContextBar'
import { Button, CopyBtn, Dropdown, PageHeader } from '../components/ui'
import type { InvoiceFilters } from '../filters'
import { money, monthLabel, periodLabel, plainAmount } from '../format'
import { IconBriefcase, IconCalendar, IconExcel, IconInvoices, IconWarn } from '../icons'
import { useStore } from '../store'

function VatTable({ title, side, note }: { title: string; side: VatSide; note?: string }) {
  return (
    <div className="report-card">
      <h3>{title}</h3>
      {side.docs ? (
        <table className="mini-table">
          <thead>
            <tr>
              <th>Oran</th>
              <th className="num">Adet</th>
              <th className="num">Matrah</th>
              <th className="num">KDV</th>
              <th className="num">Tevkifat</th>
            </tr>
          </thead>
          <tbody>
            {side.rates.map((r) => (
              <tr key={r.rate}>
                <td>%{formatRate(r.rate)}</td>
                <td className="num">{r.count}</td>
                <td className="num">
                  {money(r.base)} <CopyBtn text={plainAmount(r.base)} label="Matrah" />
                </td>
                <td className="num">
                  {money(r.vat)} <CopyBtn text={plainAmount(r.vat)} label="KDV" />
                </td>
                <td className="num">{r.withholding ? money(r.withholding) : <span className="muted">—</span>}</td>
              </tr>
            ))}
            <tr className="total-row">
              <td>Toplam</td>
              <td className="num">{side.docs}</td>
              <td className="num">{money(side.total.base)}</td>
              <td className="num">{money(side.total.vat)}</td>
              <td className="num">{side.total.withholding ? money(side.total.withholding) : <span className="muted">—</span>}</td>
            </tr>
          </tbody>
        </table>
      ) : (
        <p className="muted">Bu dönemde belge yok.</p>
      )}
      {(side.receipts > 0 || side.returns > 0 || note) && (
        <p className="muted small report-note">
          {[side.receipts && `${side.receipts} yazar kasa fişi dahil`, side.returns && `${side.returns} iade faturası dahil`, note].filter(Boolean).join(' · ')}
        </p>
      )}
    </div>
  )
}

function BabsTable({
  title,
  rows,
  below,
  showBelow,
  limit,
  onShow,
}: {
  title: string
  rows: BaBsRow[]
  below: BaBsRow[]
  showBelow: boolean
  limit: number
  onShow: (id: string) => void
}) {
  const list = showBelow ? [...rows, ...below] : rows
  return (
    <div className="report-card">
      <h3>
        {title} <span className="muted small">· {rows.length} karşı taraf</span>
      </h3>
      <table className="mini-table babs-table">
        <thead>
          <tr>
            <th>VKN / TCKN</th>
            <th>Unvan</th>
            <th className="num">Belge</th>
            <th className="num">KDV hariç</th>
          </tr>
        </thead>
        <tbody>
          {list.map((r) => (
            <tr key={r.id} className={r.base < limit ? 'below' : ''} onClick={() => onShow(r.id)} title="Belgeleri göster">
              <td className="mono nowrap">
                {r.id} <CopyBtn text={r.id} label="VKN/TCKN" />
              </td>
              <td className="ellipsis-cell" title={r.name}>
                {displayName(r.name) || <span className="muted">—</span>}
              </td>
              <td className="num">{r.count}</td>
              <td className="num nowrap">
                {money(r.base)} <CopyBtn text={plainAmount(r.base)} label="Tutar" />
              </td>
            </tr>
          ))}
          {!list.length && (
            <tr>
              <td colSpan={4} className="muted">
                {money(limit)} TL sınırını aşan karşı taraf yok.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}

/**
 * Raporlar: mükellef ve ay üstteki bağlam çubuğundan (Belgeler ve Pano ile aynı seçim). Rapor aylıktır; mükellef ya da ay seçili
 * değilse seçim istenir.
 */
export function ReportsPage({
  filters,
  setFilters,
  onShowList,
}: {
  filters: InvoiceFilters
  setFilters: (f: InvoiceFilters) => void
  onShowList: (f: Partial<InvoiceFilters>) => void
}) {
  const { db, rows, update, toast } = useStore()
  const clients = db.settings.clients
  const clientId = clients.some((c) => c.id === filters.client) ? filters.client : ''
  const clientRows = useMemo(() => rows.filter((r) => r.clientId === clientId), [rows, clientId])
  const months = useMemo(() => [...new Set(clientRows.map((r) => r.period).filter(Boolean))].sort().reverse(), [clientRows])
  const period = isMonthPeriod(filters.period) ? filters.period : ''
  const setContext = (patch: Partial<InvoiceFilters>) => setFilters({ ...filters, ...patch })
  const [includeReceipts, setIncludeReceipts] = useState(false)
  const [showBelow, setShowBelow] = useState(false)
  const client = clients.find((c) => c.id === clientId)

  const pr = useMemo(() => (clientId && period ? periodRows(rows, clientId, period) : []), [rows, clientId, period])
  const checklist = useMemo(() => periodChecklist(pr), [pr])
  const vat = useMemo(() => vatReport(pr), [pr])
  const babs = useMemo(() => babsReport(pr, db, { includeReceipts }), [pr, db, includeReceipts])
  const year = period.slice(0, 4)
  const gaps = useMemo(() => invoiceNumberGaps(clientRows).filter((g) => g.series.endsWith(year)), [clientRows, year])
  const limit = babsLimitOf(db)

  if (!clients.length) {
    return (
      <div className="page">
        <PageHeader title="Raporlar" />
        <div className="empty-drop">
          <IconBriefcase size={40} />
          <h2>Önce mükellef ekleyin</h2>
          <p>Raporlar mükellef ve dönem bazında hazırlanır.</p>
        </div>
      </div>
    )
  }

  if (!clientId || !period) {
    return (
      <div className="page">
        <ContextBar filters={filters} onChange={setContext} allowAllClients={false} pickClient />
        <div className="empty-drop">
          <IconCalendar size={40} />
          <h2>{!clientId ? 'Rapor için bir mükellef seçin' : 'Rapor aylıktır: bir ay seçin'}</h2>
          <p>
            {!clientId
              ? 'Başlıktaki mükellef seçiciden seçin ya da mükellefin sekmesinde "Dönem raporu"nu açın.'
              : `Şu an ${periodLabel(filters.period)} seçili. Dönem raporu (KDV özeti, Ba/Bs, numara boşlukları) tek bir ay için hazırlanır.`}
          </p>
          {clientId && (
            <div className="btn-row center">
              {months.slice(0, 3).map((m) => (
                <Button key={m} onClick={() => setContext({ period: m })}>
                  {monthLabel(m)}
                </Button>
              ))}
              {!months.length && <Button onClick={() => setContext({ period: previousMonth() })}>{monthLabel(previousMonth())}</Button>}
            </div>
          )}
        </div>
      </div>
    )
  }

  const show = (f: Partial<InvoiceFilters>) => onShowList({ client: clientId, period, ...f })

  const exportReport = async () => {
    if (!client) return
    const payload: ReportPayload = {
      title: 'Dönem Raporu',
      clientName: client.name,
      clientIds: client.taxIds,
      period,
      periodLabel: monthLabel(period),
      generatedAt: new Date().toISOString(),
      checklist,
      vat,
      babs,
      gaps,
    }
    const who = client.name.replace(/[<>:"/\\|?*]+/g, ' ').trim().slice(0, 40)
    try {
      const path = await api.exportReport(payload, `${who}-${period}-rapor.xlsx`)
      if (path) {
        toast(`Rapor kaydedildi: ${path.split(/[\\/]/).pop()}`, 'success', { label: 'Aç', run: () => api.openPath(path) })
        celebrate()
      }
    } catch (err) {
      toast(`Rapor yazılamadı: ${(err as Error).message} (dosya Excel'de açık olabilir)`, 'error')
    }
  }

  // Dikkat satırı (Belgeler sayfasındaki gibi): tıklayınca ilgili belgeler açılır; en çok üçü görünür
  type AttentionItem = { key: string; n: number; text: string; go?: Partial<InvoiceFilters> }
  const attention = ([
    { key: 'open', n: checklist.waiting + checklist.ask, text: 'belge henüz işlenmedi (rapor onları da içerir)', go: { status: 'new' } },
    { key: 'foreign', n: checklist.foreign, text: 'belge TL dışı: KDV ve Ba/Bs toplamlarına katılmadı' },
    { key: 'issues', n: checklist.warnings, text: 'uyarılı belge', go: { onlyIssues: true } },
    { key: 'receipts', n: checklist.unreviewedReceipts, text: 'fiş kontrol bekliyor', go: { onlyUnreviewed: true, docType: 'fis' } },
    { key: 'contracts', n: checklist.unreviewedContracts, text: 'araç sözleşmesi kontrol bekliyor', go: { onlyUnreviewed: true, docType: 'arac' } },
    { key: 'uncat', n: checklist.uncategorized, text: 'kategorisiz', go: { category: 'none' } },
  ] satisfies AttentionItem[] as AttentionItem[]).filter((a) => a.n > 0)
  const attentionItem = (a: AttentionItem) =>
    a.go ? (
      <button key={a.key} type="button" className="attention-item attention-link" onClick={() => show(a.go!)}>
        <strong>{a.n}</strong> {a.text}
      </button>
    ) : (
      <span key={a.key} className="attention-item">
        <strong>{a.n}</strong> {a.text}
      </span>
    )
  const pct = (n: number) => (checklist.total ? `${(n / checklist.total) * 100}%` : '0%')

  return (
    <div className="page">
      <ContextBar
        filters={filters}
        onChange={setContext}
        allowAllClients={false}
        pickClient
        right={
          <>
            <Button size="sm" icon={<IconInvoices size={14} />} onClick={() => show({})}>
              Belgeleri göster
            </Button>
            <Button size="sm" icon={<IconExcel size={14} />} className="btn-excel" onClick={exportReport}>
              Excel'e aktar
            </Button>
          </>
        }
      >
        Dönem raporu · KDV özeti, Ba/Bs ve numara boşlukları
      </ContextBar>

      <section className="sum-cards" aria-label="Dönem özeti">
        <div className="sum-card">
          <div className="sum-label">Hesaplanan KDV · satışlar</div>
          <div className="sum-value">{money(vat.outputDue)}</div>
          <div className="sum-sub">
            {vat.out.docs} belge{vat.withheldBySales > 0 && ` · tevkifat ${money(vat.withheldBySales)} düşüldü`}
          </div>
        </div>
        <div className="sum-card">
          <div className="sum-label">İndirilecek KDV · alışlar</div>
          <div className="sum-value">{money(vat.in.total.vat)}</div>
          <div className="sum-sub">{vat.in.docs} belge</div>
        </div>
        <div className="sum-card" title="Önceki dönemden devreden KDV dahil değildir. Kontrol amaçlıdır; beyanname öncesi muhasebe kayıtlarıyla karşılaştırın.">
          <div className="sum-label">{vat.net >= 0 ? 'Ödenecek KDV farkı' : 'Sonraki döneme devreden'} (kontrol amaçlı)</div>
          <div className="sum-value">{money(Math.abs(vat.net))}</div>
          <div className="sum-sub">Devreden KDV hariç</div>
        </div>
        <button type="button" className="sum-card sum-card-btn sum-progress" onClick={() => show({})} title="Dönemin belgelerini göster">
          <div className="sum-label">
            İlerleme · {checklist.done} / {checklist.total} işlendi
          </div>
          <div className="sum-meter" aria-hidden="true">
            <i className="m-done" style={{ width: pct(checklist.done) }} />
            <i className="m-ask" style={{ width: pct(checklist.ask) }} />
          </div>
          <div className="sum-legend">
            <span className="m-done">İşlendi {checklist.done}</span>
            <span className="m-ask">Soru {checklist.ask}</span>
            <span className="m-new">Bekleyen {checklist.waiting}</span>
          </div>
        </button>
      </section>

      {attention.length > 0 && (
        <div className="attention">
          <IconWarn size={15} className="warn-icon" />
          {attention.slice(0, 3).map(attentionItem)}
          {attention.length > 3 && (
            <Dropdown trigger={<span>+{attention.length - 3} daha</span>} triggerClass="attention-more" panelClass="menu-panel attention-panel">
              {() => <div className="attention-list">{attention.slice(3).map(attentionItem)}</div>}
            </Dropdown>
          )}
        </div>
      )}

      <h2 className="report-title">KDV özeti</h2>
      <div className="report-grid">
        <VatTable title="Hesaplanan KDV (satışlar)" side={vat.out} />
        <VatTable title="İndirilecek KDV (alışlar)" side={vat.in} />
      </div>
      <div className="report-card calc-box">
        <div>
          <span>Satışlardaki KDV</span>
          <span>{money(vat.out.total.vat)}</span>
        </div>
        {vat.withheldBySales > 0 && (
          <div>
            <span>− Alıcının tevkif ettiği KDV</span>
            <span>{money(vat.withheldBySales)}</span>
          </div>
        )}
        <div className="strong">
          <span>= Beyan edilecek hesaplanan KDV</span>
          <span>
            {money(vat.outputDue)} <CopyBtn text={plainAmount(vat.outputDue)} label="Hesaplanan KDV" />
          </span>
        </div>
        <div>
          <span>− İndirilecek KDV</span>
          <span>
            {money(vat.in.total.vat)} <CopyBtn text={plainAmount(vat.in.total.vat)} label="İndirilecek KDV" />
          </span>
        </div>
        <div className={`strong big ${vat.net >= 0 ? 'pay' : 'carry'}`}>
          <span>{vat.net >= 0 ? '= Bu dönemin ödenecek KDV farkı' : '= Sonraki döneme devreden (bu dönem)'}</span>
          <span>{money(Math.abs(vat.net))}</span>
        </div>
        {vat.kdv2 > 0 && (
          <div>
            <span>KDV-2: alışlardaki tevkifat (sorumlu sıfatıyla)</span>
            <span>
              {money(vat.kdv2)} <CopyBtn text={plainAmount(vat.kdv2)} label="KDV-2" />
            </span>
          </div>
        )}
        <p className="muted small">Önceki dönemden devreden KDV dahil değildir. Kontrol amaçlıdır; beyanname öncesi muhasebe kayıtlarıyla karşılaştırın.</p>
      </div>

      <h2 className="report-title">
        Ba / Bs <span className="muted small">aynı kişi / kurumla aylık KDV hariç toplamı sınırı aşanlar</span>
      </h2>
      <div className="filters">
        <label className="check">
          Sınır (TL, KDV hariç)
          <input
            type="number"
            min={0}
            step={500}
            className="limit-input"
            value={limit}
            onChange={(e) => {
              const v = Number(e.target.value)
              if (v > 0) update((d) => ({ ...d, settings: { ...d.settings, babsLimit: v } }))
            }}
          />
        </label>
        <label className="check">
          <input type="checkbox" checked={includeReceipts} onChange={(e) => setIncludeReceipts(e.target.checked)} />
          Yazar kasa fişlerini dahil et
        </label>
        <label className="check">
          <input type="checkbox" checked={showBelow} onChange={(e) => setShowBelow(e.target.checked)} />
          Sınırın altındakileri de göster
        </label>
      </div>
      <div className="report-grid">
        <BabsTable title="Form Ba (alışlar)" rows={babs.ba} below={babs.baBelow} showBelow={showBelow} limit={limit} onShow={(id) => show({ search: id, direction: 'in' })} />
        <BabsTable title="Form Bs (satışlar)" rows={babs.bs} below={babs.bsBelow} showBelow={showBelow} limit={limit} onShow={(id) => show({ search: id, direction: 'out' })} />
      </div>
      {(babs.receiptsSkipped > 0 || babs.missingId > 0) && (
        <p className="muted small">
          {[
            babs.receiptsSkipped && `${babs.receiptsSkipped} yazar kasa fişi hesaba katılmadı`,
            babs.missingId && `${babs.missingId} belgede karşı taraf VKN/TCKN'si yok`,
          ]
            .filter(Boolean)
            .join(' · ')}
          . Sınır ve kapsamı güncel mevzuata göre kontrol edin.
        </p>
      )}

      <h2 className="report-title">
        Satış faturası numara boşlukları <span className="muted small">{year} · mükellefin kestiği faturalar</span>
      </h2>
      <div className="report-card">
        {gaps.length ? (
          <table className="mini-table">
            <thead>
              <tr>
                <th>Seri</th>
                <th>İlk</th>
                <th>Son</th>
                <th className="num">Fatura</th>
                <th className="num">Eksik</th>
                <th>Eksik numaralar</th>
              </tr>
            </thead>
            <tbody>
              {gaps.map((g) => (
                <tr key={g.series} className={g.missingCount ? 'has-gap' : ''}>
                  <td className="mono">{g.series}</td>
                  <td className="mono small">{g.first}</td>
                  <td className="mono small">{g.last}</td>
                  <td className="num">{g.count}</td>
                  <td className="num">{g.missingCount || <span className="muted">0</span>}</td>
                  <td className="mono small gap-list">
                    {g.missing.join(', ') || <span className="muted">boşluk yok</span>}
                    {g.missingCount > g.missing.length && ` … (+${g.missingCount - g.missing.length})`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="muted">Bu yıl için GİB biçiminde numaralı satış faturası yok.</p>
        )}
        <p className="muted small report-note">Boşluk, iptal edilmiş ya da uygulamaya henüz aktarılmamış bir satış faturasını gösterebilir.</p>
      </div>
    </div>
  )
}

