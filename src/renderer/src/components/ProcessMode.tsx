// İşleme modu: belgeleri sırayla, solda belge sağda alanlarla gösterir. Muhasebe programına veri girerken
// alanlar tek tıkla / 1–9 tuşlarıyla kopyalanır; Enter "İşlendi" yapıp sonrakine geçer.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { isSmm, isVehicle } from '../../../core/docTypes'
import { formatRate } from '../../../core/money'
import { findRow } from '../../../core/report'
import { isReceipt } from '../../../core/receipt/toInvoice'
import type { DocStatus } from '../../../core/types'
import { STATUS_LABEL, STATUS_ORDER } from '../../../core/work'
import { api } from '../api'
import { celebrate } from '../blerp'
import { money, monthLabel, plainAmount, scenarioLabel, trDate, typeLabel } from '../format'
import { displayName } from '../../../core/nameCase'
import { IconCheck, IconCopy, IconLeft, IconWarn } from '../icons'
import { useStore } from '../store'
import { patchRows } from '../workActions'
import { DocViewer } from './DocViewer'
import { ReceiptEditor } from './ReceiptPanel'
import { Badge, Button, ClientAvatar, StatusPill } from './ui'
import { VehicleEditor } from './VehiclePanel'
import { WorkPanel } from './WorkPanel'

interface CopyField {
  label: string
  value: string
  shown?: string
}

