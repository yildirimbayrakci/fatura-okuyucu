// Fotoğraftan okunan fiş: fotoğraftaki bölge + düzenlenebilir alanlar + onay.

import { useEffect, useMemo, useRef, useState } from 'react'
import { isValidTaxId } from '../../../core/ids'
import { formatRate, parseTrAmount, round2 } from '../../../core/money'
import { bestOfVariants } from '../../../core/receipt/refine'
import { applyReceiptEdit, applyReread } from '../../../core/receipt/toInvoice'
import type { Invoice, PhotoRegion } from '../../../core/types'
import { api } from '../api'
import { money } from '../format'
import { IconCheck, IconPlus, IconRefresh, IconTrash } from '../icons'
import { useStore } from '../store'
import { Button } from './ui'

/** Fotoğraftaki fiş bölgesini (ya da tüm fotoğrafı) çizer. */
export function PhotoCrop({ path, region }: { path: string; region?: PhotoRegion }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [full, setFull] = useState(false)
  const [status, setStatus] = useState<'loading' | 'ok' | 'error'>('loading')

  useEffect(() => {
    let cancelled = false
    setStatus('loading')
    api
      .readFile(path)
      .then((bytes) => createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>])))
      .then((bmp) => {
        const c = ref.current
        if (cancelled || !c) return
        const r = !full && region ? clampRegion(region, bmp.width, bmp.height) : { x: 0, y: 0, w: bmp.width, h: bmp.height }
        const scale = Math.min(1, 1100 / r.w)
        c.width = Math.round(r.w * scale)
        c.height = Math.round(r.h * scale)
        c.getContext('2d')!.drawImage(bmp, r.x, r.y, r.w, r.h, 0, 0, c.width, c.height)
        bmp.close()
        setStatus('ok')
      })
      .catch(() => !cancelled && setStatus('error'))
    return () => {
      cancelled = true
    }
  }, [path, region, full])

  return (
    <div className={`photo-crop preview-${status}`}>
      <canvas ref={ref} onClick={() => region && setFull((f) => !f)} title={region ? (full ? 'Yalnız fişi göster' : 'Tüm fotoğrafı göster') : undefined} />
      {status === 'loading' && <span className="preview-msg">Fotoğraf yükleniyor…</span>}
      {status === 'error' && <span className="preview-msg">Fotoğraf açılamadı (taşınmış olabilir)</span>}
      {region && status === 'ok' && <span className="photo-hint">{full ? 'Tüm fotoğraf · fişe dönmek için tıklayın' : 'Tüm fotoğraf için tıklayın'}</span>}
    </div>
  )
}

function clampRegion(r: PhotoRegion, w: number, h: number): PhotoRegion {
  const x = Math.max(0, r.x)
  const y = Math.max(0, r.y)
  return { x, y, w: Math.max(1, Math.min(w - x, r.w)), h: Math.max(1, Math.min(h - y, r.h)) }
}

const RATES = [20, 10, 1, 0, 18, 8]

export function ReceiptEditor({ inv }: { inv: Invoice }) {
  const { update, toast } = useStore()
  const [rereading, setRereading] = useState(false)
  const initial = useMemo(
    () => ({
      taxId: inv.seller.id,
      date: inv.date,
      time: inv.time ?? '',
      fisNo: inv.receipt?.fisNo ?? '',
      zNo: inv.receipt?.zNo ?? '',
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
    if (inv.receipt?.reviewed && !confirm('Onayladığınız fiş yeniden okunacak; elle düzelttiğiniz alanlar yeni okumayla değişebilir. Devam edilsin mi?')) return
    setRereading(true)
    try {
      const [variants] = await api.ocrRegions(inv.source.file, [region])
      const best = bestOfVariants(variants ?? [], region)
      if (!best) return toast('Yeniden okumada fiş bulunamadı', 'error')
      const before = Math.round((inv.receipt?.confidence ?? 0) * 100)
      const after = Math.round(best.confidence * 100)
      if (after < before && !confirm(`Yeni okumanın güveni daha düşük (%${after}, önceki %${before}). Yine de uygulansın mı?`)) return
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
              time: f.time,
              fisNo: f.fisNo.replace(/\D/g, '') || undefined,
              zNo: f.zNo.replace(/\D/g, '') || undefined,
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
          <input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
        </label>
        <label>
          <span>Saat</span>
          <input value={f.time} placeholder="ss:dd" onChange={(e) => setF({ ...f, time: e.target.value })} />
        </label>
        <label>
          <span>Fiş no</span>
          <input value={f.fisNo} inputMode="numeric" onChange={(e) => setF({ ...f, fisNo: e.target.value })} />
        </label>
        <label>
          <span>Z no</span>
          <input value={f.zNo} inputMode="numeric" onChange={(e) => setF({ ...f, zNo: e.target.value })} />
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
