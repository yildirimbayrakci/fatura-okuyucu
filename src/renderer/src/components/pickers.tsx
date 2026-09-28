// Tema renkli ay ve tarih seçicileri (Chromium'un yerel takvimi yerine). Değerler ISO: YYYY-MM ve YYYY-MM-DD, boş = seçilmemiş.

import { useEffect, useState } from 'react'
import { monthLabel, trDate } from '../format'
import { IconCalendar, IconLeft, IconRight } from '../icons'
import { usePopover } from './ui'

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık']
const MONTHS_SHORT = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara']
const DAYS = ['Pt', 'Sa', 'Ça', 'Pe', 'Cu', 'Ct', 'Pz']

const pad = (n: number) => String(n).padStart(2, '0')
const isoOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const todayIso = () => isoOf(new Date())

/** "10.07.2026" / "10/7/2026" / "10-07-2026" → "2026-07-10"; geçersiz tarih null. */
export function parseTrDate(text: string): string | null {
  const m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(text.trim())
  if (!m) return null
  const d = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]))
  return d.getDate() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 ? isoOf(d) : null
}

/** Ay seçici: ‹ yıl › ve 12 ay. */
export function MonthPicker({
  value,
  onChange,
  disabled,
  placeholder = 'Dönem seçin',
  className = '',
}: {
  value: string
  onChange: (ym: string) => void
  disabled?: boolean
  placeholder?: string
  className?: string
}) {
  const pop = usePopover()
  const thisYear = new Date().getFullYear()
  const [year, setYear] = useState(thisYear)
  useEffect(() => {
    if (pop.open) setYear(Number(value.slice(0, 4)) || thisYear)
    // yalnız açılınca: seçili yıl gösterilir
  }, [pop.open])
  const thisMonth = todayIso().slice(0, 7)
  return (
    <div className="dropdown picker" ref={pop.ref}>
      <button
        type="button"
        className={`picker-field ${className}`}
        disabled={disabled}
        aria-expanded={pop.open}
        aria-label="Dönem seç"
        onClick={() => pop.setOpen((o) => !o)}
      >
        <span className={value ? '' : 'muted'}>{value ? monthLabel(value) : placeholder}</span>
        <IconCalendar size={14} />
      </button>
      {pop.open && (
        <div ref={pop.panel} className="dropdown-panel dropdown-left picker-panel">
          <div className="picker-head">
            <button type="button" className="icon-btn" onClick={() => setYear((y) => y - 1)} aria-label="Önceki yıl">
              <IconLeft size={15} />
            </button>
            <strong>{year}</strong>
            <button type="button" className="icon-btn" onClick={() => setYear((y) => y + 1)} aria-label="Sonraki yıl">
              <IconRight size={15} />
            </button>
          </div>
          <div className="picker-months">
            {MONTHS_SHORT.map((m, i) => {
              const ym = `${year}-${pad(i + 1)}`
              return (
                <button
                  key={ym}
                  type="button"
                  className={`picker-cell ${ym === value ? 'active' : ''} ${ym === thisMonth ? 'today' : ''}`}
                  onClick={() => {
                    onChange(ym)
                    pop.setOpen(false)
                  }}
                >
                  {m}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * Tarih: gg.aa.yyyy yazılabilir ya da kutuya tıklayınca açılan takvimden seçilir. Yazılan tarih geçerli olunca hemen işlenir;
 * geçersiz bırakılırsa kutudan çıkınca eski değere döner, boşaltılırsa tarih silinir.
 */
export function DatePicker({ value, onChange, disabled }: { value: string; onChange: (iso: string) => void; disabled?: boolean }) {
  const pop = usePopover()
  const [text, setText] = useState(trDate(value))
  const [view, setView] = useState((value || todayIso()).slice(0, 7))
  useEffect(() => setText(trDate(value)), [value])
  useEffect(() => {
    if (pop.open) setView((value || todayIso()).slice(0, 7))
    // yalnız açılınca: seçili tarihin ayı gösterilir
  }, [pop.open])

  const type = (t: string) => {
    setText(t)
    const iso = parseTrDate(t)
    if (iso) {
      if (iso !== value) onChange(iso)
      setView(iso.slice(0, 7))
    }
  }
  const leave = () => {
    if (!text.trim()) {
      if (value) onChange('')
    } else if (!parseTrDate(text)) setText(trDate(value))
  }
  const pick = (iso: string) => {
    onChange(iso)
    setText(trDate(iso))
    pop.setOpen(false)
  }

  const [y, m] = view.split('-').map(Number)
  const first = new Date(y, m - 1, 1)
  const start = new Date(y, m - 1, 1 - ((first.getDay() + 6) % 7))
  const cells = Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i))
  const shift = (n: number) => {
    const d = new Date(y, m - 1 + n, 1)
    setView(`${d.getFullYear()}-${pad(d.getMonth() + 1)}`)
  }
  const today = todayIso()

  return (
    <div className="dropdown picker" ref={pop.ref}>
      <div className={`picker-field ${disabled ? 'disabled' : ''} ${pop.open ? 'open' : ''}`}>
        <input
          value={text}
          disabled={disabled}
          placeholder="gg.aa.yyyy"
          inputMode="numeric"
          aria-label="Tarih"
          onChange={(e) => type(e.target.value)}
          onClick={() => pop.setOpen(true)}
          onBlur={leave}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              leave()
              pop.setOpen(false)
            } else if (e.key === 'Tab') pop.setOpen(false)
          }}
        />
        <button type="button" className="picker-toggle" disabled={disabled} tabIndex={-1} onClick={() => pop.setOpen((o) => !o)} aria-label="Takvimi aç">
          <IconCalendar size={14} />
        </button>
      </div>
      {pop.open && (
        <div ref={pop.panel} className="dropdown-panel dropdown-left picker-panel">
          <div className="picker-head">
            <button type="button" className="icon-btn" onClick={() => shift(-1)} aria-label="Önceki ay">
              <IconLeft size={15} />
            </button>
            <strong>
              {MONTHS[m - 1]} {y}
            </strong>
            <button type="button" className="icon-btn" onClick={() => shift(1)} aria-label="Sonraki ay">
              <IconRight size={15} />
            </button>
          </div>
          <div className="picker-days">
            {DAYS.map((d) => (
              <span key={d} className="picker-dow">
                {d}
              </span>
            ))}
            {cells.map((d) => {
              const iso = isoOf(d)
              return (
                <button
                  key={iso}
                  type="button"
                  className={`picker-cell ${d.getMonth() !== m - 1 ? 'other' : ''} ${iso === value ? 'active' : ''} ${iso === today ? 'today' : ''}`}
                  onClick={() => pick(iso)}
                >
                  {d.getDate()}
                </button>
              )
            })}
          </div>
          <div className="picker-foot">
            <button type="button" className="link-btn" onClick={() => pick(today)}>
              Bugün
            </button>
            {value && (
              <button type="button" className="link-btn" onClick={() => pick('')}>
                Tarihi sil
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
