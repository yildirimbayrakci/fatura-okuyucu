// Dönem panosu (açılış sayfası): seçilen dönemde her mükellefin durumu, açık işi çok olan önce. Sabah yapılacaklar listesi.
// Görünüm Belgeler sayfasıyla aynı dilde: dört özet kartı, tek satır dikkat, ince çizgili liste ve sütunların altında toplam.

import { useMemo, useState } from 'react'
import { openCount, periodOverview, sortByWork, type ClientPeriodStat } from '../../../core/dashboard'
import { displayName } from '../../../core/nameCase'
import { ContextBar } from '../components/ContextBar'
import { Button, ClientAvatar, Dropdown, Pager, usePaged } from '../components/ui'
import type { InvoiceFilters } from '../filters'
import { periodLabel } from '../format'
import { IconBriefcase, IconDown, IconLock, IconPlay, IconRight, IconWarn } from '../icons'
import { useStore } from '../store'

const PAGE_SIZE = 100

/** İlerleme çubuğu: işlendi · sorulacak · bekleyen (Belgeler özet kartındaki gibi) */
function Meter({ s }: { s: Pick<ClientPeriodStat, 'total' | 'done' | 'ask'> }) {
  const pct = (n: number) => (s.total ? `${(n / s.total) * 100}%` : '0%')
  return (
    <div className="sum-meter" aria-hidden="true">
      <i className="m-done" style={{ width: pct(s.done) }} />
      <i className="m-ask" style={{ width: pct(s.ask) }} />
    </div>
  )
}

