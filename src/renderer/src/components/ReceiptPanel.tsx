// Fotoğraftan okunan fiş: fotoğraftaki bölge + düzenlenebilir alanlar + onay.

import { useEffect, useMemo, useState } from 'react'
import { isValidTaxId } from '../../../core/ids'
import { formatRate, parseTrAmount, round2 } from '../../../core/money'
import { bestOfVariants } from '../../../core/receipt/refine'
import { applyReceiptEdit, applyReread } from '../../../core/receipt/toInvoice'
import type { Invoice } from '../../../core/types'
import { api } from '../api'
import { money } from '../format'
import { IconCheck, IconPlus, IconRefresh, IconTrash } from '../icons'
import { useStore } from '../store'
import { DatePicker } from './pickers'
import { ask } from './dialogs'
import { Button } from './ui'

const RATES = [20, 10, 1, 0, 18, 8]

export function ReceiptEditor({ inv }: { inv: Invoice }) {
  const { update, toast } = useStore()
  const [rereading, setRereading] = useState(false)
  const initial = useMemo(
    () => ({
      taxId: inv.seller.id,
      date: inv.date,
      fisNo: inv.receipt?.fisNo ?? '',
      lines: inv.vat.length
        ? inv.vat.map((v) => ({ rate: v.rate, gross: money(round2(v.base + v.amount)) }))
        : [{ rate: 20, gross: money(inv.taxInclusive) }],
    }),
    [inv],
  )
  const [f, setF] = useState(initial)
  useEffect(() => setF(initial), [initial])

  // Fiş bölgesini tam çözünürlükten büyük boyutta (gerekirse soluk baskı iyileştirmesiyle) yeniden okur.
  const reread = async () => {
    const region = inv.source.region
    if (!region) return toast('Bu fişin fotoğraftaki yeri bilinmiyor', 'error')
    if (
      inv.receipt?.reviewed &&
      !(await ask({ title: 'Fişi yeniden oku', message: 'Onayladığınız fiş yeniden okunacak; elle düzelttiğiniz alanlar yeni okumayla değişebilir.', ok: 'Yeniden oku' }))
    )
      return
    setRereading(true)
    try {
      const [variants] = await api.ocrRegions(inv.source.file, [region])
      const best = bestOfVariants(variants ?? [], region)
      if (!best) return toast('Yeniden okumada fiş bulunamadı', 'error')
      const before = Math.round((inv.receipt?.confidence ?? 0) * 100)
      const after = Math.round(best.confidence * 100)
      if (
        after < before &&
        !(await ask({ title: 'Daha düşük güven', message: `Yeni okumanın güveni daha düşük (%${after}, önceki %${before}). Yine de uygulansın mı?`, ok: 'Uygula', cancel: 'Eskisi kalsın' }))
      )
        return
      update((d) => ({ ...d, invoices: d.invoices.map((i) => (i.key === inv.key ? applyReread(i, best) : i)) }))
      toast(`Yeniden okundu: güven %${before} → %${after}`, after >= before ? 'success' : 'info')
    } catch (err) {
      toast(`Yeniden okunamadı: ${(err as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}`, 'error')
    } finally {
      setRereading(false)
    }
  }

  const taxOk = !f.taxId || isValidTaxId(f.taxId)
  const total = round2(f.lines.reduce((s, l) => s + (parseTrAmount(l.gross) ?? 0), 0))
  const vatCalc = round2(f.lines.reduce((s, l) => s + ((parseTrAmount(l.gross) ?? 0) * l.rate) / (100 + l.rate), 0))
  const reviewed = inv.receipt?.reviewed

  const save = () => {
    update((d) => ({
      ...d,
      invoices: d.invoices.map((i) =>
        i.key === inv.key
          ? applyReceiptEdit(i, {
              taxId: f.taxId.replace(/\D/g, ''),
              date: f.date,
              fisNo: f.fisNo.replace(/\D/g, '') || undefined,
              vatLines: f.lines.map((l) => ({ rate: l.rate, gross: parseTrAmount(l.gross) ?? 0 })),
            })
          : i,
      ),
    }))
    toast('Fiş kaydedildi ve onaylandı', 'success')
  }

  return (
    <section className={`receipt-editor ${reviewed ? 'is-reviewed' : ''}`}>
      <h3>
        Fiş bilgileri{' '}
        {reviewed ? (
          <span className="rev-ok">
            <IconCheck size={13} /> onaylandı
          </span>
        ) : (
          <span className="rev-wait">kontrol bekliyor · güven %{Math.round((inv.receipt?.confidence ?? 0) * 100)}</span>
        )}
      </h3>
      <div className="form-grid">
        <label>
          <span>VKN / TCKN</span>
          <input
            className={taxOk ? '' : 'invalid'}
            value={f.taxId}
            inputMode="numeric"
            onChange={(e) => setF({ ...f, taxId: e.target.value.replace(/[^\d]/g, '').slice(0, 11) })}
          />
          {!taxOk && <em className="error-text">kontrol hanesi hatalı</em>}
        </label>
        <label>
          <span>Tarih</span>
          <DatePicker value={f.date} onChange={(date) => setF({ ...f, date })} />
        </label>
        <label>
          <span>Fiş no</span>
          <input value={f.fisNo} inputMode="numeric" onChange={(e) => setF({ ...f, fisNo: e.target.value })} />
        </label>
      </div>
      <table className="mini-table vat-edit">
        <thead>
          <tr>
            <th>KDV oranı</th>
            <th className="num">Tutar (KDV dahil)</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {f.lines.map((l, i) => (
            <tr key={i}>
              <td>
                <select
                  value={l.rate}
                  onChange={(e) => setF({ ...f, lines: f.lines.map((x, k) => (k === i ? { ...x, rate: Number(e.target.value) } : x)) })}
                >
                  {RATES.map((r) => (
                    <option key={r} value={r}>
                      %{formatRate(r)}
                    </option>
                  ))}
                </select>
              </td>
              <td className="num">
                <input
                  className="num-input"
                  value={l.gross}
                  onChange={(e) => setF({ ...f, lines: f.lines.map((x, k) => (k === i ? { ...x, gross: e.target.value } : x)) })}
                />
              </td>
              <td>
                {f.lines.length > 1 && (
                  <button type="button" className="icon-btn" onClick={() => setF({ ...f, lines: f.lines.filter((_, k) => k !== i) })} aria-label="Satırı sil">
                    <IconTrash size={14} />
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="editor-foot">
        <button type="button" className="link-btn" onClick={() => setF({ ...f, lines: [...f.lines, { rate: 10, gross: '' }] })}>
          <IconPlus size={13} /> oran ekle
        </button>
        <span className="muted">
          Toplam <strong>{money(total)}</strong> · KDV {money(vatCalc)}
        </span>
      </div>
      <div className="btn-row">
        <Button variant="primary" size="sm" icon={<IconCheck size={14} />} onClick={save} disabled={!taxOk || !f.date || total <= 0}>
          {reviewed ? 'Kaydet' : 'Kaydet ve onayla'}
        </Button>
        {JSON.stringify(f) !== JSON.stringify(initial) && (
          <Button size="sm" variant="ghost" onClick={() => setF(initial)}>
            Vazgeç
          </Button>
        )}
        {inv.source.region && (
          <Button
            size="sm"
            variant="ghost"
            icon={rereading ? <span className="spinner" /> : <IconRefresh size={14} />}
            onClick={reread}
            disabled={rereading}
            title="Fişi fotoğrafın tam çözünürlüğünden büyük boyutta ve soluk baskı iyileştirmesiyle yeniden okur"
          >
            {rereading ? 'Okunuyor…' : 'Yüksek kalitede yeniden oku'}
          </Button>
        )}
      </div>
      {inv.receipt?.rows && (
        <details className="ocr-rows">
          <summary>Fotoğraftan okunan satırlar</summary>
          <pre>{inv.receipt.rows.join('\n')}</pre>
        </details>
      )}
    </section>
  )
}
