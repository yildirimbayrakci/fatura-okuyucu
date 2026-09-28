import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Client, DocStatus } from '../../../core/types'
import { STATUS_LABEL } from '../../../core/work'
import { api } from '../api'
import { IconCheck, IconCopy, IconInfo, IconLeft, IconRight, IconWarn, IconX } from '../icons'
import { useStore } from '../store'

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
  size?: 'sm' | 'md'
  icon?: ReactNode
}

export function Button({ variant = 'secondary', size = 'md', icon, children, className = '', ...rest }: BtnProps) {
  return (
    <button type="button" className={`btn btn-${variant} btn-${size} ${className}`} {...rest}>
      {icon}
      {children && <span>{children}</span>}
    </button>
  )
}

export function Badge({ tone = 'neutral', children, title }: { tone?: string; children: ReactNode; title?: string }) {
  return (
    <span className={`badge badge-${tone}`} title={title}>
      {children}
    </span>
  )
}

/** Metni panoya kopyalayan küçük düğme (başka programa aktarım için). */
export function CopyBtn({ text, label }: { text: string; label?: string }) {
  const { toast } = useStore()
  if (!text) return null
  return (
    <button
      type="button"
      className="copy-btn"
      title={`Kopyala: ${text}`}
      aria-label={`${label ?? 'Değeri'} kopyala`}
      onClick={(e) => {
        e.stopPropagation()
        void api.copyText(text).then(() => toast(`Kopyalandı: ${text}`, 'success'))
      }}
    >
      <IconCopy size={13} />
    </button>
  )
}

export function StatusPill({ status }: { status: DocStatus }) {
  return <span className={`status-pill st-${status}`}>{STATUS_LABEL[status]}</span>
}

