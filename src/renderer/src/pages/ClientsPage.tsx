// Mükellefler: ad, VKN/TCKN'ler (birden fazla olabilir), not; belge ve iş durumu özeti.

import { useMemo, useState } from 'react'
import { newId } from '../../../core/db'
import { idKind, isValidTaxId } from '../../../core/ids'
import { suggestClients } from '../../../core/report'
import type { Client } from '../../../core/types'
import { Badge, Button, Field, Modal, PageHeader } from '../components/ui'
import { monthLabel } from '../format'
import { IconBriefcase, IconEdit, IconPlus, IconTrash, IconX } from '../icons'
import { useStore } from '../store'

interface Draft {
  id?: string
  name: string
  taxIds: string[]
  note: string
}

function ClientForm({ draft, onClose }: { draft: Draft; onClose: () => void }) {
  const { db, update, toast } = useStore()
  const [d, setD] = useState<Draft>(draft)
  const [idInput, setIdInput] = useState('')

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
    update((db) => {
      const clients = d.id
        ? db.settings.clients.map((c) => (c.id === d.id ? { ...c, name, taxIds, note: d.note.trim() || undefined } : c))
        : [...db.settings.clients, { id: newId('m'), name, taxIds, note: d.note.trim() || undefined }]
      return { ...db, settings: { ...db.settings, clients } }
    })
    toast(d.id ? 'Mükellef güncellendi' : `${name} eklendi`, 'success')
    onClose()
  }

  return (
    <Modal
      title={d.id ? 'Mükellefi düzenle' : 'Yeni mükellef'}
      onClose={onClose}
      width={560}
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
        <Field label="Not">
          <textarea className="note" value={d.note} onChange={(e) => setD({ ...d, note: e.target.value })} placeholder="İletişim, entegratör, özel durumlar…" />
        </Field>
      </div>
    </Modal>
  )
}

export function ClientsPage({ onShowClient }: { onShowClient: (clientId: string) => void }) {
  const { db, rows, update, toast } = useStore()
  const [editing, setEditing] = useState<Draft | null>(null)
  const suggestions = useMemo(() => suggestClients(db, 5), [db])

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

  const remove = (c: Client) => {
    const n = stats.get(c.id)?.total ?? 0
    if (!confirm(`"${c.name}" mükelleflerden kaldırılsın mı?${n ? ` ${n} belgesi silinmez, "Atanmamış" olur.` : ''}`)) return
    update((d) => ({ ...d, settings: { ...d.settings, clients: d.settings.clients.filter((x) => x.id !== c.id) } }))
    toast(`${c.name} kaldırıldı`, 'info')
  }

  const clients = [...db.settings.clients].sort((a, b) => a.name.localeCompare(b.name, 'tr'))

  return (
    <div className="page">
      <PageHeader
        title="Mükellefler"
        subtitle={`${clients.length} mükellef`}
        actions={
          <Button variant="primary" icon={<IconPlus />} onClick={() => setEditing({ name: '', taxIds: [], note: '' })}>
            Mükellef ekle
          </Button>
        }
      />

      {suggestions.length > 0 && (
        <div className="banner">
          <IconBriefcase />
          <div className="banner-text">
            <strong>Mükellef olabilir:</strong> hiçbir mükellefle eşleşmeyen belgelerde sık geçen numaralar.
          </div>
          <div className="banner-actions">
            {suggestions.map((s) => (
              <Button key={s.id} size="sm" onClick={() => setEditing({ name: s.name ?? '', taxIds: [s.id], note: '' })}>
                {s.name ?? s.id} <span className="mono muted">({s.id} · {s.count})</span>
              </Button>
            ))}
          </div>
        </div>
      )}

      <div className="table-wrap">
        <table className="grid">
          <thead>
            <tr>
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
            {clients.map((c) => {
              const s = stats.get(c.id)
              const closedCount = Object.keys(c.closed ?? {}).length
              return (
                <tr key={c.id} onClick={() => onShowClient(c.id)} className="clickable">
                  <td>
                    <div className="strong">{c.name}</div>
                    {c.note && <div className="muted small ellipsis">{c.note}</div>}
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
                  <td className="num">{s?.total ?? 0}</td>
                  <td className="num">{s?.open ? <Badge tone="warn">{s.open}</Badge> : <span className="muted">0</span>}</td>
                  <td className="num">{s?.ask ? <Badge tone="out">{s.ask}</Badge> : <span className="muted">0</span>}</td>
                  <td className="nowrap">
                    {s?.last ? monthLabel(s.last) : <span className="muted">—</span>}
                    {closedCount > 0 && <div className="muted small">{closedCount} dönem kapalı</div>}
                  </td>
                  <td className="num nowrap" onClick={(e) => e.stopPropagation()}>
                    <Button size="sm" variant="ghost" icon={<IconEdit size={14} />} onClick={() => setEditing({ id: c.id, name: c.name, taxIds: c.taxIds, note: c.note ?? '' })}>
                      Düzenle
                    </Button>
                    <Button size="sm" variant="ghost" icon={<IconTrash size={14} />} onClick={() => remove(c)} aria-label={`${c.name} kaldır`} />
                  </td>
                </tr>
              )
            })}
            {!clients.length && (
              <tr>
                <td colSpan={7} className="empty-row">
                  Henüz mükellef eklenmedi. Belgeler, alıcı ya da satıcı VKN/TCKN'si bir mükellefle eşleşince otomatik o mükellefe bağlanır.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {editing && <ClientForm draft={editing} onClose={() => setEditing(null)} />}
    </div>
  )
}
