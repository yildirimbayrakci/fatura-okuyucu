import { useMemo, useState } from 'react'
import { findKeywordMatch, matchTexts, parseKeywords } from '../../../core/categorize'
import { CATEGORY_COLORS, newId } from '../../../core/db'
import { totalsOf } from '../../../core/report'
import type { Category, CategoryDirection } from '../../../core/types'
import { Badge, Button, CategoryPill, Field, PageHeader, Segmented } from '../components/ui'
import { money } from '../format'
import { IconDown, IconPlus, IconTrash, IconUp } from '../icons'
import { useStore } from '../store'

const DIR_LABEL: Record<CategoryDirection, string> = { in: 'Alış', out: 'Satış', both: 'Her ikisi' }

export function CategoriesPage({ onShowInvoices }: { onShowInvoices: (categoryId: string) => void }) {
  const { db, rows, update } = useStore()
  const [selectedId, setSelectedId] = useState<string | null>(db.categories[0]?.id ?? null)
  const selected = db.categories.find((c) => c.id === selectedId)
  const [kwDraft, setKwDraft] = useState<{ id: string; text: string } | null>(null)

  const stats = useMemo(() => {
    const m = new Map<string, { count: number; total: number }>()
    for (const c of db.categories) {
      const t = totalsOf(rows.filter((r) => r.categoryId === c.id))
      m.set(c.id, { count: t.count, total: t.taxInclusive })
    }
    return m
  }, [rows, db.categories])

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

  const remove = (c: Category) => {
    const used = stats.get(c.id)?.count ?? 0
    if (!confirm(`"${c.name}" kategorisi silinsin mi?${used ? ` ${used} fatura kategorisiz kalacak veya başka kurala düşecek.` : ''}`)) return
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

  // Seçili kategorinin anahtar kelimeleri taslakta iken canlı önizleme.
  const draftKeywords = selected && kwDraft?.id === selected.id ? parseKeywords(kwDraft.text) : selected?.keywords
  const preview = useMemo(() => {
    if (!selected || !draftKeywords) return []
    const tmp: Category = { ...selected, keywords: draftKeywords }
    return rows.filter((r) => findKeywordMatch(matchTexts(r.inv, r.counterparty), [tmp], r.direction))
  }, [rows, selected, draftKeywords])

  const uncategorized = useMemo(() => {
    const m = new Map<string, { id: string; name?: string; count: number; total: number; dir: string }>()
    for (const r of rows) {
      if (r.categoryId !== null || /IADE/.test(r.inv.type ?? '')) continue
      const k = r.counterparty.id
      const e = m.get(k) ?? { id: k, name: r.counterparty.name, count: 0, total: 0, dir: r.direction }
      e.count++
      e.total += r.inv.taxInclusive
      m.set(k, e)
    }
    return [...m.values()].sort((a, b) => b.total - a.total)
  }, [rows])

  const assignParty = (partyId: string, categoryId: string) =>
    update((d) => ({
      ...d,
      settings: {
        ...d.settings,
        parties: { ...d.settings.parties, [partyId]: { ...d.settings.parties[partyId], categoryId: categoryId || undefined } },
      },
    }))

  return (
    <div className="page">
      <PageHeader
        title="Kategoriler"
        subtitle="Faturalar; elle seçim → cari varsayılanı → anahtar kelime sırasıyla kategorilenir. Listede üstteki kategori önceliklidir."
        actions={
          <Button variant="primary" icon={<IconPlus />} onClick={add}>
            Yeni kategori
          </Button>
        }
      />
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
              </div>
              <div className="list-item-meta">
                <span>{stats.get(c.id)?.count ?? 0} fatura</span>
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
              <div className="editor-grid">
                <Field label="Kategori adı">
                  <input value={selected.name} onChange={(e) => patch(selected.id, { name: e.target.value })} />
                </Field>
                <Field label="Geçerli olduğu faturalar">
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
                label="Anahtar kelimeler"
                hint="Virgülle veya satır satır ayırın. Karşı taraf unvanında, kalem açıklamalarında ve notta aranır; büyük/küçük harf ve Türkçe karakter farkı gözetilmez (ör. “nakliye” = “NAKLİYE”)."
              >
                <textarea
                  rows={4}
                  value={kwDraft?.id === selected.id ? kwDraft.text : selected.keywords.join(', ')}
                  onChange={(e) => setKwDraft({ id: selected.id, text: e.target.value })}
                  onBlur={() => {
                    if (kwDraft?.id === selected.id) patch(selected.id, { keywords: parseKeywords(kwDraft.text) })
                    setKwDraft(null)
                  }}
                />
              </Field>
              <div className="preview-head">
                <span>
                  Bu anahtar kelimelerle eşleşen: <strong>{preview.length}</strong> fatura
                </span>
                <div className="btn-row">
                  <Button size="sm" onClick={() => onShowInvoices(selected.id)}>
                    Bu kategorideki faturaları göster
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
                    <div key={r.inv.key} className="match-row">
                      <span className="ellipsis">{r.counterparty.name ?? r.counterparty.id}</span>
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
                {preview.length > 12 && <div className="muted small">… ve {preview.length - 12} fatura daha</div>}
              </div>
            </>
          ) : (
            <p className="muted">Düzenlemek için soldan bir kategori seçin.</p>
          )}
        </div>
      </div>

      <div className="panel">
        <h3 className="panel-title">
          Kategorisiz faturalar — cari bazında hızlı atama <span className="muted">({uncategorized.length} cari)</span>
        </h3>
        {uncategorized.length ? (
          <table className="grid compact">
            <thead>
              <tr>
                <th>Karşı taraf</th>
                <th>VKN/TCKN</th>
                <th className="num">Fatura</th>
                <th className="num">Toplam</th>
                <th>Varsayılan kategori ata</th>
              </tr>
            </thead>
            <tbody>
              {uncategorized.map((u) => (
                <tr key={u.id}>
                  <td>{u.name ?? '—'}</td>
                  <td className="mono">{u.id}</td>
                  <td className="num">{u.count}</td>
                  <td className="num">{money(u.total)}</td>
                  <td>
                    <select value="" onChange={(e) => assignParty(u.id, e.target.value)}>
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
        ) : (
          <p className="muted">Tüm faturalar bir kategoriye atanmış.</p>
        )}
      </div>
    </div>
  )
}
