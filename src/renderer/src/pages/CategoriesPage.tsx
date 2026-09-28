import { useMemo, useState } from 'react'
import { cleanRules, findKeywordMatch, matchTexts, parseKeywords, setKeywordRule, setPartyRule, updateClientRules, withClientRules } from '../../../core/categorize'
import { CATEGORY_COLORS, newId } from '../../../core/db'
import { displayName } from '../../../core/nameCase'
import { totalsOf } from '../../../core/report'
import type { Category, CategoryDirection } from '../../../core/types'
import { ClientSwitcher } from '../components/ContextBar'
import { ask } from '../components/dialogs'
import { Badge, Button, CategoryPill, Field, PageHeader, Segmented } from '../components/ui'
import { money } from '../format'
import { IconDown, IconPlus, IconTrash, IconUp } from '../icons'
import { useStore } from '../store'

const DIR_LABEL: Record<CategoryDirection, string> = { in: 'Alış', out: 'Satış', both: 'Her ikisi' }

/**
 * Kategoriler tüm mükelleflerde ortaktır. Kurallar (anahtar kelime, cari varsayılanı) "Genel" ya da bir mükellefe özel
 * yazılır; mükellefin kuralları genel kurallardan önce uygulanır.
 */
export function CategoriesPage({
  onShowInvoices,
  initialScope,
}: {
  onShowInvoices: (categoryId: string, clientId?: string) => void
  /** Açılışta gösterilen kurallar: mükellef id ya da "all" (genel) */
  initialScope: string
}) {
  const { db, rows, update } = useStore()
  const [selectedId, setSelectedId] = useState<string | null>(db.categories[0]?.id ?? null)
  const selected = db.categories.find((c) => c.id === selectedId)
  const [scope, setScope] = useState(initialScope)
  const scopeClient = db.settings.clients.find((c) => c.id === scope)
  const clientKeywords = scopeClient?.categoryRules?.keywords
  /** Anahtar kelime taslağı: kategori + kapsam (genel ya da mükellef) başına. */
  const [kwDraft, setKwDraft] = useState<{ id: string; scope: string; text: string } | null>(null)

  const scopedRows = useMemo(() => (scopeClient ? rows.filter((r) => r.clientId === scopeClient.id) : rows), [rows, scopeClient])

  const stats = useMemo(() => {
    const m = new Map<string, { count: number; total: number }>()
    for (const c of db.categories) {
      const t = totalsOf(scopedRows.filter((r) => r.categoryId === c.id))
      m.set(c.id, { count: t.count, total: t.taxInclusive })
    }
    return m
  }, [scopedRows, db.categories])

  const patch = (id: string, p: Partial<Category>) =>
    update((d) => ({ ...d, categories: d.categories.map((c) => (c.id === id ? { ...c, ...p } : c)) }))

  const add = () => {
    const id = newId('cat')
    update((d) => ({
      ...d,
      categories: [
        ...d.categories,
        { id, name: 'Yeni kategori', direction: 'in', keywords: [], color: CATEGORY_COLORS[d.categories.length % CATEGORY_COLORS.length] },
      ],
    }))
    setSelectedId(id)
  }

  const remove = async (c: Category) => {
    const used = totalsOf(rows.filter((r) => r.categoryId === c.id)).count
    const ok = await ask({
      title: 'Kategoriyi sil',
      message: `"${c.name}" kategorisi tüm mükelleflerden silinsin mi?${used ? `\n${used} belge kategorisiz kalacak veya başka kurala düşecek.` : ''}`,
      ok: 'Sil',
      danger: true,
    })
    if (!ok) return
    const other = (id: string) => id !== c.id
    update((d) => ({
      ...d,
      categories: d.categories.filter((x) => x.id !== c.id),
      invoices: d.invoices.map((i) => {
        const work = i.work && Object.values(i.work).some((w) => w.categoryId === c.id)
          ? Object.fromEntries(Object.entries(i.work).map(([k, w]) => [k, w.categoryId === c.id ? { ...w, categoryId: undefined } : w]))
          : i.work
        return i.categoryId === c.id || work !== i.work ? { ...i, categoryId: i.categoryId === c.id ? undefined : i.categoryId, work } : i
      }),
      settings: {
        ...d.settings,
        parties: Object.fromEntries(
          Object.entries(d.settings.parties).map(([k, v]) => [k, v.categoryId === c.id ? { ...v, categoryId: undefined } : v]),
        ),
        // Mükelleflerin bu kategoriye giden kuralları da silinir
        clients: d.settings.clients.map((cl) => {
          const r = cl.categoryRules
          const uses = r && (Object.values(r.parties ?? {}).includes(c.id) || !!r.keywords?.[c.id])
          return uses ? withClientRules(cl, cleanRules(r, other)) : cl
        }),
      },
    }))
    setSelectedId(null)
  }

  const move = (id: string, delta: number) =>
    update((d) => {
      const list = [...d.categories]
      const i = list.findIndex((c) => c.id === id)
      const j = i + delta
      if (i < 0 || j < 0 || j >= list.length) return d
      ;[list[i], list[j]] = [list[j], list[i]]
      return { ...d, categories: list }
    })

  // Kapsamdaki (genel ya da mükellefin) anahtar kelimeler; taslakta iken canlı önizleme.
  const savedKeywords = selected ? (scopeClient ? (clientKeywords?.[selected.id] ?? []) : selected.keywords) : undefined
  const draftFor = selected && kwDraft?.id === selected.id && kwDraft.scope === scope ? kwDraft : null
  const draftKeywords = draftFor ? parseKeywords(draftFor.text) : savedKeywords
  const saveKeywords = (categoryId: string, keywords: string[]) => {
    if (scopeClient) update((d) => updateClientRules(d, scopeClient.id, (r) => setKeywordRule(r, categoryId, keywords)))
    else patch(categoryId, { keywords })
  }
  const preview = useMemo(() => {
    if (!selected || !draftKeywords) return []
    const tmp: Category = { ...selected, keywords: draftKeywords }
    return scopedRows.filter((r) => findKeywordMatch(matchTexts(r.inv, r.counterparty), [tmp], r.direction))
  }, [scopedRows, selected, draftKeywords])

  const uncategorized = useMemo(() => {
    const m = new Map<string, { id: string; name?: string; count: number; total: number; dir: string }>()
    for (const r of scopedRows) {
      if (r.categoryId !== null || /IADE/.test(r.inv.type ?? '')) continue
      const k = r.counterparty.id
      const e = m.get(k) ?? { id: k, name: r.counterparty.name, count: 0, total: 0, dir: r.direction }
      e.count++
      e.total += r.inv.taxInclusive
      m.set(k, e)
    }
    return [...m.values()].sort((a, b) => b.total - a.total)
  }, [scopedRows])

  const assignParty = (partyId: string, categoryId: string) => {
    if (scopeClient) return update((d) => updateClientRules(d, scopeClient.id, (r) => setPartyRule(r, partyId, categoryId || undefined)))
    update((d) => ({
      ...d,
      settings: {
        ...d.settings,
        parties: { ...d.settings.parties, [partyId]: { ...d.settings.parties[partyId], categoryId: categoryId || undefined } },
      },
    }))
  }

  return (
    <div className="page">
      <PageHeader
        title="Kategoriler"
        subtitle={`${db.categories.length} kategori${scopeClient ? ` · kurallar: ${displayName(scopeClient.name)}` : ''}`}
        actions={
          <>
            <span className="rule-scope">
              <span className="rule-scope-label">Kurallar:</span>
              <ClientSwitcher
                client={scopeClient ? scopeClient.id : 'all'}
                allLabel="Genel (tüm mükellefler)"
                onChange={(id) => {
                  setScope(id)
                  setKwDraft(null)
                }}
              />
            </span>
            <Button variant="primary" icon={<IconPlus />} onClick={add}>
              Yeni kategori
            </Button>
          </>
        }
      />
      <p className="page-note">
        Kategoriler tüm mükelleflerde ortaktır; kurallar genel ya da mükellefe özel yazılır. Sıra: elle seçim → mükellefin cari kuralı → mükellefin
        anahtar kelimesi → genel cari varsayılanı → genel anahtar kelime. Listede üstteki kategori önceliklidir.
      </p>
      <div className="split">
        <div className="panel list-panel">
          {db.categories.map((c, i) => (
            <div
              key={c.id}
              className={`list-item ${c.id === selectedId ? 'active' : ''}`}
              onClick={() => {
                setSelectedId(c.id)
                setKwDraft(null)
              }}
            >
              <div className="list-item-main">
                <CategoryPill name={c.name} color={c.color} />
                <Badge>{DIR_LABEL[c.direction]}</Badge>
                {!!clientKeywords?.[c.id]?.length && (
                  <Badge tone="in" title="Bu mükellefe özel anahtar kelime">
                    {clientKeywords[c.id].length} özel kelime
                  </Badge>
                )}
              </div>
              <div className="list-item-meta">
                <span>{stats.get(c.id)?.count ?? 0} belge</span>
                <span>{money(stats.get(c.id)?.total ?? 0)}</span>
                <span className="order-btns" onClick={(e) => e.stopPropagation()}>
                  <button type="button" className="icon-btn" disabled={i === 0} onClick={() => move(c.id, -1)} aria-label="Yukarı">
                    <IconUp size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    disabled={i === db.categories.length - 1}
                    onClick={() => move(c.id, 1)}
                    aria-label="Aşağı"
                  >
                    <IconDown size={14} />
                  </button>
                </span>
              </div>
            </div>
          ))}
          {!db.categories.length && <p className="muted pad">Henüz kategori yok.</p>}
        </div>

        <div className="panel editor-panel">
          {selected ? (
            <>
              {scopeClient && <p className="muted small">Ad, yön ve renk tüm mükelleflerde ortaktır.</p>}
              <div className="editor-grid">
                <Field label="Kategori adı">
                  <input value={selected.name} onChange={(e) => patch(selected.id, { name: e.target.value })} />
                </Field>
                <Field label="Geçerli olduğu belgeler">
                  <Segmented
                    value={selected.direction}
                    onChange={(direction) => patch(selected.id, { direction })}
                    options={[
                      { value: 'in', label: 'Alış' },
                      { value: 'out', label: 'Satış' },
                      { value: 'both', label: 'Her ikisi' },
                    ]}
                  />
                </Field>
                <Field label="Renk">
                  <div className="swatches">
                    {CATEGORY_COLORS.map((col) => (
                      <button
                        key={col}
                        type="button"
                        className={`swatch ${selected.color === col ? 'active' : ''}`}
                        style={{ background: col }}
                        onClick={() => patch(selected.id, { color: col })}
                        aria-label={col}
                      />
                    ))}
                  </div>
                </Field>
              </div>
              <Field
                label={scopeClient ? `Anahtar kelimeler — yalnız ${scopeClient.name}` : 'Anahtar kelimeler — genel (tüm mükellefler)'}
                hint={
                  scopeClient ? (
                    <>
                      Bu mükellefte genel kurallardan önce denenir; aynı kelime genelde başka kategoriye gidiyorsa bu mükellefte buraya gelir.
                      Genel kelimeler (bu mükellefte de geçerli): {selected.keywords.length ? selected.keywords.join(', ') : '—'}
                    </>
                  ) : (
                    'Virgülle veya satır satır ayırın. Karşı taraf unvanında, kalem açıklamalarında ve notta aranır; büyük/küçük harf ve Türkçe karakter farkı gözetilmez (ör. “nakliye” = “NAKLİYE”).'
                  )
                }
              >
                <textarea
                  rows={4}
                  value={draftFor ? draftFor.text : (savedKeywords ?? []).join(', ')}
                  placeholder={scopeClient ? 'Bu mükellefe özel kelimeler (virgülle ayırın)' : undefined}
                  onChange={(e) => setKwDraft({ id: selected.id, scope, text: e.target.value })}
                  onBlur={() => {
                    if (draftFor) saveKeywords(selected.id, parseKeywords(draftFor.text))
                    setKwDraft(null)
                  }}
                />
              </Field>
              <div className="preview-head">
                <span>
                  Bu anahtar kelimelerle eşleşen: <strong>{preview.length}</strong> belge{scopeClient && ' (bu mükellefte)'}
                </span>
                <div className="btn-row">
                  <Button size="sm" onClick={() => onShowInvoices(selected.id, scopeClient?.id)}>
                    Bu kategorideki belgeleri göster
                  </Button>
                  <Button size="sm" variant="danger" icon={<IconTrash size={14} />} onClick={() => remove(selected)}>
                    Sil
                  </Button>
                </div>
              </div>
              <div className="match-list">
                {preview.slice(0, 12).map((r) => {
                  const assigned = r.categoryId === selected.id
                  return (
                    <div key={r.key} className="match-row">
                      <span className="ellipsis">{displayName(r.counterparty.name) || r.counterparty.id}</span>
                      <span className="muted ellipsis small">{r.inv.itemsText}</span>
                      <span className="num">{money(r.inv.taxInclusive)}</span>
                      {!assigned && (
                        <span className="muted small" title="Daha öncelikli bir kural ya da elle seçim geçerli">
                          → {r.categoryName}
                        </span>
                      )}
                    </div>
                  )
                })}
                {preview.length > 12 && <div className="muted small">… ve {preview.length - 12} belge daha</div>}
              </div>
            </>
          ) : (
            <p className="muted">Düzenlemek için soldan bir kategori seçin.</p>
          )}
        </div>
      </div>

      <div className="panel">
        <h3 className="panel-title">
          Kategorisiz belgeler{' '}
          <span className="muted small">
            cari bazında hızlı atama · {uncategorized.length} cari{scopeClient && ` · yalnız ${displayName(scopeClient.name)}`}
          </span>
        </h3>
        {uncategorized.length ? (
          <div className="table-flat">
          <table className="grid compact static">
            <thead>
              <tr>
                <th>Karşı taraf</th>
                <th className="num">Belge</th>
                <th className="num">Toplam</th>
                <th>{scopeClient ? 'Bu mükellefte kategori ata' : 'Varsayılan kategori ata (genel)'}</th>
              </tr>
            </thead>
            <tbody>
              {uncategorized.map((u) => (
                <tr key={u.id}>
                  <td>
                    <div className="ellipsis">{displayName(u.name) || '—'}</div>
                    <div className="mono muted small">{u.id}</div>
                  </td>
                  <td className="num">{u.count}</td>
                  <td className="num">{money(u.total)}</td>
                  <td>
                    <select value="" disabled={!!scopeClient && !u.id} onChange={(e) => assignParty(u.id, e.target.value)}>
                      <option value="">Seçin…</option>
                      {db.categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        ) : (
          <p className="muted">Tüm belgeler bir kategoriye atanmış.</p>
        )}
      </div>
    </div>
  )
}
