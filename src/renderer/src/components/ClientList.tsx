// Mükellef listesi (sekme çubuğundaki "+" açılır penceresi): seçilen dönemde her mükellefin durumu (açık iş, soru, kapalı ay).
// Yıl / ay klasörü yok; dönem üstteki bağlam çubuğundan seçilir. Sabitlenenler, bu dönem işi olanlar, diğerleri (kapalı grup).

import { useMemo, useState } from 'react'
import { openCount, periodOverview, type ClientPeriodStat } from '../../../core/dashboard'
import { displayName } from '../../../core/nameCase'
import type { Row } from '../../../core/report'
import type { Client } from '../../../core/types'
import { clientMatches, type InvoiceFilters } from '../filters'
import { periodLabel } from '../format'
import { IconDown, IconGrid, IconLock, IconPlus, IconRight, IconSearch, IconStar, IconUpload } from '../icons'
import { ClientAvatar } from './ui'

/** Bir grupta aynı anda gösterilen en çok mükellef (binlerce mükellefte liste kısa kalsın). */
const GROUP_LIMIT = 100

function ClientRow({
  client,
  stat,
  active,
  onPick,
  onTogglePin,
}: {
  client: Client
  stat: ClientPeriodStat
  active: boolean
  onPick: (id: string) => void
  onTogglePin: (id: string) => void
}) {
  const open = openCount(stat)
  const tip = stat.total ? `${client.name} · ${stat.total} belge, ${open} işlenmedi${stat.ask ? `, ${stat.ask} sorulacak` : ''}` : `${client.name} · bu dönemde belge yok`
  return (
    <div className={`client-row ${active ? 'active' : ''}`}>
      <button type="button" className="client-main" onClick={() => onPick(client.id)} title={tip}>
        <ClientAvatar client={client} size={22} />
        <span className="client-name">{displayName(client.name)}</span>
        {stat.closed && <IconLock size={11} className="client-lock" aria-label="Dönem kapalı" />}
        {stat.ask > 0 && (
          <span className="client-ask" title={`${stat.ask} sorulacak`}>
            ?
          </span>
        )}
        {open > 0 ? (
          <span className="client-count" title="İşlenmemiş belge">
            {open}
          </span>
        ) : (
          stat.total > 0 && <span className="client-done">✓</span>
        )}
      </button>
      <button
        type="button"
        className={`client-pin ${client.pinned ? 'on' : ''}`}
        onClick={() => onTogglePin(client.id)}
        title={client.pinned ? 'Sabitlemeyi kaldır' : 'Listenin üstüne sabitle'}
        aria-label={client.pinned ? 'Sabitlemeyi kaldır' : 'Sabitle'}
      >
        <IconStar size={13} filled={client.pinned} />
      </button>
    </div>
  )
}

