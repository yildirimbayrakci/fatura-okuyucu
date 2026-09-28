// Mükellefler: ad, VKN/TCKN'ler (birden fazla olabilir), not; belge ve iş durumu özeti. Excel'den toplu yükleme.

import { useEffect, useMemo, useState } from 'react'
import type { ClientSheet } from '../../../shared/api'
import { cleanRules, setKeywordRule, setPartyRule, withClientRules } from '../../../core/categorize'
import { planClientImport, type ClientImportKind } from '../../../core/clientImport'
import { newId } from '../../../core/db'
import { idKind, isValidTaxId } from '../../../core/ids'
import { displayName } from '../../../core/nameCase'
import { suggestClients } from '../../../core/report'
import type { Client, ClientCategoryRules, PortalAccount } from '../../../core/types'
import { api } from '../api'
import { applyPortalEdits, PortalAccountsEditor, PortalButtons, type PortalEdits } from '../components/PortalAccounts'
import { ask } from '../components/dialogs'
import { Badge, Button, ClientAvatar, Field, Modal, PageHeader, Pager, usePaged } from '../components/ui'
import { clientMatches } from '../filters'
import { monthLabel } from '../format'
import { IconEdit, IconExcel, IconLock, IconPlus, IconSearch, IconStar, IconTrash, IconWarn, IconX } from '../icons'
import { useStore } from '../store'

interface Draft {
  id?: string
  name: string
  taxIds: string[]
  note: string
  portals?: PortalAccount[]
  categoryRules?: ClientCategoryRules
}

/** Mükellefe özel kategori kuralları (yalnız görüntüleme ve silme; eklemek Kategoriler / Cariler sayfasında ya da belgede). */
function ClientRules({ rules, onChange }: { rules: ClientCategoryRules; onChange: (r: ClientCategoryRules | undefined) => void }) {
  const { db, rows } = useStore()
  const catName = (id: string) => db.categories.find((c) => c.id === id)?.name ?? '—'
  const partyName = (id: string) => db.settings.parties[id]?.name || rows.find((r) => r.counterparty.id === id)?.counterparty.name || id
  return (
    <div className="rule-list">
      {Object.entries(rules.parties ?? {}).map(([id, cat]) => (
        <div key={`p-${id}`} className="rule-item">
          <span className="ellipsis">
            Cari: <strong>{partyName(id)}</strong> <span className="mono muted small">{id}</span>
          </span>
          <span>→ {catName(cat)}</span>
          <button type="button" className="icon-btn" onClick={() => onChange(cleanRules(setPartyRule(rules, id, undefined)))} aria-label="Kuralı sil">
            <IconX size={12} />
          </button>
        </div>
      ))}
      {Object.entries(rules.keywords ?? {}).map(([cat, kws]) => (
        <div key={`k-${cat}`} className="rule-item">
          <span className="ellipsis">Anahtar kelime: {kws.join(', ')}</span>
          <span>→ {catName(cat)}</span>
          <button type="button" className="icon-btn" onClick={() => onChange(cleanRules(setKeywordRule(rules, cat, [])))} aria-label="Kuralı sil">
            <IconX size={12} />
          </button>
        </div>
      ))}
    </div>
  )
}