export function CategoryPill({ name, color, muted }: { name: string; color?: string; muted?: boolean }) {
  return (
    <span className={`cat-pill ${muted ? 'cat-pill-muted' : ''}`}>
      <span className="cat-dot" style={{ background: color ?? '#9ca3af' }} />
      {name}
    </span>
  )
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T
  options: { value: T; label: string }[]
  onChange: (v: T) => void
}) {
  return (
    <div className="segmented" role="tablist">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={o.value === value}
          className={o.value === value ? 'active' : ''}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Modal({
  title,
  children,
  onClose,
  footer,
  width = 560,
}: {
  title: string
  children: ReactNode
  onClose?: () => void
  footer?: ReactNode
  width?: number
}) {
  useEffect(() => {
    if (!onClose) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className="modal" style={{ width }} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          {onClose && (
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Kapat">
              <IconX />
            </button>
          )}
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  )
}

export function Toasts() {
  const { toasts, dismissToast } = useStore()
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`}>
          {t.kind === 'error' ? <IconWarn /> : t.kind === 'success' ? <IconCheck /> : <IconInfo />}
          <span className="toast-text">{t.text}</span>
          {t.action && (
            <button
              type="button"
              className="toast-action"
              onClick={() => {
                t.action!.run()
                dismissToast(t.id)
              }}
            >
              {t.action.label}
            </button>
          )}
          <button type="button" className="icon-btn" onClick={() => dismissToast(t.id)} aria-label="Kapat">
            <IconX size={14} />
          </button>
        </div>
      ))}
    </div>
  )
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="field" role="group" aria-label={label}>
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </div>
  )
}

/**
 * Uzun listeler için sayfalama (binlerce mükellef). resetKey değişince (ör. arama/süzgeç) ilk sayfaya döner;
 * liste kısalırsa sayfa son sayfaya çekilir.
 */
export function usePaged<T>(items: T[], pageSize: number, resetKey: unknown) {
  const [state, setState] = useState({ page: 0, key: resetKey })
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize))
  const page = state.key === resetKey ? Math.min(state.page, pageCount - 1) : 0
  return {
    page,
    pageCount,
    setPage: (p: number) => setState({ page: Math.max(0, Math.min(p, pageCount - 1)), key: resetKey }),
    slice: items.slice(page * pageSize, (page + 1) * pageSize),
    from: items.length ? page * pageSize + 1 : 0,
    to: Math.min(items.length, (page + 1) * pageSize),
    total: items.length,
  }
}

export function Pager({ paged }: { paged: ReturnType<typeof usePaged> }) {
  if (paged.pageCount <= 1) return null
  return (
    <div className="pager">
      <span className="muted small">
        {paged.from.toLocaleString('tr-TR')}–{paged.to.toLocaleString('tr-TR')} / {paged.total.toLocaleString('tr-TR')}
      </span>
      <Button size="sm" variant="ghost" icon={<IconLeft size={14} />} disabled={paged.page === 0} onClick={() => paged.setPage(paged.page - 1)} aria-label="Önceki sayfa" />
      <span className="small">
        Sayfa {paged.page + 1} / {paged.pageCount}
      </span>
      <Button
        size="sm"
        variant="ghost"
        icon={<IconRight size={14} />}
        disabled={paged.page >= paged.pageCount - 1}
        onClick={() => paged.setPage(paged.page + 1)}
        aria-label="Sonraki sayfa"
      />
    </div>
  )
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="page-head">
      <div className="page-head-main">
        <h1>{title}</h1>
        {subtitle && <span className="page-sub">{subtitle}</span>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  )
}

/**
 * Açılır panelin durumu (Dropdown, tarih / ay seçicileri): ref = sarmalayıcı (içine tıklama paneli kapatmaz), panel = açılan kutu.
 * Dışarı tıklama ya da Esc ile kapanır; açılınca panel görünür alana sığdırılır.
 */
export function usePopover() {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (open && panel.current) keepInside(panel.current)
  }, [open])
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open])
  return { open, setOpen, ref, panel }
}

/** Açılır menü / panel: düğmeye tıklayınca açılır; dışarı tıklama ya da Esc ile kapanır. */
export function Dropdown({
  trigger,
  triggerClass = 'btn btn-secondary btn-md',
  title,
  label,
  align = 'left',
  panelClass = '',
  children,
}: {
  trigger: ReactNode
  triggerClass?: string
  title?: string
  label?: string
  align?: 'left' | 'right'
  panelClass?: string
  children: (close: () => void) => ReactNode
}) {
  const { open, setOpen, ref, panel } = usePopover()
  return (
    <div className="dropdown" ref={ref}>
      <button type="button" className={triggerClass} title={title} aria-label={label} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {trigger}
      </button>
      {open && (
        <div ref={panel} className={`dropdown-panel dropdown-${align} ${panelClass}`}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  )
}

/**
 * Üzerine gelince ipucu balonu (yerel title'dan hızlı). Pencere düzeyinde çizilir: taşmayı kesen sütunlarda kesilmez, pencere
 * kenarına sığdırılır. Sarmalayıcı düzeni etkilemez (display: contents); tıklanınca kapanır.
 */
export function Tip({ text, children }: { text: ReactNode; children: ReactNode }) {
  const wrap = useRef<HTMLSpanElement>(null)
  const tip = useRef<HTMLDivElement>(null)
  const timer = useRef<number | undefined>(undefined)
  const [at, setAt] = useState<{ x: number; y: number; above: boolean }>()
  const show = () => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      const el = wrap.current?.firstElementChild
      if (!el) return
      const r = el.getBoundingClientRect()
      const above = r.bottom + 80 > window.innerHeight
      setAt({ x: r.left + r.width / 2, y: above ? r.top - 6 : r.bottom + 6, above })
    }, 300)
  }
  const hide = () => {
    window.clearTimeout(timer.current)
    setAt(undefined)
  }
  useEffect(() => () => window.clearTimeout(timer.current), [])
  useLayoutEffect(() => {
    const el = tip.current
    if (!at || !el) return
    const w = el.offsetWidth
    const left = Math.max(8, Math.min(window.innerWidth - 8 - w, at.x - w / 2))
    el.style.left = `${Math.round(left)}px`
    el.style.top = `${Math.round(at.above ? at.y - el.offsetHeight : at.y)}px`
  }, [at])
  return (
    <span className="tip-wrap" ref={wrap} onMouseEnter={show} onMouseLeave={hide} onMouseDown={hide}>
      {children}
      {at &&
        createPortal(
          <div className="tip" role="tooltip" ref={tip}>
            {text}
          </div>,
          document.body,
        )}
    </span>
  )
}

/** İpucu içeriği: kalın başlık + soluk açıklama satırları (boş satırlar atlanır). */
export function TipText({ title, lines = [] }: { title: ReactNode; lines?: (string | false | null | undefined)[] }) {
  return (
    <>
      <strong>{title}</strong>
      {lines.filter(Boolean).map((l) => (
        <span key={l as string} className="tip-line">
          {l}
        </span>
      ))}
    </>
  )
}

/**
 * Açılan paneli yatayda görünür alana kaydırır: taşmayı kesen en dar ata (ör. belge paneli açıkken daralan liste sütunu) ya da
 * pencere. Aksi halde dar başlıkta alt satıra kayan düğmenin menüsü sol menünün / belge panelinin altında kalır.
 */
function keepInside(el: HTMLElement) {
  el.style.transform = ''
  el.classList.remove('dropdown-up')
  let left = 0
  let right = window.innerWidth
  let top = 0
  let bottom = window.innerHeight
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const s = getComputedStyle(p)
    if (s.overflowX === 'visible' && s.overflowY === 'visible') continue
    const r = p.getBoundingClientRect()
    left = Math.max(left, r.left)
    right = Math.min(right, r.right)
    top = Math.max(top, r.top)
    bottom = Math.min(bottom, r.bottom)
  }
  const gap = 8
  const r = el.getBoundingClientRect()
  let dx = 0
  if (r.right > right - gap) dx = right - gap - r.right
  if (r.left + dx < left + gap) dx = left + gap - r.left
  if (dx) el.style.transform = `translateX(${Math.round(dx)}px)`
  // Altta yer yoksa ve üstte varsa yukarı açılır (ör. belge panelinin altındaki bilgiler)
  const anchor = el.parentElement?.getBoundingClientRect()
  if (anchor && r.bottom > bottom - gap && anchor.top - top > r.height + gap * 2) el.classList.add('dropdown-up')
}

export function MenuItem({
  icon,
  children,
  hint,
  active,
  onClick,
  disabled,
}: {
  icon?: ReactNode
  children: ReactNode
  hint?: ReactNode
  active?: boolean
  onClick: () => void
  disabled?: boolean
}) {
  return (
    <button type="button" className={`menu-item ${active ? 'active' : ''}`} onClick={onClick} disabled={disabled}>
      {icon && <span className="menu-icon">{icon}</span>}
      <span className="menu-label">{children}</span>
      {hint && <span className="menu-hint">{hint}</span>}
    </button>
  )
}

const AVATAR_TONES = 8

/** Unvanın ilk iki kelimesinin baş harfleri (Türkçe büyük harf). */
export function clientInitials(name: string): string {
  const words = name.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean)
  return (words.slice(0, 2).map((w) => w[0]).join('') || '?').toLocaleUpperCase('tr')
}

/** Mükellefe sabit bir renk (kimliğinden; veri değişmez). */
export function avatarTone(id: string): number {
  let h = 0
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return h % AVATAR_TONES
}

/** Mükellefin renkli baş harfleri: kenar çubuğu, bağlam çubuğu, çekmece ve işleme modunda aynı. */
export function ClientAvatar({ client, size = 22 }: { client?: Pick<Client, 'id' | 'name'>; size?: number }) {
  const style = { width: size, height: size, fontSize: Math.round(size * 0.42) }
  if (!client)
    return (
      <span className="avatar avatar-none" style={style} aria-hidden="true">
        ?
      </span>
    )
  return (
    <span className={`avatar av-${avatarTone(client.id)}`} style={style} aria-hidden="true">
      {clientInitials(client.name)}
    </span>
  )
}
