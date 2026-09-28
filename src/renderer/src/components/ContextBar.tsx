// Bağlam çubuğu: hangi mükellefin hangi dönemine bakıldığı tek yerde (Pano, Belgeler, Raporlar, mükellef sekmesi).
// Dönem uygulama genelindedir; ay okları ve ay/yıl seçici. Mükellef sekmesinde adın yanında bölüm seçici (Belgeler · Rapor · Portal).

import { useContext, useMemo, useState, type ReactNode } from 'react'
import { isMonthPeriod, shiftPeriod } from '../../../core/dashboard'
import { displayName } from '../../../core/nameCase'
import { clientMatches, type InvoiceFilters } from '../filters'
import { periodLabel } from '../format'
import { IconCalendar, IconDown, IconGrid, IconLeft, IconLock, IconRight, IconSearch, IconWarn } from '../icons'
import { ClientSectionsContext } from '../nav'
import { useStore } from '../store'
import { ClientAvatar, Dropdown, MenuItem, Segmented } from './ui'

const MONTHS_SHORT = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara']

/** Dönem: ‹ Ağustos 2026 › ve ay / yıl seçici. */
export function PeriodStepper({ period, onChange }: { period: string; onChange: (p: string) => void }) {
  const { rows } = useStore()
  const info = useMemo(() => {
    const years = new Set<string>([String(new Date().getFullYear())])
    const months = new Set<string>()
    let undated = 0
    for (const r of rows) {
      if (!r.period) {
        if (r.status !== 'excluded') undated++
        continue
      }
      years.add(r.period.slice(0, 4))
      months.add(r.period)
    }
    return { years: [...years].sort().reverse(), months, undated }
  }, [rows])
  const stepable = isMonthPeriod(period) || /^\d{4}$/.test(period)
  const label = period === 'all' ? 'Tüm dönemler' : periodLabel(period)
  return (
    <div className="period-stepper">
      <button type="button" className="icon-btn" disabled={!stepable} onClick={() => onChange(shiftPeriod(period, -1))} aria-label="Önceki dönem" title="Önceki dönem">
        <IconLeft size={16} />
      </button>
      <Dropdown
        trigger={
          <>
            <IconCalendar size={15} />
            <span className="period-label">{label}</span>
            <IconDown size={12} />
          </>
        }
        triggerClass="period-button"
        label="Dönem seç"
        panelClass="period-panel"
      >
        {(close) => {
          const pick = (p: string) => {
            onChange(p)
            close()
          }
          return (
            <>
              <div className="period-quick">
                <button type="button" className={period === 'all' ? 'active' : ''} onClick={() => pick('all')}>
                  Tüm dönemler
                </button>
                {info.undated > 0 && (
                  <button type="button" className={period === 'none' ? 'active' : ''} onClick={() => pick('none')}>
                    <IconWarn size={12} /> Tarihsiz ({info.undated})
                  </button>
                )}
              </div>
              {info.years.map((y) => (
                <div key={y} className="period-year">
                  <button type="button" className={`period-year-btn ${period === y ? 'active' : ''}`} onClick={() => pick(y)} title={`${y} yılının tamamı`}>
                    {y}
                  </button>
                  <div className="period-months">
                    {MONTHS_SHORT.map((m, i) => {
                      const ym = `${y}-${String(i + 1).padStart(2, '0')}`
                      return (
                        <button
                          key={ym}
                          type="button"
                          className={`period-month ${period === ym ? 'active' : ''} ${info.months.has(ym) ? 'has-docs' : ''}`}
                          onClick={() => pick(ym)}
                        >
                          {m}
                        </button>
                      )
                    })}
                  </div>
                </div>
              ))}
            </>
          )
        }}
      </Dropdown>
      <button type="button" className="icon-btn" disabled={!stepable} onClick={() => onChange(shiftPeriod(period, 1))} aria-label="Sonraki dönem" title="Sonraki dönem">
        <IconRight size={16} />
      </button>
    </div>
  )
}

/**
 * Mükellef değiştirici: ad ya da VKN/TCKN ile aranır; sabitlenenler önce.
 * allLabel: "all" seçeneğinin adı (ör. kategori kurallarında "Genel"); verilirse "Atanmamış belgeler" gösterilmez.
 */