function ClientForm({ draft, onClose }: { draft: Draft; onClose: () => void }) {
  const { db, update, toast } = useStore()
  const [d, setD] = useState<Draft>(draft)
  const [idInput, setIdInput] = useState('')
  const [portalEdits, setPortalEdits] = useState<PortalEdits>({ passwords: {}, removed: [] })

  const owner = (id: string) => db.settings.clients.find((c) => c.id !== d.id && c.taxIds.includes(id))
  const idError = (() => {
    if (!idInput) return ''
    if (idInput.length < 10) return ''
    if (!isValidTaxId(idInput)) return 'Kontrol hanesi geçersiz'
    if (d.taxIds.includes(idInput)) return 'Zaten ekli'
    const o = owner(idInput)
    return o ? `Bu numara "${o.name}" mükellefinde kayıtlı` : ''
  })()
  const canAddId = idInput.length >= 10 && !idError

  const addId = () => {
    if (!canAddId) return
    setD({ ...d, taxIds: [...d.taxIds, idInput] })
    setIdInput('')
  }

  const save = () => {
    const name = d.name.trim()
    const taxIds = canAddId ? [...d.taxIds, idInput] : d.taxIds
    if (!name) return toast('Mükellef adı gerekli', 'error')
    if (!taxIds.length) return toast('En az bir VKN veya TCKN ekleyin', 'error')
    const portals = d.portals?.length ? d.portals : undefined
    update((db) => {
      const clients = d.id
        ? db.settings.clients.map((c) =>
            c.id === d.id ? withClientRules({ ...c, name, taxIds, note: d.note.trim() || undefined, portals }, d.categoryRules) : c,
          )
        : [...db.settings.clients, { id: newId('m'), name, taxIds, note: d.note.trim() || undefined, portals }]
      return { ...db, settings: { ...db.settings, clients } }
    })
    void applyPortalEdits(portalEdits).then((ok) => {
      if (!ok) toast('Portal şifresi kaydedilemedi: bu bilgisayarda şifreli saklama kullanılamıyor', 'error')
    })
    toast(d.id ? 'Mükellef güncellendi' : `${name} eklendi`, 'success')
    onClose()
  }

  return (
    <Modal
      title={d.id ? 'Mükellefi düzenle' : 'Yeni mükellef'}
      onClose={onClose}
      width={680}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Vazgeç
          </Button>
          <Button variant="primary" onClick={save}>
            Kaydet
          </Button>
        </>
      }
    >
      <div className="form-stack">
        <Field label="Ad / unvan">
          <input autoFocus value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} placeholder="ör. ABC İnşaat Ltd. Şti." />
        </Field>
        <Field
          label="VKN / TCKN"
          hint="Şahıs işletmelerinde hem TCKN hem VKN ekleyin; faturalarda hangisi yazıyorsa onunla eşleşir."
        >
          <div className="id-chips">
            {d.taxIds.map((t) => (
              <span key={t} className="id-chip">
                <span className="mono">{t}</span>
                <small>{idKind(t)}</small>
                <button type="button" onClick={() => setD({ ...d, taxIds: d.taxIds.filter((x) => x !== t) })} aria-label={`${t} kaldır`}>
                  <IconX size={12} />
                </button>
              </span>
            ))}
            <input
              className="id-input"
              value={idInput}
              inputMode="numeric"
              placeholder="10 veya 11 hane"
              onChange={(e) => setIdInput(e.target.value.replace(/\D/g, '').slice(0, 11))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  addId()
                }
              }}
            />
            <Button size="sm" icon={<IconPlus size={13} />} disabled={!canAddId} onClick={addId}>
              Ekle
            </Button>
          </div>
          {idError && <span className="error-text">{idError}</span>}
        </Field>
        <Field
          label="Entegratör portalı"
          hint="Portal Aphos içinde açılır; kayıtlı kullanıcı adı ve şifre giriş formuna doldurulur (giriş düğmesine siz basarsınız). İndirdiğiniz XML / ZIP / PDF bu mükellefe aktarılır. Şifre bu bilgisayarda şifreli saklanır, yedeğe girmez."
        >
          <PortalAccountsEditor accounts={d.portals ?? []} onChange={(portals) => setD({ ...d, portals })} edits={portalEdits} onEdits={setPortalEdits} />
        </Field>
        <Field label="Not">
          <textarea className="note" value={d.note} onChange={(e) => setD({ ...d, note: e.target.value })} placeholder="İletişim, entegratör, özel durumlar…" />
        </Field>
        {d.categoryRules && (
          <Field
            label="Kategori kuralları"
            hint="Bu mükellefe özel; genel kurallardan önce uygulanır. Eklemek için Kategoriler ya da Cariler sayfasında “Kurallar” seçicisinden bu mükellefi seçin ya da belgede kategoriyi elle seçip “Evet, kural yap”a basın."
          >
            <ClientRules rules={d.categoryRules} onChange={(categoryRules) => setD({ ...d, categoryRules })} />
          </Field>
        )}
      </div>
    </Modal>
  )
}

const IMPORT_KIND: Record<ClientImportKind, { text: string; tone: string; box: string; boxClass?: string }> = {
  create: { text: 'Yeni', tone: 'good', box: 'yeni', boxClass: 'stat-good' },
  update: { text: 'Güncellenecek', tone: 'in', box: 'güncellenecek' },
  same: { text: 'Değişiklik yok', tone: 'neutral', box: 'değişiklik yok' },
  skip: { text: 'Atlanacak', tone: 'warn', box: 'atlanacak', boxClass: 'stat-warn' },
}

