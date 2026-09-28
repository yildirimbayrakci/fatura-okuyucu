// Ctrl+K komut paleti: mükellefe git (unvan ya da VKN/TCKN), sayfaya git, sık işlemler. "?" kısayol listesi.

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { foldTr } from '../../../core/text'
import { clientMatches } from '../filters'
import { IconKeyboard, IconSearch } from '../icons'
import { useStore } from '../store'
import { ClientAvatar, Modal } from './ui'

export interface Command {
  id: string
  label: string
  /** Aramada eşleşecek ek kelimeler */
  keywords?: string
  icon?: ReactNode
  hint?: string
  run: () => void
}

type Item = { key: string; label: string; icon?: ReactNode; hint?: string; group: string; run: () => void }

export function CommandPalette({ commands, onPickClient, onClose }: { commands: Command[]; onPickClient: (id: string) => void; onClose: () => void }) {
  const { db } = useStore()
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)

  const items = useMemo<Item[]>(() => {
    const q = foldTr(query.trim())
    const cmds = commands
      .filter((c) => !q || q.split(' ').every((w) => foldTr(`${c.label} ${c.keywords ?? ''}`).includes(w)))
      .map((c) => ({ key: `c:${c.id}`, label: c.label, icon: c.icon, hint: c.hint, group: 'İşlemler', run: c.run }))
    const clients = db.settings.clients
      .filter((c) => clientMatches(c, query))
      .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || a.name.localeCompare(b.name, 'tr'))
      .slice(0, q ? 30 : 8)
      .map((c) => ({
        key: `m:${c.id}`,
        label: c.name,
        icon: <ClientAvatar client={c} size={20} />,
        hint: c.taxIds[0],
        group: 'Mükellefler',
        run: () => onPickClient(c.id),
      }))
    // Arama varken önce mükellefler (en sık kullanım), yokken önce işlemler
    return q ? [...clients, ...cmds] : [...cmds, ...clients]
  }, [query, commands, db.settings.clients, onPickClient])

  useEffect(() => setIndex(0), [query])
  useEffect(() => {
    listRef.current?.querySelector('.palette-item.active')?.scrollIntoView({ block: 'nearest' })
  }, [index])

  const choose = (item?: Item) => {
    if (!item) return
    onClose()
    item.run()
  }

  let lastGroup = ''
  return (
    <div className="modal-backdrop palette-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Komut paleti">
        <div className="palette-search">
          <IconSearch size={16} />
          <input
            autoFocus
            value={query}
            placeholder="Mükellef, sayfa ya da işlem ara…"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setIndex((i) => Math.min(items.length - 1, i + 1))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setIndex((i) => Math.max(0, i - 1))
              } else if (e.key === 'Enter') {
                e.preventDefault()
                choose(items[index])
              } else if (e.key === 'Escape') {
                e.preventDefault()
                onClose()
              }
            }}
            aria-label="Ara"
          />
          <kbd>Esc</kbd>
        </div>
        <div className="palette-list" ref={listRef}>
          {items.map((item, i) => {
            const header = item.group !== lastGroup ? item.group : ''
            lastGroup = item.group
            return (
              <div key={item.key}>
                {header && <div className="palette-group">{header}</div>}
                <button
                  type="button"
                  className={`palette-item ${i === index ? 'active' : ''}`}
                  onMouseEnter={() => setIndex(i)}
                  onClick={() => choose(item)}
                >
                  {item.icon && <span className="menu-icon">{item.icon}</span>}
                  <span className="menu-label">{item.label}</span>
                  {item.hint && <span className="menu-hint mono">{item.hint}</span>}
                </button>
              </div>
            )
          })}
          {!items.length && <div className="menu-note">Sonuç yok</div>}
        </div>
      </div>
    </div>
  )
}

const SHORTCUTS: [string, string][] = [
  ['Ctrl + K', 'Komut paleti: mükellefe git, sayfa, işlem'],
  ['Ctrl + T', 'Mükellef aç (yeni sekme)'],
  ['Ctrl + W', 'Sekmeyi kapat (orta tık da kapatır)'],
  ['Ctrl + Tab', 'Sonraki sekme (Ctrl + Shift + Tab: önceki)'],
  ['Ctrl + 1…9', 'O sıradaki sekmeye geç (9: son sekme)'],
  ['/', 'Belge listesinde aramaya geç'],
  ['↑ / ↓', 'Listede önceki / sonraki belge (ayrıntı açılır)'],
  ['Esc', 'Ayrıntıyı kapat'],
  ['Delete', 'Seçili (işaretli) belgeleri ya da açık belgeyi listeden sil (onay sorulur)'],
  ['Alt + ← / →', 'Önceki / sonraki dönem (portalda: geri / ileri)'],
  ['?', 'Bu liste'],
  ['İşleme modunda 1–9', 'Değeri kopyala'],
  ['İşleme modunda Enter', 'İşlendi, sonraki belge'],
  ['İşleme modunda K / S / H / Y', 'Kontrol edildi / Sorulacak / Hariç / Yeni'],
]

export function ShortcutSheet({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="Klavye kısayolları" onClose={onClose} width={520}>
      <div className="shortcut-list">
        <IconKeyboard size={20} className="muted" />
        <table className="mini-table">
          <tbody>
            {SHORTCUTS.map(([k, v]) => (
              <tr key={k}>
                <td className="nowrap">
                  <kbd>{k}</kbd>
                </td>
                <td>{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Modal>
  )
}
