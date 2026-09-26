// Dönem panosu (açılış sayfası): seçilen dönemde her mükellefin durumu, açık işi çok olan önce. Sabah yapılacaklar listesi.

import { useMemo, useState } from 'react'
import { openCount, periodOverview, sortByWork } from '../../../core/dashboard'
import { ContextBar } from '../components/ContextBar'
import { Button, ClientAvatar } from '../components/ui'
import type { InvoiceFilters } from '../filters'
import { periodLabel } from '../format'
import { IconBriefcase, IconDown, IconLock, IconPlay, IconRight, IconWarn } from '../icons'
import { useStore } from '../store'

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
  const withDocs = ordered.filter((c) => (overview.byClient.get(c.id)?.total ?? 0) > 0)
  const withoutDocs = ordered.filter((c) => (overview.byClient.get(c.id)?.total ?? 0) === 0)
  const [showEmpty, setShowEmpty] = useState(false)

  const totals = useMemo(() => {
    const t = { busy: 0, waiting: 0, ask: 0, review: 0, done: 0, total: 0 }
    for (const s of overview.byClient.values()) {
      if (openCount(s) > 0) t.busy++
      t.waiting += s.waiting
      t.ask += s.ask
      t.review += s.review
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
      <span className="muted">—</span>
    )

  return (
    <div className="page dashboard">
      <ContextBar
        filters={filters}
        onChange={onContext}
        title="Dönem panosu"
        right={
          next && (
            <Button variant="primary" icon={<IconPlay size={14} />} onClick={() => onProcessClient(next.id)} title="Açık işi en çok olan mükellefin belgelerini sırayla işle">
              Sıradaki: {next.name}
            </Button>
          )
        }
      >
        {totals.total} belge · {totals.done} işlendi · {clients.length} mükellef
      </ContextBar>

      <div className="dash-tiles">
        <div className="dash-tile">
          <span>İşi olan mükellef</span>
          <strong>
            {totals.busy} <small>/ {withDocs.length}</small>
          </strong>
        </div>
        <button type="button" className="dash-tile" onClick={() => onOpenList({ client: 'all', status: 'new' })} disabled={!totals.waiting}>
          <span>Bekleyen belge</span>
          <strong>{totals.waiting}</strong>
        </button>
        <button type="button" className="dash-tile tone-out" onClick={() => onOpenList({ client: 'all', status: 'ask' })} disabled={!totals.ask}>
          <span>Sorulacak</span>
          <strong>{totals.ask}</strong>
        </button>
        <button type="button" className="dash-tile tone-warn" onClick={() => onOpenList({ client: 'all', onlyUnreviewed: true })} disabled={!totals.review}>
          <span>Kontrol bekleyen fiş / sözleşme</span>
          <strong>{totals.review}</strong>
        </button>
      </div>

      {(unassignedAll > 0 || undatedAll > 0) && (
        <div className="dash-alerts">
          {unassignedAll > 0 && (
            <button type="button" className="chip-btn chip-warn" onClick={() => onOpenList({ client: 'none', period: 'all' })}>
              <IconWarn size={13} /> <strong>{unassignedAll}</strong> belge hiçbir mükellefe atanmamış (tüm dönemler)
            </button>
          )}
          {undatedAll > 0 && (
            <button type="button" className="chip-btn chip-warn" onClick={() => onOpenList({ client: 'all', period: 'none' })}>
              <IconWarn size={13} /> <strong>{undatedAll}</strong> belgenin tarihi okunamadı (Tarihsiz)
            </button>
          )}
        </div>
      )}

      <div className="table-wrap">
        <table className="grid dash-table">
          <thead>
            <tr>
              <th>Mükellef</th>
              <th className="num">Belge</th>
              <th>İlerleme</th>
              <th className="num">Bekleyen</th>
              <th className="num">Sorulacak</th>
              <th className="num">Kontrol</th>
              <th className="num">Uyarılı</th>
              <th className="num">Kategorisiz</th>
              <th>Dönem</th>
            </tr>
          </thead>
          <tbody>
            {withDocs.map((c) => {
              const s = overview.byClient.get(c.id)!
              const pct = s.total ? Math.round((s.done / s.total) * 100) : 0
              return (
                <tr key={c.id} className={openCount(s) === 0 ? 'is-done' : ''} onClick={() => onOpenList({ client: c.id })}>
                  <td>
                    <div className="dash-client">
                      <ClientAvatar client={c} size={24} />
                      <span className="ellipsis">{c.name}</span>
                    </div>
                  </td>
                  <td className="num">{s.total}</td>
                  <td>
                    <div className="dash-progress" title={`${s.done} / ${s.total} işlendi`}>
                      <div className="dash-bar">
                        <span style={{ width: `${pct}%` }} />
                      </div>
                      <span className="small muted">
                        {s.done}/{s.total}
                      </span>
                    </div>
                  </td>
                  <td className="num">{cell(s.waiting, { status: 'new' }, c.id)}</td>
                  <td className="num">{cell(s.ask, { status: 'ask' }, c.id, 'out')}</td>
                  <td className="num">{cell(s.review, { onlyUnreviewed: true }, c.id, 'warn')}</td>
                  <td className="num">{cell(s.warnings, { onlyIssues: true }, c.id, 'warn')}</td>
                  <td className="num">{cell(s.uncategorized, { category: 'none' }, c.id)}</td>
                  <td>
                    {s.closed ? (
                      <span className="badge badge-good">
                        <IconLock size={11} /> Kapalı
                      </span>
                    ) : openCount(s) === 0 ? (
                      <span className="badge badge-good">Hazır</span>
                    ) : (
                      <span className="muted small">Açık</span>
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
        </table>
      </div>

      {withoutDocs.length > 0 && (
        <div className="dash-empty">
          <button type="button" className="link-btn" onClick={() => setShowEmpty((s) => !s)} aria-expanded={showEmpty}>
            {showEmpty ? <IconDown size={12} /> : <IconRight size={12} />} {label} için belgesi olmayan {withoutDocs.length.toLocaleString('tr-TR')} mükellef
          </button>
          {showEmpty && (
            <div className="dash-empty-list">
              {withoutDocs.slice(0, 200).map((c) => (
                <button key={c.id} type="button" className="chip-btn" onClick={() => onOpenList({ client: c.id })}>
                  <ClientAvatar client={c} size={18} /> {c.name}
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
