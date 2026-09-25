// Yüklemeden önce: "Bu belgeler hangi mükellefin?" Muhasebeci bir seferde tek mükellefle çalışır; seçilen mükellef
// fişlere ve VKN'si hiçbir mükellefle eşleşmeyen belgelere atanır, yükleme bitince o mükellefin "Son yükleme"si gösterilir.

import { useMemo, useState } from 'react'
import type { Client } from '../../../core/types'
import { clientMatches } from '../filters'
import { IconSearch } from '../icons'
import { useStore } from '../store'
import { Button, Modal } from './ui'

const MAX_SHOWN = 50

export function ClientPickDialog({
  count,
  recent,
  onPick,
  onCancel,
}: {
  count: number
  /** Son yüklemelerde seçilen mükellefler (en yeni başta) */
  recent: string[]
  /** null: mükellef seçmeden yükle */
  onPick: (clientId: string | null) => void
  onCancel: () => void
}) {
  const { db } = useStore()
  const [query, setQuery] = useState('')
  const sorted = useMemo(() => [...db.settings.clients].sort((a, b) => a.name.localeCompare(b.name, 'tr')), [db.settings.clients])
  const list = useMemo(() => {
    const q = query.trim()
    if (q) return sorted.filter((c) => clientMatches(c, q))
    const recentClients = recent.map((id) => sorted.find((c) => c.id === id)).filter((c): c is Client => !!c)
    return [...recentClients, ...sorted.filter((c) => !recent.includes(c.id))]
  }, [sorted, recent, query])
  const shown = list.slice(0, MAX_SHOWN)
  const recentCount = query.trim() ? 0 : recent.filter((id) => sorted.some((c) => c.id === id)).length

  return (
    <Modal
      title="Bu belgeler hangi mükellefin?"
      onClose={onCancel}
      width={600}
      footer={
        <>
          <Button variant="ghost" onClick={onCancel}>
            Vazgeç
          </Button>
          <Button onClick={() => onPick(null)} title="Faturalar alıcı / satıcı VKN'sine göre kendi mükellefine gider; fişler atanmamış kalır">
            Mükellef seçmeden yükle
          </Button>
        </>
      }
    >
      <div className="pick-dialog">
        <p className="muted small">
          {count.toLocaleString('tr-TR')} dosya yüklenecek. Fişler ve VKN'si hiçbir mükellefle eşleşmeyen belgeler seçtiğiniz mükellefe atanır; faturalar alıcı /
          satıcı VKN'sine göre kendi mükellefine gider.
        </p>
        <div className="search pick-search">
          <IconSearch size={15} />
          <input
            autoFocus
            value={query}
            placeholder="Ara: unvan, VKN, TCKN…"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && shown[0]) onPick(shown[0].id)
            }}
          />
        </div>
        <div className="pick-list" role="listbox" aria-label="Mükellefler">
          {shown.map((c, i) => (
            <button key={c.id} type="button" role="option" aria-selected={false} className="pick-item" onClick={() => onPick(c.id)}>
              <span className="pick-name">
                {c.name}
                {i < recentCount && <span className="pick-recent">son kullanılan</span>}
              </span>
              <span className="mono muted small">{c.taxIds.join(' · ')}</span>
            </button>
          ))}
          {!shown.length && <div className="muted small pad">“{query.trim()}” ile eşleşen mükellef yok.</div>}
        </div>
        {list.length > shown.length && (
          <p className="muted small">+{(list.length - shown.length).toLocaleString('tr-TR')} mükellef daha: aramayı daraltın</p>
        )}
      </div>
    </Modal>
  )
}