export function DashboardPage({
  filters,
  setFilters,
  onOpenList,
  onProcessClient,
  onManageClients,
}: {
  filters: InvoiceFilters
  setFilters: (f: InvoiceFilters) => void
  /** Belgeler listesini bu süzgeçle açar (mükellef + dönem + isteğe bağlı durum vb.) */
  onOpenList: (patch: Partial<InvoiceFilters>) => void
  /** Mükellefin bu dönemdeki işlenmemiş belgeleriyle işleme modu */
  onProcessClient: (clientId: string) => void
  onManageClients: () => void
}) {
  const { db, rows } = useStore()
  const clients = db.settings.clients
  const period = filters.period
  const overview = useMemo(() => periodOverview(rows, clients, period), [rows, clients, period])
  const ordered = useMemo(() => sortByWork(clients, overview.byClient), [clients, overview])
  const withDocs = useMemo(() => ordered.filter((c) => (overview.byClient.get(c.id)?.total ?? 0) > 0), [ordered, overview])
  const withoutDocs = useMemo(() => ordered.filter((c) => (overview.byClient.get(c.id)?.total ?? 0) === 0), [ordered, overview])
  const [showEmpty, setShowEmpty] = useState(false)
  const paged = usePaged(withDocs, PAGE_SIZE, period)

  const totals = useMemo(() => {
    const t = { busy: 0, ready: 0, closed: 0, waiting: 0, ask: 0, review: 0, warnings: 0, uncategorized: 0, done: 0, total: 0 }
    for (const s of overview.byClient.values()) {
      if (s.total) {
        if (openCount(s) > 0) t.busy++
        else t.ready++
      }
      if (s.closed) t.closed++
      t.waiting += s.waiting
      t.ask += s.ask
      t.review += s.review
      t.warnings += s.warnings
      t.uncategorized += s.uncategorized
      t.done += s.done
      t.total += s.total
    }
    return t
  }, [overview])
  const unassignedAll = useMemo(() => rows.filter((r) => !r.clientId && r.status !== 'excluded').length, [rows])
  const undatedAll = useMemo(() => rows.filter((r) => r.clientId && !r.period && r.status !== 'excluded').length, [rows])
  const next = withDocs.find((c) => openCount(overview.byClient.get(c.id)!) > 0)
  const label = period === 'all' ? 'tüm dönemler' : periodLabel(period)

  const onContext = (patch: Partial<InvoiceFilters>) => {
    if (patch.client && patch.client !== 'all') onOpenList({ client: patch.client })
    else setFilters({ ...filters, ...patch })
  }

  if (!clients.length) {
    return (
      <div className="page">
        <ContextBar filters={filters} onChange={onContext} title="Dönem panosu" />
        <div className="empty-drop">
          <IconBriefcase size={40} />
          <h2>Önce mükelleflerinizi ekleyin</h2>
          <p>Pano, her mükellefin seçilen dönemdeki işini gösterir: kaç belge geldi, kaçı işlendi, neler sorulacak.</p>
          <div className="btn-row center">
            <Button variant="primary" onClick={onManageClients}>
              Mükellefler…
            </Button>
          </div>
        </div>
      </div>
    )
  }

  const cell = (n: number, patch: Partial<InvoiceFilters>, clientId: string, tone?: string) =>
    n > 0 ? (
      <button
        type="button"
        className={`dash-count ${tone ? `tone-${tone}` : ''}`}
        onClick={(e) => {
          e.stopPropagation()
          onOpenList({ client: clientId, ...patch })
        }}
      >
        {n}
      </button>
    ) : (
      <span className="dash-zero">—</span>
    )

  // Dikkat isteyenler tek satırda (Belgeler sayfasındaki gibi): en çok üçü görünür, gerisi "+N daha"
  const attentionItems = [
    unassignedAll > 0 && (
      <button key="unassigned" type="button" className="attention-item attention-link" onClick={() => onOpenList({ client: 'none', period: 'all' })}>
        <strong>{unassignedAll} belge</strong> hiçbir mükellefe bağlı değil (tüm dönemler)
      </button>
    ),
    undatedAll > 0 && (
      <button key="undated" type="button" className="attention-item attention-link" onClick={() => onOpenList({ client: 'all', period: 'none' })}>
        <strong>{undatedAll} belgenin</strong> tarihi okunamadı (Tarihsiz)
      </button>
    ),
    totals.review > 0 && (
      <button key="review" type="button" className="attention-item attention-link" onClick={() => onOpenList({ client: 'all', onlyUnreviewed: true })}>
        <strong>{totals.review}</strong> fiş / sözleşme kontrol bekliyor
      </button>
    ),
    totals.warnings > 0 && (
      <button key="issues" type="button" className="attention-item attention-link" onClick={() => onOpenList({ client: 'all', onlyIssues: true })}>
        <strong>{totals.warnings}</strong> uyarılı belge
      </button>
    ),
    totals.uncategorized > 0 && (
      <button key="uncat" type="button" className="attention-item attention-link" onClick={() => onOpenList({ client: 'all', category: 'none' })}>
        <strong>{totals.uncategorized}</strong> kategorisiz
      </button>
    ),
  ].filter(Boolean)

  const pct = (n: number) => (totals.total ? Math.round((n / totals.total) * 100) : 0)

  return (
    <div className="page dashboard">
      <ContextBar
        filters={filters}
        onChange={onContext}
        title="Dönem panosu"
        right={
          next && (
            <Button variant="primary" icon={<IconPlay size={14} />} onClick={() => onProcessClient(next.id)} title="Açık işi en çok olan mükellefin belgelerini sırayla işle">
              Sıradaki: <span className="dash-next">{next.name}</span>
            </Button>
          )
        }
      />

      <section className="sum-cards" aria-label="Dönem özeti">
        <div className="sum-card">
          <div className="sum-label">Mükellefler · {clients.length.toLocaleString('tr-TR')}</div>
          <div className="sum-value">
            {totals.busy} <small>işi olan</small>
          </div>
          <div className="sum-sub">
            {withDocs.length} belgeli · {totals.ready} hazır{totals.closed > 0 && ` · ${totals.closed} kapalı`}
          </div>
        </div>
        <button type="button" className="sum-card sum-card-btn" onClick={() => onOpenList({ client: 'all', status: 'new' })} disabled={!totals.waiting}>
          <div className="sum-label">Bekleyen belge</div>
          <div className="sum-value">
            {totals.waiting} <small>belge</small>
          </div>
          <div className="sum-sub">Yeni ya da kontrol edildi, işlenmedi</div>
        </button>
        <button type="button" className="sum-card sum-card-btn" onClick={() => onOpenList({ client: 'all', status: 'ask' })} disabled={!totals.ask}>
          <div className="sum-label">Sorulacak</div>
          <div className={`sum-value ${totals.ask ? 'tone-ask' : ''}`}>
            {totals.ask} <small>soru</small>
          </div>
          <div className="sum-sub">Mükellefe sorulacak belgeler</div>
        </button>
        <div className="sum-card sum-progress">
          <div className="sum-label">
            İlerleme · {totals.done} / {totals.total} işlendi
          </div>
          <Meter s={totals} />
          <div className="sum-legend">
            <span className="m-done">İşlendi %{pct(totals.done)}</span>
            <span className="m-ask">Soru {totals.ask}</span>
            <span className="m-new">Bekleyen {totals.waiting}</span>
          </div>
        </div>
      </section>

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

      <div className="table-wrap dash-wrap">
        <table className="grid dash-table">
          <thead>
            <tr>
              <th>Mükellef</th>
              <th className="num">Belge</th>
              <th className="col-progress">İlerleme</th>
              <th className="num">Bekleyen</th>
              <th className="num">Sorulacak</th>
              <th className="num">Kontrol</th>
              <th className="num">Uyarılı</th>
              <th className="num">Kategorisiz</th>
              <th>Dönem</th>
            </tr>
          </thead>
          <tbody>
            {paged.slice.map((c) => {
              const s = overview.byClient.get(c.id)!
              const open = openCount(s)
              return (
                <tr key={c.id} className={open === 0 ? 'is-done' : ''} onClick={() => onOpenList({ client: c.id })}>
                  <td>
                    <div className="dash-client">
                      <ClientAvatar client={c} size={26} />
                      <div className="dash-client-text">
                        <span className="ellipsis dash-client-name" title={c.name}>
                          {displayName(c.name)}
                        </span>
                        <span className="mono muted small">{c.taxIds.join(' · ')}</span>
                      </div>
                    </div>
                  </td>
                  <td className="num">{s.total}</td>
                  <td className="col-progress">
                    <div className="dash-progress" title={`${s.done} / ${s.total} işlendi${s.ask ? `, ${s.ask} sorulacak` : ''}`}>
                      <Meter s={s} />
                      <span className="dash-progress-n">
                        {s.done}/{s.total}
                      </span>
                    </div>
                  </td>
                  <td className="num">{cell(s.waiting, { status: 'new' }, c.id)}</td>
                  <td className="num">{cell(s.ask, { status: 'ask' }, c.id, 'ask')}</td>
                  <td className="num">{cell(s.review, { onlyUnreviewed: true }, c.id, 'warn')}</td>
                  <td className="num">{cell(s.warnings, { onlyIssues: true }, c.id, 'warn')}</td>
                  <td className="num">{cell(s.uncategorized, { category: 'none' }, c.id)}</td>
                  <td>
                    {s.closed ? (
                      <span className="dash-state st-closed">
                        <IconLock size={12} /> Kapalı
                      </span>
                    ) : open === 0 ? (
                      <span className="dash-state st-ready">Hazır</span>
                    ) : (
                      <span className="dash-state st-open">Açık</span>
                    )}
                  </td>
                </tr>
              )
            })}
            {!withDocs.length && (
              <tr>
                <td colSpan={9} className="empty-row">
                  {label} için hiçbir mükellefin belgesi yok. Belge yüklemek için dosyaları pencereye sürükleyin.
                </td>
              </tr>
            )}
          </tbody>
          {withDocs.length > 0 && (
            <tfoot>
              <tr>
                <td className="tot-label">
                  <strong>{withDocs.length}</strong> mükellef
                </td>
                <td className="num">{totals.total}</td>
                <td className="col-progress">
                  <span className="dash-progress-n">%{pct(totals.done)} işlendi</span>
                </td>
                <td className="num">{totals.waiting || '—'}</td>
                <td className="num">{totals.ask || '—'}</td>
                <td className="num">{totals.review || '—'}</td>
                <td className="num">{totals.warnings || '—'}</td>
                <td className="num">{totals.uncategorized || '—'}</td>
                <td />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      <Pager paged={paged} />

      {withoutDocs.length > 0 && (
        <div className="dash-empty">
          <button type="button" className="link-btn" onClick={() => setShowEmpty((s) => !s)} aria-expanded={showEmpty}>
            {showEmpty ? <IconDown size={12} /> : <IconRight size={12} />} {label} için belgesi olmayan {withoutDocs.length.toLocaleString('tr-TR')} mükellef
          </button>
          {showEmpty && (
            <div className="dash-empty-list">
              {withoutDocs.slice(0, 200).map((c) => (
                <button key={c.id} type="button" className="chip-btn" onClick={() => onOpenList({ client: c.id })}>
                  <ClientAvatar client={c} size={18} /> {displayName(c.name)}
                </button>
              ))}
              {withoutDocs.length > 200 && <span className="muted small">+{withoutDocs.length - 200} mükellef daha</span>}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
