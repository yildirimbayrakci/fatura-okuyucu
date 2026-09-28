import { useMemo, useState } from 'react'
import { setPartyRule, updateClientRules } from '../../../core/categorize'
import { displayName } from '../../../core/nameCase'
import { foldTr } from '../../../core/text'
import { ClientSwitcher } from '../components/ContextBar'
import { Badge, PageHeader, Pager, usePaged } from '../components/ui'
import { money } from '../format'
import { IconSearch } from '../icons'
import { useStore } from '../store'

interface PartyRow {
  id: string
  name?: string
  customName?: string
  inCount: number
  outCount: number
  inTotal: number
  outTotal: number
  categoryId?: string | null
  isClient: boolean
}

/** Kapsam "all": genel cari varsayılanları; mükellef seçilince o mükellefin carileri ve cari kuralları. */
export function PartiesPage({ onShowParty, initialScope }: { onShowParty: (id: string, clientId?: string) => void; initialScope: string }) {
  const { db, rows, update } = useStore()
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null)
  const [scope, setScope] = useState(initialScope)
  const scopeClient = db.settings.clients.find((c) => c.id === scope)
  const clientRules = scopeClient?.categoryRules?.parties
  const categoryName = useMemo(() => new Map(db.categories.map((c) => [c.id, c.name])), [db.categories])

  const parties = useMemo(() => {
    const m = new Map<string, PartyRow>()
    const clientIds = new Set(db.settings.clients.flatMap((c) => c.taxIds))
    for (const r of rows) {
      if (scopeClient && r.clientId !== scopeClient.id) continue
      const cp = r.counterparty
      if (!cp.id) continue
      const e =
        m.get(cp.id) ??
        ({
          id: cp.id,
          name: cp.name,
          customName: db.settings.parties[cp.id]?.name,
          inCount: 0,
          outCount: 0,
          inTotal: 0,
          outTotal: 0,
          categoryId: db.settings.parties[cp.id]?.categoryId,
          isClient: clientIds.has(cp.id),
        } as PartyRow)
      e.name ??= cp.name
      if (r.direction === 'out') {
        e.outCount++
        e.outTotal += r.inv.taxInclusive
      } else {
        e.inCount++
        e.inTotal += r.inv.taxInclusive
      }
      m.set(cp.id, e)
    }
    const f = foldTr(q)
    return [...m.values()]
      .filter((p) => !f || foldTr(`${p.name ?? ''} ${p.id}`).includes(f))
      .sort((a, b) => b.inTotal + b.outTotal - (a.inTotal + a.outTotal))
  }, [rows, db.settings, q, scopeClient])
  const paged = usePaged(parties, 100, `${q}|${scope}`)

  const setParty = (id: string, patch: { name?: string; categoryId?: string | null }) =>
    update((d) => ({
      ...d,
      settings: { ...d.settings, parties: { ...d.settings.parties, [id]: { ...d.settings.parties[id], ...patch } } },
    }))

  const setClientRule = (partyId: string, categoryId: string | undefined) =>
    scopeClient && update((d) => updateClientRules(d, scopeClient.id, (r) => setPartyRule(r, partyId, categoryId)))

  return (
    <div className="page">
      <PageHeader
        title="Cariler"
        subtitle={`${parties.length.toLocaleString('tr-TR')} cari${scopeClient ? ` · ${displayName(scopeClient.name)}` : ''}`}
        actions={
          <span className="rule-scope">
            <span className="rule-scope-label">Kurallar:</span>
            <ClientSwitcher client={scopeClient ? scopeClient.id : 'all'} allLabel="Genel (tüm mükellefler)" onChange={setScope} />
          </span>
        }
      />
      <div className="list-toolbar">
        <div className="search">
          <IconSearch size={15} />
          <input value={q} placeholder="Unvan veya VKN/TCKN ara…" onChange={(e) => setQ(e.target.value)} />
        </div>
        <Pager paged={paged} />
      </div>
      <p className="page-note">
        {scopeClient
          ? 'Bu mükellefin belgelerindeki karşı taraflar. Mükellefe özel cari kuralı, genel varsayılandan ve anahtar kelimelerden önce gelir.'
          : 'Belgelerdeki karşı taraflar. Unvanı düzeltebilir, cariye varsayılan kategori atayabilirsiniz (tüm mükelleflerde o carinin belgelerine uygulanır; mükellefe özel kural önce gelir).'}
      </p>
      <div className="table-wrap table-flat">
        <table className="grid static parties-table">
          <thead>
            <tr>
              <th>Unvan</th>
              <th className="num">Alış</th>
              <th className="num">Alış toplamı</th>
              <th className="num">Satış</th>
              <th className="num">Satış toplamı</th>
              <th>{scopeClient ? 'Bu mükellefte kategori' : 'Varsayılan kategori (genel)'}</th>
            </tr>
          </thead>
          <tbody>
            {paged.slice.map((p) => (
              <tr key={p.id}>
                <td className="cp-edit">
                  {editing?.id === p.id ? (
                    <input
                      autoFocus
                      value={editing.text}
                      onChange={(e) => setEditing({ id: p.id, text: e.target.value })}
                      onBlur={() => {
                        setParty(p.id, { name: editing.text.trim() || undefined })
                        setEditing(null)
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                        if (e.key === 'Escape') setEditing(null)
                      }}
                    />
                  ) : (
                    <button type="button" className="link-btn" onClick={() => setEditing({ id: p.id, text: p.customName ?? p.name ?? '' })}>
                      {displayName(p.customName ?? p.name) || <em className="muted">unvan yok — eklemek için tıklayın</em>}
                    </button>
                  )}
                  {p.customName && <span className="muted small"> (düzeltildi)</span>}
                  <div className="party-id">
                    <button type="button" className="link-btn mono small" onClick={() => onShowParty(p.id, scopeClient?.id)} title="Belgelerini göster">
                      {p.id}
                    </button>
                    {p.isClient && <Badge tone="good">Mükellef</Badge>}
                  </div>
                </td>
                <td className="num">{p.inCount || <span className="dash-zero">—</span>}</td>
                <td className="num">{p.inCount ? money(p.inTotal) : ''}</td>
                <td className="num">{p.outCount || <span className="dash-zero">—</span>}</td>
                <td className="num">{p.outCount ? money(p.outTotal) : ''}</td>
                <td>
                  {scopeClient ? (
                    <select value={clientRules?.[p.id] ?? ''} onChange={(e) => setClientRule(p.id, e.target.value || undefined)}>
                      <option value="">
                        — genel kurala göre ({(p.categoryId && categoryName.get(p.categoryId)) || 'anahtar kelime'})
                      </option>
                      {db.categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <select value={p.categoryId ?? ''} onChange={(e) => setParty(p.id, { categoryId: e.target.value || undefined })}>
                      <option value="">— (anahtar kelimeye göre)</option>
                      {db.categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  )}
                </td>
              </tr>
            ))}
            {!parties.length && (
              <tr>
                <td colSpan={6} className="empty-row">
                  Cari bulunamadı.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <Pager paged={paged} />
    </div>
  )
}
