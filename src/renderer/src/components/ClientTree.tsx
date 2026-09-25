// Kenar çubuğundaki mükellef ağacı: Mükellef › Yıl › Ay (kayıt dönemi), işlenen / toplam belge sayılarıyla.

import { useEffect, useMemo, useState } from 'react'
import type { Row } from '../../../core/report'
import type { Client } from '../../../core/types'
import { isClosed } from '../../../core/work'
import { clientMatches, type InvoiceFilters } from '../filters'
import { monthName } from '../format'
import { IconDown, IconLock, IconPlus, IconRight, IconSearch, IconUpload } from '../icons'

/** Bu sayıdan çok mükellef varsa ağacın üstünde arama kutusu çıkar. */
const SEARCH_FROM = 15
/** Ağaçta aynı anda gösterilen en çok mükellef. */
const TREE_LIMIT = 100

interface MonthNode {
  period: string
  total: number
  done: number
  ask: number
  closed: boolean
}

interface ClientNode {
  client: Client
  total: number
  open: number
  ask: number
  years: { year: string; months: MonthNode[] }[]
  /** Tarihi okunamamış (dönemi boş) belgeler */
  undated?: MonthNode
}

function buildTree(rows: Row[], clients: Client[]): { nodes: ClientNode[]; all: number; unassigned: number } {
  const by = new Map<string, Map<string, MonthNode>>()
  let all = 0
  let unassigned = 0
  for (const r of rows) {
    if (r.status === 'excluded') continue
    all++
    if (!r.clientId) {
      unassigned++
      continue
    }
    let months = by.get(r.clientId)
    if (!months) by.set(r.clientId, (months = new Map()))
    let m = months.get(r.period)
    if (!m) months.set(r.period, (m = { period: r.period, total: 0, done: 0, ask: 0, closed: false }))
    m.total++
    if (r.status === 'done') m.done++
    if (r.status === 'ask') m.ask++
  }
  const nodes = clients.map((client) => {
    const all = [...(by.get(client.id)?.values() ?? [])]
    const undated = all.find((m) => !m.period)
    const months = all.filter((m) => m.period)
    for (const m of months) m.closed = isClosed(client, m.period)
    const years = new Map<string, MonthNode[]>()
    for (const m of months.sort((a, b) => b.period.localeCompare(a.period))) {
      const y = m.period.slice(0, 4)
      years.set(y, [...(years.get(y) ?? []), m])
    }
    const total = all.reduce((s, m) => s + m.total, 0)
    const done = all.reduce((s, m) => s + m.done, 0)
    return {
      client,
      total,
      open: total - done,
      ask: all.reduce((s, m) => s + m.ask, 0),
      years: [...years.entries()].map(([year, ms]) => ({ year, months: ms })),
      undated,
    }
  })
  nodes.sort((a, b) => a.client.name.localeCompare(b.client.name, 'tr'))
  return { nodes, all, unassigned }
}