export function ClientList({
  rows,
  clients,
  filters,
  onPick,
  onManage,
  onTogglePin,
  batch,
  onPickBatch,
  autoFocus,
}: {
  rows: Row[]
  clients: Client[]
  filters: InvoiceFilters
  onPick: (client: string) => void
  onManage: () => void
  onTogglePin: (id: string) => void
  /** Bu oturumdaki en son yükleme */
  batch?: { id: string; count: number }
  onPickBatch: (id: string) => void
  /** Açılınca arama kutusuna odaklan */
  autoFocus?: boolean
}) {
  const overview = useMemo(() => periodOverview(rows, clients, filters.period), [rows, clients, filters.period])
  const sorted = useMemo(() => [...clients].sort((a, b) => a.name.localeCompare(b.name, 'tr')), [clients])
  const [query, setQuery] = useState('')
  const [showOthers, setShowOthers] = useState(false)
  const q = query.trim()

  const groups = useMemo(() => {
    const pinned: Client[] = []
    const active: Client[] = []
    const others: Client[] = []
    for (const c of sorted) {
      if (c.pinned) pinned.push(c)
      else if ((overview.byClient.get(c.id)?.total ?? 0) > 0) active.push(c)
      else others.push(c)
    }
    return { pinned, active, others }
  }, [sorted, overview])
  const found = useMemo(() => (q ? sorted.filter((c) => clientMatches(c, q)) : []), [sorted, q])

  const allOpen = [...overview.byClient.values()].reduce((s, st) => s + openCount(st), 0)
  const selected = filters.batch ? undefined : filters.client
  const row = (c: Client) => (
    <ClientRow key={c.id} client={c} stat={overview.byClient.get(c.id)!} active={selected === c.id} onPick={onPick} onTogglePin={onTogglePin} />
  )
  // Kapalı "Diğerleri" grubunda seçili mükellef yine görünsün
  const selectedOther = !showOthers && groups.others.find((c) => c.id === selected)

  return (
    <div className="client-list">
      <div className="client-head">
        <span>
          Mükellefler <span className="client-head-period">· {filters.period === 'all' ? 'tüm dönemler' : periodLabel(filters.period)}</span>
        </span>
        <button type="button" className="client-add" onClick={onManage} title="Mükellef ekle / düzenle" aria-label="Mükellef ekle">
          <IconPlus size={14} />
        </button>
      </div>
      <div className="client-search">
        <IconSearch size={13} />
        <input
          autoFocus={autoFocus}
          value={query}
          placeholder="Ara: unvan, VKN/TCKN…"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setQuery('')
            if (e.key === 'Enter' && found[0]) onPick(found[0].id)
          }}
          aria-label="Mükellef ara"
        />
      </div>
      <div className="client-scroll">
        {!q && (
          <>
            <button type="button" className={`client-top ${selected === 'all' ? 'active' : ''}`} onClick={() => onPick('all')}>
              <span className="avatar avatar-all" style={{ width: 22, height: 22 }}>
                <IconGrid size={12} />
              </span>
              <span className="client-name">Tüm mükellefler</span>
              {allOpen > 0 && <span className="client-count">{allOpen}</span>}
            </button>
            {batch && (
              <button
                type="button"
                className={`client-top client-batch ${filters.batch ? 'active' : ''}`}
                onClick={() => onPickBatch(batch.id)}
                title="Bu oturumda en son yüklenen belgeler"
              >
                <span className="avatar avatar-all" style={{ width: 22, height: 22 }}>
                  <IconUpload size={12} />
                </span>
                <span className="client-name">Son yükleme</span>
                <span className="client-total">{batch.count}</span>
              </button>
            )}
            {(overview.unassigned > 0 || selected === 'none') && (
              <button type="button" className={`client-top ${selected === 'none' ? 'active' : ''}`} onClick={() => onPick('none')}>
                <span className="avatar avatar-none" style={{ width: 22, height: 22 }}>
                  ?
                </span>
                <span className="client-name">Atanmamış</span>
                <span className="client-count client-count-warn">{overview.unassigned}</span>
              </button>
            )}
          </>
        )}

        {q ? (
          <>
            {found.slice(0, GROUP_LIMIT).map(row)}
            {!found.length && <div className="client-more">“{q}” ile eşleşen mükellef yok</div>}
            {found.length > GROUP_LIMIT && <div className="client-more">+{found.length - GROUP_LIMIT} sonuç daha: aramayı daraltın</div>}
          </>
        ) : (
          <>
            {groups.pinned.length > 0 && (
              <>
                <div className="client-group">Sabitlenenler</div>
                {groups.pinned.map(row)}
              </>
            )}
            {groups.active.length > 0 && (
              <>
                <div className="client-group">Bu dönem belgesi olanlar</div>
                {groups.active.slice(0, GROUP_LIMIT).map(row)}
                {groups.active.length > GROUP_LIMIT && (
                  <div className="client-more">+{groups.active.length - GROUP_LIMIT} mükellef daha: bulmak için arayın</div>
                )}
              </>
            )}
            {groups.others.length > 0 && (
              <>
                <button type="button" className="client-group client-group-toggle" onClick={() => setShowOthers((s) => !s)} aria-expanded={showOthers}>
                  {showOthers ? <IconDown size={12} /> : <IconRight size={12} />} Diğerleri ({groups.others.length.toLocaleString('tr-TR')})
                </button>
                {showOthers && groups.others.slice(0, GROUP_LIMIT).map(row)}
                {showOthers && groups.others.length > GROUP_LIMIT && (
                  <div className="client-more">
                    +{(groups.others.length - GROUP_LIMIT).toLocaleString('tr-TR')} mükellef daha: bulmak için adını ya da numarasını yazın
                  </div>
                )}
                {selectedOther && row(selectedOther)}
              </>
            )}
          </>
        )}
        {!clients.length && (
          <button type="button" className="client-empty" onClick={onManage}>
            Henüz mükellef yok. Eklemek için tıklayın.
          </button>
        )}
      </div>
    </div>
  )
}
