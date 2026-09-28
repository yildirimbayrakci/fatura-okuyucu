// Sekme çubuğu (koyu çerçeve, sayfanın üstünde; tarayıcı sekmeleri gibi): açık sayfalar ve mükellefler yan yana. Sağ tık menüsü:
// kapat, diğerlerini / sağdakileri / mükellef sekmelerini / hepsini kapat. Sol menü sayfayı
// sekmede açar (açıksa ona geçer); mükellef sekmesi o mükellefin sayfasıdır. "+" (Ctrl+T) mükellef listesini açar: arama,
// sabitlenenler, bu dönem işi olanlar (ClientList). Sekmeler sürüklenerek sıralanır; × / orta tık / Ctrl+W kapatır,
// Ctrl+Tab sıradakine geçer. Açık sekmeler bu bilgisayarda hatırlanır (tabs.ts).

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { openCount, periodOverview } from '../../../core/dashboard'
import type { Row } from '../../../core/report'
import type { Client } from '../../../core/types'
import type { InvoiceFilters } from '../filters'
import { IconGlobe, IconPlus, IconUpload, IconX } from '../icons'
import { tabClient, tabPage, type CloseKind, type PageId, type TabsState } from '../tabs'
import { ClientList } from './ClientList'
import { MenuItem } from './ui'

const DRAG_TYPE = 'application/x-aphos-tab'