const PAGE_SIZE = 100

/** Excel'den yükleme önizlemesi: hiçbir şey "Uygula"ya basılmadan kaydedilmez. */
function ClientImportDialog({ sheet, onClose }: { sheet: ClientSheet; onClose: () => void }) {
  const { db, update, toast } = useStore()
  const plan = useMemo(() => planClientImport(db.settings.clients, sheet.rows), [db.settings.clients, sheet])
  const { counts } = plan
  const changes = counts.create + counts.update
  // Kutulara tıklayınca yalnız o türdeki satırlar (binlerce satırda atlananları bulmak için)
  const [kind, setKind] = useState<ClientImportKind | 'all'>('all')
  const shown = useMemo(() => (kind === 'all' ? plan.items : plan.items.filter((i) => i.kind === kind)), [plan, kind])
  const paged = usePaged(shown, PAGE_SIZE, kind)

  const apply = () => {
    // Güncel listeyle yeniden hesaplanır (önizleme açıkken değişmiş olabilir)
    update((d) => ({ ...d, settings: { ...d.settings, clients: planClientImport(d.settings.clients, sheet.rows).clients } }))
    const n = (x: number) => x.toLocaleString('tr-TR')
    const parts = [counts.create && `${n(counts.create)} mükellef eklendi`, counts.update && `${n(counts.update)} mükellef güncellendi`]
    toast(parts.filter(Boolean).join(', '), 'success')
    onClose()
  }

  return (
    <Modal
      title="Excel'den mükellef yükleme"
      onClose={onClose}
      width={820}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Vazgeç
          </Button>
          <Button variant="primary" disabled={!changes} onClick={apply}>
            {changes ? `Uygula (${changes})` : 'Uygulanacak değişiklik yok'}
          </Button>
        </>
      }
    >
      <p className="muted small">
        <strong>{sheet.fileName}</strong> · Mükellef TCKN ya da VKN'siyle bulunur: unvanı dosyadakiyle güncellenir, eksik numarası eklenir
        (mevcut numaralar silinmez). Bulunamayanlar yeni mükellef olarak eklenir.
      </p>
      <div className="import-stats">
        {(Object.keys(IMPORT_KIND) as ClientImportKind[]).map((k) => (
          <button
            key={k}
            type="button"
            className={`stat-box stat-filter ${counts[k] ? (IMPORT_KIND[k].boxClass ?? '') : ''} ${kind === k ? 'active' : ''}`}
            disabled={!counts[k]}
            onClick={() => setKind(kind === k ? 'all' : k)}
            title={kind === k ? 'Tümünü göster' : 'Yalnız bunları göster'}
          >
            <strong>{counts[k].toLocaleString('tr-TR')}</strong>
            <span>{IMPORT_KIND[k].box}</span>
          </button>
        ))}
      </div>
      {plan.items.length === 0 ? (
        <p className="muted">Dosyada mükellef satırı bulunamadı. Beklenen sütunlar: Unvan, TCKN, VKN.</p>
      ) : (
        <div className="table-wrap client-import">
          <table className="grid compact">
            <thead>
              <tr>
                <th className="num">Satır</th>
                <th>Mükellef</th>
                <th>VKN / TCKN</th>
                <th>İşlem</th>
              </tr>
            </thead>
            <tbody>
              {paged.slice.map((it) => (
                <tr key={it.line}>
                  <td className="num muted">{it.line}</td>
                  <td>
                    <div className="strong">{it.name || <span className="muted">—</span>}</div>
                    {it.oldName && <div className="muted small">önceki: {it.oldName}</div>}
                  </td>
                  <td>
                    <div className="id-list">
                      {it.ids.map((t) => (
                        <span key={t} className="mono small">
                          {t} <span className="muted">{idKind(t)}</span>
                          {it.addedIds?.includes(t) && <Badge tone="good">eklenecek</Badge>}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td>
                    <Badge tone={IMPORT_KIND[it.kind].tone}>{IMPORT_KIND[it.kind].text}</Badge>
                    {it.notes.map((n) => (
                      <div key={n} className={`small ${it.kind === 'skip' ? 'error-text' : 'muted'}`}>
                        {n}
                      </div>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager paged={paged} />
    </Modal>
  )
}

export function ClientsPage({
  onShowClient,
  editRequest,
}: {
  onShowClient: (clientId: string) => void
  /** Mükellef sekmesindeki "Portal ekle": bu mükellefin formu açılır (her istekte n değişir) */
  editRequest?: { id: string; n: number } | null
}) {
  const { db, rows, update, toast } = useStore()
  const [editing, setEditing] = useState<Draft | null>(null)
  useEffect(() => {
    const c = editRequest && db.settings.clients.find((x) => x.id === editRequest.id)
    if (c) setEditing({ id: c.id, name: c.name, taxIds: c.taxIds, note: c.note ?? '', portals: c.portals, categoryRules: c.categoryRules })
    // yalnız yeni istekte
  }, [editRequest])
  const [sheet, setSheet] = useState<ClientSheet | null>(null)
  const suggestions = useMemo(() => suggestClients(db, 5), [db])

  const pickSheet = async () => {
    try {
      const s = await api.pickClientSheet()
      if (s) setSheet(s)
    } catch (err) {
      toast((err as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'error')
    }
  }

  const stats = useMemo(() => {
    const m = new Map<string, { total: number; open: number; ask: number; last?: string }>()
    for (const r of rows) {
      if (!r.clientId || r.status === 'excluded') continue
      const s = m.get(r.clientId) ?? { total: 0, open: 0, ask: 0 }
      s.total++
      if (r.status !== 'done') s.open++
      if (r.status === 'ask') s.ask++
      if (!s.last || r.period > s.last) s.last = r.period
      m.set(r.clientId, s)
    }
    return m
  }, [rows])

  const remove = async (c: Client) => {
    const n = stats.get(c.id)?.total ?? 0
    const ok = await ask({
      title: 'Mükellefi kaldır',
      message: `"${displayName(c.name)}" mükelleflerden kaldırılsın mı?${n ? `\n${n} belgesi silinmez, "Atanmamış" olur.` : ''}`,
      ok: 'Kaldır',
      danger: true,
    })
    if (!ok) return
    update((d) => ({ ...d, settings: { ...d.settings, clients: d.settings.clients.filter((x) => x.id !== c.id) } }))
    // Portal şifreleri ve oturumları da silinir
    void applyPortalEdits({ passwords: {}, removed: (c.portals ?? []).map((p) => p.id) })
    toast(`${c.name} kaldırıldı`, 'info')
  }

  const togglePin = (id: string) =>
    update((d) => ({
      ...d,
      settings: { ...d.settings, clients: d.settings.clients.map((c) => (c.id === id ? { ...c, pinned: c.pinned ? undefined : true } : c)) },
    }))

  // Sabitlenenler önce, sonra ada göre
  const clients = useMemo(
    () => [...db.settings.clients].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || a.name.localeCompare(b.name, 'tr')),
    [db.settings.clients],
  )
  const [query, setQuery] = useState('')
  const filtered = useMemo(() => clients.filter((c) => clientMatches(c, query)), [clients, query])
  const paged = usePaged(filtered, PAGE_SIZE, query)

  return (
    <div className="page">
      <PageHeader
        title="Mükellefler"
        subtitle={`${clients.length.toLocaleString('tr-TR')} mükellef${query ? ` · ${filtered.length.toLocaleString('tr-TR')} sonuç` : ''}`}
        actions={
          <>
            <Button icon={<IconExcel />} onClick={() => void pickSheet()} title="Sütunlar: Unvan, TCKN, VKN (ilk satır başlık olabilir)">
              Excel'den yükle
            </Button>
            <Button variant="primary" icon={<IconPlus />} onClick={() => setEditing({ name: '', taxIds: [], note: '' })}>
              Mükellef ekle
            </Button>
          </>
        }
      />

      {suggestions.length > 0 && (
        <div className="attention">
          <IconWarn size={15} className="warn-icon" />
          <span className="attention-item">Mükellef olabilir (eşleşmeyen belgelerde sık geçen):</span>
          {suggestions.slice(0, 3).map((s) => (
            <button
              key={s.id}
              type="button"
              className="attention-item attention-link"
              onClick={() => setEditing({ name: s.name ?? '', taxIds: [s.id], note: '' })}
              title={`${s.id} · ${s.count} belge: mükellef olarak ekle`}
            >
              <strong>{s.name ?? s.id}</strong> ({s.count})
            </button>
          ))}
        </div>
      )}

      {clients.length > 0 && (
        <div className="list-toolbar">
          <div className="search">
            <IconSearch size={15} />
            <input value={query} placeholder="Ara: unvan, VKN, TCKN, not…" onChange={(e) => setQuery(e.target.value)} />
            {query && (
              <button type="button" className="icon-btn" onClick={() => setQuery('')} aria-label="Aramayı temizle">
                <IconX size={13} />
              </button>
            )}
          </div>
          <Pager paged={paged} />
        </div>
      )}

      <div className="table-wrap table-flat">
        <table className="grid clients-table">
          <thead>
            <tr>
              <th className="col-pin" aria-label="Sabitlenen" />
              <th>Mükellef</th>
              <th>VKN / TCKN</th>
              <th className="num">Belge</th>
              <th className="num">İşlenmemiş</th>
              <th className="num">Sorulacak</th>
              <th>Son dönem</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {paged.slice.map((c) => {
              const s = stats.get(c.id)
              const closedCount = Object.keys(c.closed ?? {}).length
              return (
                <tr key={c.id} onClick={() => onShowClient(c.id)} className="clickable">
                  <td className="col-pin" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className={`client-pin ${c.pinned ? 'on' : ''}`}
                      onClick={() => togglePin(c.id)}
                      title={c.pinned ? 'Sabitlemeyi kaldır' : 'Listelerin üstüne sabitle'}
                      aria-label={c.pinned ? 'Sabitlemeyi kaldır' : 'Sabitle'}
                    >
                      <IconStar size={14} filled={c.pinned} />
                    </button>
                  </td>
                  <td>
                    <div className="dash-client">
                      <ClientAvatar client={c} size={26} />
                      <div className="dash-client-text">
                        <span className="ellipsis dash-client-name" title={c.name}>
                          {displayName(c.name)}
                        </span>
                        {c.note && <span className="muted small ellipsis clients-note">{c.note}</span>}
                      </div>
                    </div>
                  </td>
                  <td>
                    <div className="id-list">
                      {c.taxIds.map((t) => (
                        <span key={t} className="mono small">
                          {t} <span className="muted">{idKind(t)}</span>
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="num">{s?.total || <span className="dash-zero">—</span>}</td>
                  <td className="num">{s?.open || <span className="dash-zero">—</span>}</td>
                  <td className="num">{s?.ask ? <span className="tone-ask strong">{s.ask}</span> : <span className="dash-zero">—</span>}</td>
                  <td className="nowrap">
                    {s?.last ? monthLabel(s.last) : <span className="muted">—</span>}
                    {closedCount > 0 && (
                      <div className="muted small">
                        <IconLock size={11} /> {closedCount} dönem kapalı
                      </div>
                    )}
                  </td>
                  <td className="num nowrap" onClick={(e) => e.stopPropagation()}>
                    <div className="row-actions">
                      <PortalButtons client={c} />
                      <button
                        type="button"
                        className="icon-btn row-hover"
                        onClick={() =>
                          setEditing({ id: c.id, name: c.name, taxIds: c.taxIds, note: c.note ?? '', portals: c.portals, categoryRules: c.categoryRules })
                        }
                        title="Düzenle"
                        aria-label={`${c.name} düzenle`}
                      >
                        <IconEdit size={15} />
                      </button>
                      <button type="button" className="icon-btn icon-btn-danger row-hover" onClick={() => remove(c)} title="Kaldır" aria-label={`${c.name} kaldır`}>
                        <IconTrash size={15} />
                      </button>
                    </div>
                  </td>
                </tr>
              )
            })}
            {!clients.length && (
              <tr>
                <td colSpan={8} className="empty-row">
                  Henüz mükellef eklenmedi (tek tek ya da “Excel'den yükle” ile toplu eklenebilir). Belgeler, alıcı ya da satıcı VKN/TCKN'si bir mükellefle eşleşince otomatik o mükellefe bağlanır.
                </td>
              </tr>
            )}
            {clients.length > 0 && !filtered.length && (
              <tr>
                <td colSpan={8} className="empty-row">
                  “{query}” aramasına uyan mükellef yok.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <Pager paged={paged} />

      {editing && <ClientForm draft={editing} onClose={() => setEditing(null)} />}
      {sheet && <ClientImportDialog sheet={sheet} onClose={() => setSheet(null)} />}
    </div>
  )
}