export function ClientSwitcher({
  client,
  onChange,
  allowAll = true,
  allLabel,
}: {
  client: string
  onChange: (id: string) => void
  allowAll?: boolean
  allLabel?: string
}) {
  const { db } = useStore()
  const [query, setQuery] = useState('')
  const clients = db.settings.clients
  const current = clients.find((c) => c.id === client)
  const label = (current && displayName(current.name)) ?? (client === 'none' ? 'Atanmamış belgeler' : allowAll ? (allLabel ?? 'Tüm mükellefler') : 'Mükellef seçin')
  return (
    <Dropdown
      trigger={
        <>
          {current ? (
            <ClientAvatar client={current} size={26} />
          ) : (
            <span className="avatar avatar-all" style={{ width: 26, height: 26 }}>
              <IconGrid size={14} />
            </span>
          )}
          <span className="context-title">{label}</span>
          <IconDown size={13} />
        </>
      }
      triggerClass="client-switch"
      label="Mükellef seç"
      panelClass="client-switch-panel"
    >
      {(close) => {
        const pick = (id: string) => {
          onChange(id)
          setQuery('')
          close()
        }
        const list = clients
          .filter((c) => clientMatches(c, query))
          .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || a.name.localeCompare(b.name, 'tr'))
        return (
          <>
            <div className="dropdown-search">
              <IconSearch size={13} />
              <input
                autoFocus
                value={query}
                placeholder="Mükellef ara: unvan ya da VKN/TCKN…"
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && list[0] && pick(list[0].id)}
                aria-label="Mükellef ara"
              />
            </div>
            <div className="dropdown-list">
              {allowAll && !query && (
                <>
                  <MenuItem active={client === 'all'} onClick={() => pick('all')}>
                    {allLabel ?? 'Tüm mükellefler'}
                  </MenuItem>
                  {!allLabel && (
                    <MenuItem active={client === 'none'} onClick={() => pick('none')}>
                      Atanmamış belgeler
                    </MenuItem>
                  )}
                </>
              )}
              {list.slice(0, 60).map((c) => (
                <MenuItem key={c.id} active={client === c.id} icon={<ClientAvatar client={c} size={20} />} onClick={() => pick(c.id)} hint={c.pinned ? '★' : undefined}>
                  {displayName(c.name)}
                </MenuItem>
              ))}
              {list.length > 60 && <div className="menu-note">+{list.length - 60} sonuç daha: aramayı daraltın</div>}
              {!list.length && <div className="menu-note">Eşleşen mükellef yok</div>}
            </div>
          </>
        )
      }}
    </Dropdown>
  )
}

/**
 * Sayfanın üstü (kompakt başlık): solda mükellef adı + VKN/TCKN (ya da başlık) ve kapalı dönem işareti, mükellef sekmesinde bölüm
 * seçici; sağda sayfaya özgü düğmeler, Alış/Satış ve dönem. Altında kısa özet.
 */
export function ContextBar({
  filters,
  onChange,
  title,
  showDirection,
  allowAllClients = true,
  pickClient,
  noPeriod,
  right,
  children,
}: {
  filters: InvoiceFilters
  onChange: (patch: Partial<InvoiceFilters>) => void
  /** Verilirse mükellef adı yerine başlık (ör. "Dönem panosu") */
  title?: ReactNode
  showDirection?: boolean
  allowAllClients?: boolean
  /** Başlık yerine mükellef değiştirici (Raporlar sekmesi; mükellef sekmesinde gösterilmez) */
  pickClient?: boolean
  /** Dönem seçici yok (portal) */
  noPeriod?: boolean
  right?: ReactNode
  children?: ReactNode
}) {
  const { db } = useStore()
  const sections = useContext(ClientSectionsContext)
  const client = db.settings.clients.find((c) => c.id === filters.client)
  const closedAt = client && isMonthPeriod(filters.period) && !noPeriod ? client.closed?.[filters.period] : undefined
  const heading =
    title ?? (client && displayName(client.name)) ?? (filters.client === 'none' ? 'Atanmamış belgeler' : allowAllClients ? 'Tüm mükellefler' : 'Mükellef seçin')
  return (
    <header className="context-bar">
      <div className="context-row">
        <div className="context-main">
          {pickClient && !sections && !title ? (
            <ClientSwitcher client={filters.client} onChange={(id) => onChange({ client: id })} allowAll={allowAllClients} />
          ) : (
            <h1 className="context-title">{heading}</h1>
          )}
          {!title && client && (
            <span className="context-id" title="Vergi / T.C. kimlik numarası">
              {client.taxIds.map((id) => `${id.length === 11 ? 'TCKN' : 'VKN'} ${id}`).join(' · ')}
            </span>
          )}
          {closedAt && (
            <span className="badge badge-good context-closed" title="Dönem kapatıldı (beyan edildi); belgeler kilitli">
              <IconLock size={12} /> Kapalı
            </span>
          )}
          {sections}
        </div>
        <div className="context-actions">
          {right}
          {showDirection && (
            <Segmented
              value={filters.direction}
              onChange={(direction) => onChange({ direction })}
              options={[
                { value: 'all', label: 'Tümü' },
                { value: 'in', label: 'Alış' },
                { value: 'out', label: 'Satış' },
              ]}
            />
          )}
          {!noPeriod && <PeriodStepper period={filters.period} onChange={(period) => onChange({ period })} />}
        </div>
      </div>
      {children && <div className="context-sub">{children}</div>}
    </header>
  )
}