export function TabBar({
  state,
  pages,
  rows,
  clients,
  filters,
  onActivate,
  onClose,
  onCloseGroup,
  onMove,
  onPickClient,
  onPickView,
  onManage,
  onTogglePin,
  batch,
  onPickBatch,
  pickerOpen,
  setPickerOpen,
}: {
  state: TabsState
  /** Sayfa sekmelerinin adı ve simgesi (sol menüyle aynı) */
  pages: Record<PageId, { label: string; icon: ReactNode }>
  rows: Row[]
  clients: Client[]
  /** Etkin sekmenin süzgeci (dönem + seçili mükellef, listede işaretlenir) */
  filters: InvoiceFilters
  onActivate: (id: string) => void
  onClose: (id: string) => void
  /** Sağ tık menüsü: birden çok sekmeyi kapatır */
  onCloseGroup: (kind: CloseKind, id: string) => void
  onMove: (id: string, targetId: string) => void
  onPickClient: (id: string) => void
  /** Tüm mükellefler / atanmamış: Belgeler sekmesinde */
  onPickView: (client: 'all' | 'none') => void
  onManage: () => void
  onTogglePin: (id: string) => void
  batch?: { id: string; count: number }
  onPickBatch: (id: string) => void
  pickerOpen: boolean
  setPickerOpen: (open: boolean) => void
}) {
  const overview = useMemo(() => periodOverview(rows, clients, filters.period), [rows, clients, filters.period])
  const byId = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients])
  const stripRef = useRef<HTMLDivElement>(null)
  const pickerRef = useRef<HTMLDivElement>(null)
  const [dragId, setDragId] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  // Sağ tık menüsü: dışına tıklanınca, Esc ile ya da pencere değişince kapanır
  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    const onDown = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) close()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      close()
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('blur', close)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('blur', close)
      window.removeEventListener('resize', close)
    }
  }, [menu])

  // Açılır liste: dışına tıklanınca ya da Esc ile kapanır
  useEffect(() => {
    if (!pickerOpen) return
    const onDown = (e: MouseEvent) => {
      if (!pickerRef.current?.contains(e.target as Node)) setPickerOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      setPickerOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [pickerOpen, setPickerOpen])

  // Etkin sekme görünür alanda kalsın
  useEffect(() => {
    stripRef.current?.querySelector('.ctab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [state.active, state.tabs.length])

  return (
    <div className="client-tabs" role="tablist" aria-label="Sekmeler">
      <div className="ctab-strip" ref={stripRef}>
        {state.tabs.map((t) => {
          const clientId = tabClient(t.id)
          const page = tabPage(t.id)
          const client = clientId ? byId.get(clientId) : undefined
          if (clientId && !client) return null
          const st = clientId ? overview.byClient.get(clientId) : undefined
          const waiting = st ? openCount(st) : 0
          let label: string
          let icon: ReactNode = null
          let title: string
          let extra = ''
          if (client) {
            label = client.name
            title = `${client.name}${st?.total ? ` · ${st.total} belge, ${waiting} işlenmedi${st.ask ? `, ${st.ask} sorulacak` : ''}` : ' · bu dönemde belge yok'}`
            if (t.section.startsWith('portal:')) icon = <IconGlobe size={13} />
          } else {
            const meta = pages[page ?? 'dashboard']
            label = meta.label
            icon = meta.icon
            title = meta.label
            // Belgeler sekmesinin görünümü sekmede de görünsün
            if (page === 'invoices' && t.filters.batch) {
              label = 'Son yükleme'
              icon = <IconUpload size={14} />
              extra = 'ctab-batch'
            } else if (page === 'invoices' && t.filters.client === 'none') label = 'Atanmamış belgeler'
            title = label
          }
          const active = t.id === state.active
          return (
            <div
              key={t.id}
              role="tab"
              aria-selected={active}
              className={`ctab ${client ? 'ctab-client' : 'ctab-page'} ${extra} ${active ? 'active' : ''} ${dragId === t.id ? 'dragging' : ''}`}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(DRAG_TYPE, t.id)
                e.dataTransfer.effectAllowed = 'move'
                setDragId(t.id)
              }}
              onDragOver={(e) => {
                if (!dragId || dragId === t.id) return
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
              }}
              onDrop={(e) => {
                if (!dragId) return
                e.preventDefault()
                e.stopPropagation()
                onMove(dragId, t.id)
                setDragId(null)
              }}
              onDragEnd={() => setDragId(null)}
              onContextMenu={(e) => {
                e.preventDefault()
                setMenu({ id: t.id, x: Math.min(e.clientX, window.innerWidth - 270), y: e.clientY + 2 })
              }}
            >
              <button
                type="button"
                className="ctab-main"
                onClick={() => onActivate(t.id)}
                onMouseDown={(e) => e.button === 1 && e.preventDefault()}
                onAuxClick={(e) => e.button === 1 && onClose(t.id)}
                title={title}
              >
                {st && st.ask > 0 && <span className="ctab-ask" aria-label={`${st.ask} sorulacak`} />}
                {icon}
                <span className="ctab-name">{label}</span>
                {waiting > 0 && <span className="ctab-count">{waiting}</span>}
              </button>
              <button
                type="button"
                className="ctab-close"
                onClick={() => onClose(t.id)}
                aria-label={`${label} sekmesini kapat`}
                title="Kapat (Ctrl+W, orta tık)"
              >
                <IconX size={12} />
              </button>
            </div>
          )
        })}
      </div>
      {menu &&
        (() => {
          const at = state.tabs.findIndex((t) => t.id === menu.id)
          const clientTabs = state.tabs.filter((t) => tabClient(t.id)).length
          const run = (fn: () => void) => () => {
            setMenu(null)
            fn()
          }
          return (
            <div ref={menuRef} className="tab-menu" style={{ left: menu.x, top: menu.y }} role="menu">
              <MenuItem icon={<IconX size={14} />} hint="Ctrl+W" onClick={run(() => onClose(menu.id))}>
                Sekmeyi kapat
              </MenuItem>
              <MenuItem disabled={state.tabs.length < 2} onClick={run(() => onCloseGroup('others', menu.id))}>
                Diğer sekmeleri kapat
              </MenuItem>
              <MenuItem disabled={at < 0 || at === state.tabs.length - 1} onClick={run(() => onCloseGroup('right', menu.id))}>
                Sağdaki sekmeleri kapat
              </MenuItem>
              <MenuItem disabled={!clientTabs} hint={clientTabs ? String(clientTabs) : undefined} onClick={run(() => onCloseGroup('clients', menu.id))}>
                Mükellef sekmelerini kapat
              </MenuItem>
              <div className="menu-sep" />
              <MenuItem hint="Pano kalır" onClick={run(() => onCloseGroup('all', menu.id))}>
                Tüm sekmeleri kapat
              </MenuItem>
            </div>
          )
        })()}
      <div className="ctab-picker" ref={pickerRef}>
        <button
          type="button"
          className={`ctab-add ${pickerOpen ? 'open' : ''}`}
          onClick={() => setPickerOpen(!pickerOpen)}
          title="Mükellef aç (Ctrl+T)"
          aria-label="Mükellef aç"
          aria-expanded={pickerOpen}
        >
          <IconPlus size={16} />
        </button>
        {pickerOpen && (
          <div className="ctab-panel">
            <ClientList
              rows={rows}
              clients={clients}
              filters={filters}
              onPick={(id) => {
                setPickerOpen(false)
                if (id === 'all' || id === 'none') onPickView(id)
                else onPickClient(id)
              }}
              onManage={() => {
                setPickerOpen(false)
                onManage()
              }}
              onTogglePin={onTogglePin}
              batch={batch}
              onPickBatch={(id) => {
                setPickerOpen(false)
                onPickBatch(id)
              }}
              autoFocus
            />
          </div>
        )}
      </div>
    </div>
  )
}