export function ProcessMode({ queue, start, title, onClose }: { queue: string[]; start: number; title: string; onClose: () => void }) {
  const { db, rows, update, toast } = useStore()
  const byKey = useMemo(() => new Map(rows.map((r) => [r.key, r])), [rows])
  const [idx, setIdx] = useState(Math.min(Math.max(0, start), queue.length))
  const [flash, setFlash] = useState<number | null>(null)
  const questionRef = useRef<HTMLTextAreaElement>(null)
  const [focusQuestion, setFocusQuestion] = useState(false)
  const row = idx < queue.length ? (byKey.get(queue[idx]) ?? findRow(rows, queue[idx])) : undefined
  const finished = idx >= queue.length

  const counts = useMemo(() => {
    const c: Record<DocStatus, number> = { new: 0, checked: 0, ask: 0, done: 0, excluded: 0 }
    for (const k of queue) {
      const r = byKey.get(k) ?? findRow(rows, k)
      if (r) c[r.status]++
    }
    return c
  }, [queue, byKey, rows])

  const fields: CopyField[] = useMemo(() => {
    if (!row) return []
    const inv = row.inv
    const list: CopyField[] = [
      { label: isReceipt(inv) ? 'Fiş no' : 'Belge no', value: inv.no },
      { label: 'Tarih', value: trDate(inv.date) },
      { label: 'Karşı taraf', value: row.counterparty.name ?? '' },
      { label: 'VKN / TCKN', value: row.counterparty.id },
      { label: 'Matrah', value: plainAmount(row.base), shown: money(row.base) },
      { label: 'KDV', value: plainAmount(row.vat), shown: money(row.vat) },
      { label: 'Vergiler dahil', value: plainAmount(inv.taxInclusive), shown: money(inv.taxInclusive) },
      { label: isSmm(inv) ? 'Net tahsilat' : isVehicle(inv) ? 'Satış bedeli' : 'Ödenecek', value: plainAmount(inv.payable), shown: money(inv.payable) },
    ]
    if (inv.vehicle?.plate) list.push({ label: 'Plaka', value: inv.vehicle.plate })
    if (inv.withholding) list.push({ label: isSmm(inv) ? 'KDV tevkifatı' : 'Tevkifat', value: plainAmount(inv.withholding), shown: money(inv.withholding) })
    if (inv.incomeTaxWithholding) list.push({ label: 'G.V. stopajı', value: plainAmount(inv.incomeTaxWithholding), shown: money(inv.incomeTaxWithholding) })
    if (inv.ettn) list.push({ label: 'ETTN', value: inv.ettn })
    return list.filter((f) => f.value).slice(0, 9)
  }, [row])

  const copy = useCallback(
    (text: string, flashIndex?: number) => {
      void api.copyText(text)
      if (flashIndex !== undefined) {
        setFlash(flashIndex)
        setTimeout(() => setFlash((f) => (f === flashIndex ? null : f)), 700)
      }
    },
    [],
  )

  const go = useCallback((n: number) => setIdx((i) => Math.min(queue.length, Math.max(0, i + n))), [queue.length])

  const setStatus = useCallback(
    (status: DocStatus) => {
      if (!row) return false
      if (row.locked) {
        toast('Bu belgenin dönemi kapatılmış; durum değiştirilemez', 'error')
        return false
      }
      update((d) => patchRows(d, [row], { status }))
      return true
    },
    [row, update, toast],
  )

  // Gizli sürpriz (açıksa): liste bu oturumda sonuna kadar işlendi ("Liste bitti" ekranı)
  const wasFinished = useRef(finished)
  useEffect(() => {
    if (finished && !wasFinished.current) celebrate()
    wasFinished.current = finished
  }, [finished])

  useEffect(() => {
    if (focusQuestion && row?.status === 'ask') {
      questionRef.current?.focus()
      setFocusQuestion(false)
    }
  }, [focusQuestion, row?.status])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      const typing = !!t.closest?.('input, textarea, select, [contenteditable="true"]')
      if (e.key === 'Escape') {
        if (typing) t.blur()
        else onClose()
        return
      }
      if (typing || e.ctrlKey || e.altKey || e.metaKey) return
      const k = e.key.toLocaleLowerCase('tr')
      if (e.key === 'ArrowDown' || e.key === 'PageDown') go(1)
      else if (e.key === 'ArrowUp' || e.key === 'PageUp') go(-1)
      else if (e.key === 'Enter') {
        if (finished) return
        setStatus('done')
        go(1)
      } else if (k === 'k') setStatus('checked')
      else if (k === 's') {
        if (setStatus('ask')) setFocusQuestion(true)
      } else if (k === 'h') setStatus('excluded')
      else if (k === 'y') setStatus('new')
      else if (/^[1-9]$/.test(k) && fields[Number(k) - 1]) copy(fields[Number(k) - 1].value, Number(k) - 1)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [go, setStatus, copy, fields, finished, onClose])

  const doneCount = counts.done + counts.excluded
  const progress = queue.length ? Math.round((doneCount / queue.length) * 100) : 0

  return (
    <div className="process" role="dialog" aria-label="İşleme modu">
      <header className="process-bar">
        <Button size="sm" variant="ghost" icon={<IconLeft size={15} />} onClick={onClose}>
          Listeye dön
        </Button>
        <div className="process-title">
          <strong>İşleme modu</strong> <span className="muted">· {title}</span>
        </div>
        <div className="process-progress" title={STATUS_ORDER.map((s) => `${STATUS_LABEL[s]}: ${counts[s]}`).join(' · ')}>
          <span>
            {Math.min(idx + 1, queue.length)} / {queue.length}
          </span>
          <div className="process-meter">
            <div style={{ width: `${progress}%` }} />
          </div>
          <span className="muted small">
            {counts.done} işlendi{counts.ask ? ` · ${counts.ask} sorulacak` : ''}
          </span>
        </div>
        <div className="process-nav">
          <Button size="sm" onClick={() => go(-1)} disabled={idx === 0}>
            ↑ Önceki
          </Button>
          <Button size="sm" onClick={() => go(1)} disabled={finished}>
            Sonraki ↓
          </Button>
        </div>
      </header>

      {finished ? (
        <div className="process-end">
          <IconCheck size={40} />
          <h2>Liste bitti</h2>
          <p className="muted">
            {queue.length} belgeden {counts.done} işlendi, {counts.checked} kontrol edildi, {counts.ask} sorulacak, {counts.new} yeni
            {counts.excluded ? `, ${counts.excluded} hariç` : ''}.
          </p>
          <div className="btn-row center">
            <Button onClick={() => setIdx(0)}>Baştan</Button>
            <Button variant="primary" onClick={onClose}>
              Listeye dön
            </Button>
          </div>
        </div>
      ) : !row ? (
        <div className="process-end">
          <p className="muted">Bu belge artık listede yok (silinmiş ya da başka mükellefe taşınmış olabilir).</p>
          <Button onClick={() => go(1)}>Sonraki</Button>
        </div>
      ) : (
        <div className="process-body">
          <div className="process-doc">
            <DocViewer key={row.inv.key} inv={row.inv} />
          </div>
          <aside className="process-side">
            <div className="process-head">
              {(() => {
                const c = row.clientId ? db.settings.clients.find((x) => x.id === row.clientId) : undefined
                return (
                  <div className="drawer-context">
                    <ClientAvatar client={c} size={22} />
                    <span className="drawer-client">{c ? displayName(c.name) : 'Atanmamış'}</span>
                    <Badge tone={row.direction === 'in' ? 'in' : row.direction === 'out' ? 'out' : 'neutral'}>
                      {row.direction === 'in' ? 'Alış' : row.direction === 'out' ? 'Satış' : 'Yön belirsiz'}
                    </Badge>
                    <span className="drawer-period">{row.period ? monthLabel(row.period) : 'Tarihsiz'}</span>
                    <StatusPill status={row.status} />
                  </div>
                )
              })()}
              <div className="drawer-title">
                <span className="drawer-party ellipsis">{displayName(row.counterparty.name) || row.counterparty.id || '—'}</span>
                <span className="drawer-no">{row.inv.no || '(numarasız)'}</span>
              </div>
              <div className="drawer-badges">
                <Badge>{typeLabel(row.inv.type)}</Badge>
                <Badge>{scenarioLabel(row.inv.scenario)}</Badge>
                {row.inv.currency !== 'TRY' && <Badge tone="warn">{row.inv.currency}</Badge>}
              </div>
            </div>

            {row.inv.issues.some((i) => i.level === 'warn') && (
              <div className="issues issues-warn">
                {row.inv.issues
                  .filter((i) => i.level === 'warn')
                  .map((w, i) => (
                    <div key={i}>
                      <IconWarn size={14} /> {w.msg}
                    </div>
                  ))}
              </div>
            )}

            <section className="copy-fields">
              <h3>
                Kopyala <span className="muted small">tıklayın ya da 1–{fields.length} tuşu</span>
              </h3>
              {fields.map((f, i) => (
                <button key={f.label} type="button" className={`copy-field ${flash === i ? 'flash' : ''}`} onClick={() => copy(f.value, i)} title={`Kopyala: ${f.value}`}>
                  <kbd>{i + 1}</kbd>
                  <span className="cf-label">{f.label}</span>
                  <span className="cf-value">{f.shown ?? f.value}</span>
                  {flash === i ? <IconCheck size={14} /> : <IconCopy size={14} />}
                </button>
              ))}
              {row.inv.vat.length > 0 && (
                <table className="mini-table rate-copy">
                  <thead>
                    <tr>
                      <th>KDV oranı</th>
                      <th className="num">Matrah</th>
                      <th className="num">KDV</th>
                    </tr>
                  </thead>
                  <tbody>
                    {row.inv.vat.map((v) => (
                      <tr key={v.rate}>
                        <td>%{formatRate(v.rate)}</td>
                        <td className="num">
                          <button type="button" className="cell-copy" onClick={() => copy(plainAmount(v.base))} title="Kopyala">
                            {money(v.base)} <IconCopy size={12} />
                          </button>
                        </td>
                        <td className="num">
                          <button type="button" className="cell-copy" onClick={() => copy(plainAmount(v.amount))} title="Kopyala">
                            {money(v.amount)} <IconCopy size={12} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>

            <WorkPanel row={row} showKeys questionRef={questionRef} />

            {isReceipt(row.inv) && <ReceiptEditor inv={row.inv} />}
            {isVehicle(row.inv) && <VehicleEditor inv={row.inv} />}

            <div className="process-keys">
              <kbd>↑</kbd>
              <kbd>↓</kbd> belge · <kbd>↵</kbd> işlendi + sonraki · <kbd>K</kbd> kontrol · <kbd>S</kbd> sorulacak · <kbd>H</kbd> hariç · <kbd>Y</kbd> yeni ·{' '}
              <kbd>1</kbd>–<kbd>9</kbd> kopyala · <kbd>Esc</kbd> çık
            </div>
          </aside>
        </div>
      )}
    </div>
  )
}
