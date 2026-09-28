import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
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
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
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
  return (
    <div className="dropdown" ref={ref}>
      <button type="button" className={triggerClass} title={title} aria-label={label} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {trigger}
      </button>
      {open && <div className={`dropdown-panel dropdown-${align} ${panelClass}`}>{children(() => setOpen(false))}</div>}
    </div>
  )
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