export function ClientTree({
  rows,
  clients,
  filters,
  onPick,
  onManage,
  batch,
  onPickBatch,
}: {
  rows: Row[]
  clients: Client[]
  filters: InvoiceFilters
  onPick: (client: string, period: string) => void
  onManage: () => void
  /** Bu oturumdaki en son yükleme */
  batch?: { id: string; count: number }
  onPickBatch: (id: string) => void
}) {
  const tree = useMemo(() => buildTree(rows, clients), [rows, clients])
  const [query, setQuery] = useState('')
  // Binlerce mükellefte ağaç kısa kalsın: aramasız yalnız belgesi olanlar (ve seçili olan), en çok TREE_LIMIT kadar
  const list = useMemo(() => {
    const q = query.trim()
    if (q) return tree.nodes.filter((n) => clientMatches(n.client, q))
    if (tree.nodes.length <= TREE_LIMIT) return tree.nodes
    return tree.nodes.filter((n) => n.total > 0 || n.client.id === filters.client)
  }, [tree.nodes, query, filters.client])
  const shown = list.slice(0, TREE_LIMIT)
  const [open, setOpen] = useState<Set<string>>(() => new Set())
  const [openYears, setOpenYears] = useState<Set<string>>(() => new Set())

  // Seçilen mükellef ve yılı açık tut.
  useEffect(() => {
    const c = filters.client
    if (c === 'all' || c === 'none') return
    setOpen((s) => (s.has(c) ? s : new Set(s).add(c)))
    const y = /^\d{4}/.test(filters.period) ? filters.period.slice(0, 4) : undefined
    const node = tree.nodes.find((n) => n.client.id === c)
    const year = y ?? node?.years[0]?.year
    if (year) setOpenYears((s) => (s.has(`${c}|${year}`) ? s : new Set(s).add(`${c}|${year}`)))
  }, [filters.client, filters.period, tree.nodes])

  const toggle = (id: string) =>
    setOpen((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  const toggleYear = (key: string) =>
    setOpenYears((s) => {
      const n = new Set(s)
      if (n.has(key)) n.delete(key)
      else n.add(key)
      return n
    })

  const active = (client: string, period: string) => !filters.batch && filters.client === client && filters.period === period

  return (
    <div className="tree">
      <div className="tree-head">
        <span>Mükellefler</span>
        <button type="button" className="tree-add" onClick={onManage} title="Mükellef ekle / düzenle">
          <IconPlus size={14} />
        </button>
      </div>
      {clients.length > SEARCH_FROM && (
        <div className="tree-search">
          <IconSearch size={13} />
          <input
            value={query}
            placeholder="Mükellef ara…"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
            aria-label="Mükellef ara"
          />
        </div>
      )}
      <div className="tree-scroll">
        <button type="button" className={`tree-item ${active('all', 'all') ? 'active' : ''}`} onClick={() => onPick('all', 'all')}>
          <span className="tree-label">Tüm belgeler</span>
          <span className="tree-count">{tree.all}</span>
        </button>
        {batch && (
          <button
            type="button"
            className={`tree-item tree-batch ${filters.batch ? 'active' : ''}`}
            onClick={() => onPickBatch(batch.id)}
            title="Bu oturumda en son yüklenen belgeler"
          >
            <IconUpload size={13} />
            <span className="tree-label">Son yükleme</span>
            <span className="tree-count">{batch.count}</span>
          </button>
        )}
        {(tree.unassigned > 0 || filters.client === 'none') && (
          <button type="button" className={`tree-item ${!filters.batch && filters.client === 'none' ? 'active' : ''}`} onClick={() => onPick('none', 'all')}>
            <span className="tree-label">Atanmamış</span>
            <span className="tree-count tree-count-warn">{tree.unassigned}</span>
          </button>
        )}
        {shown.map((n) => {
          const id = n.client.id
          const expanded = open.has(id)
          return (
            <div key={id} className="tree-group">
              <div className={`tree-item tree-client ${active(id, 'all') ? 'active' : ''}`}>
                <button
                  type="button"
                  className="tree-chevron"
                  onClick={() => toggle(id)}
                  aria-label={expanded ? 'Daralt' : 'Genişlet'}
                  disabled={!n.years.length && !n.undated}
                >
                  {n.years.length || n.undated ? expanded ? <IconDown size={13} /> : <IconRight size={13} /> : null}
                </button>
                <button
                  type="button"
                  className="tree-label tree-link"
                  title={`${n.client.name} · ${n.total} belge, ${n.open} işlenmedi`}
                  onClick={() => {
                    onPick(id, 'all')
                    if (!expanded) toggle(id)
                  }}
                >
                  {n.client.name}
                </button>
                {n.open > 0 ? (
                  <span className="tree-count tree-count-open" title="İşlenmemiş belge">
                    {n.open}
                  </span>
                ) : (
                  n.total > 0 && <span className="tree-count tree-count-done">✓</span>
                )}
              </div>
              {expanded &&
                n.years.map(({ year, months }) => {
                  const yKey = `${id}|${year}`
                  const yOpen = openYears.has(yKey)
                  return (
                    <div key={year}>
                      <div className={`tree-item tree-year ${active(id, year) ? 'active' : ''}`}>
                        <button type="button" className="tree-chevron" onClick={() => toggleYear(yKey)} aria-label={yOpen ? 'Daralt' : 'Genişlet'}>
                          {yOpen ? <IconDown size={12} /> : <IconRight size={12} />}
                        </button>
                        <button type="button" className="tree-label tree-link" onClick={() => onPick(id, year)}>
                          {year}
                        </button>
                      </div>
                      {yOpen &&
                        months.map((m) => (
                          <button
                            key={m.period}
                            type="button"
                            className={`tree-item tree-month ${active(id, m.period) ? 'active' : ''} ${m.done === m.total ? 'is-done' : ''}`}
                            onClick={() => onPick(id, m.period)}
                            title={`${m.done} / ${m.total} işlendi${m.ask ? ` · ${m.ask} sorulacak` : ''}${m.closed ? ' · dönem kapatıldı' : ''}`}
                          >
                            <span className="tree-label">
                              {monthName(m.period)}
                              {m.closed && <IconLock size={11} className="tree-lock" />}
                            </span>
                            {m.ask > 0 && <span className="tree-ask">?</span>}
                            <span className="tree-count">
                              {m.done}/{m.total}
                            </span>
                          </button>
                        ))}
                    </div>
                  )
                })}
              {expanded && n.undated && (
                <button
                  type="button"
                  className={`tree-item tree-year tree-undated ${active(id, 'none') ? 'active' : ''}`}
                  onClick={() => onPick(id, 'none')}
                  title="Tarihi okunamayan belgeler: tarihi düzeltin ya da dönem atayın"
                >
                  <span className="tree-label">Tarihsiz</span>
                  <span className="tree-count tree-count-warn">{n.undated.total}</span>
                </button>
              )}
            </div>
          )
        })}
        {query.trim() && !list.length && <div className="tree-more">“{query.trim()}” ile eşleşen mükellef yok</div>}
        {query.trim()
          ? list.length > shown.length && <div className="tree-more">+{list.length - shown.length} sonuç daha: aramayı daraltın</div>
          : tree.nodes.length > shown.length && (
              <div className="tree-more">
                +{(tree.nodes.length - shown.length).toLocaleString('tr-TR')} mükellef daha: bulmak için adını ya da numarasını yazın
              </div>
            )}
        {!clients.length && (
          <button type="button" className="tree-empty" onClick={onManage}>
            Henüz mükellef yok. Eklemek için tıklayın.
          </button>
        )}
      </div>
    </div>
  )
}
