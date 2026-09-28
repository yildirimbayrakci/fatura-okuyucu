// Fotoğraftan okunan araç satış sözleşmesi: düzenlenebilir alanlar (tarih, belge no, plaka, satış bedeli, satıcı, alıcı) + onay.

import { useEffect, useMemo, useState } from 'react'
import { isValidTaxId } from '../../../core/ids'
import { parseTrAmount } from '../../../core/money'
import type { Invoice } from '../../../core/types'
import { applyVehicleEdit } from '../../../core/vehicle'
import { money } from '../format'
import { IconCheck } from '../icons'
import { useStore } from '../store'
import { DatePicker } from './pickers'
import { Button } from './ui'

const digits = (s: string) => s.replace(/\D/g, '')

export function VehicleEditor({ inv }: { inv: Invoice }) {
  const { update, toast } = useStore()
  const initial = useMemo(
    () => ({
      date: inv.date,
      no: inv.no,
      plate: inv.vehicle?.plate ?? '',
      price: inv.taxInclusive ? money(inv.taxInclusive) : '',
      sellerName: inv.seller.name ?? '',
      sellerId: inv.seller.id,
      buyerName: inv.buyer.name ?? '',
      buyerId: inv.buyer.id,
    }),
    [inv],
  )
  const [f, setF] = useState(initial)
  useEffect(() => setF(initial), [initial])

  const sellerOk = !f.sellerId || isValidTaxId(f.sellerId)
  const buyerOk = !f.buyerId || isValidTaxId(f.buyerId)
  const price = parseTrAmount(f.price) ?? 0
  const reviewed = inv.vehicle?.reviewed

  const save = () => {
    update((d) => ({
      ...d,
      invoices: d.invoices.map((i) =>
        i.key === inv.key
          ? applyVehicleEdit(i, {
              date: f.date,
              no: f.no.trim(),
              plate: f.plate.replace(/\s+/g, ''),
              price,
              seller: { name: f.sellerName.trim(), id: f.sellerId },
              buyer: { name: f.buyerName.trim(), id: f.buyerId },
            })
          : i,
      ),
    }))
    toast('Sözleşme kaydedildi ve onaylandı', 'success')
  }

  const idInput = (value: string, ok: boolean, onChange: (v: string) => void) => (
    <>
      <input className={ok ? '' : 'invalid'} value={value} inputMode="numeric" onChange={(e) => onChange(digits(e.target.value).slice(0, 11))} />
      {!ok && <em className="error-text">kontrol hanesi hatalı</em>}
    </>
  )

  return (
    <section className={`receipt-editor ${reviewed ? 'is-reviewed' : ''}`}>
      <h3>
        Sözleşme bilgileri{' '}
        {reviewed ? (
          <span className="rev-ok">
            <IconCheck size={13} /> onaylandı
          </span>
        ) : (
          <span className="rev-wait">kontrol bekliyor · güven %{Math.round((inv.vehicle?.confidence ?? 0) * 100)}</span>
        )}
      </h3>
      <div className="form-grid form-grid-2">
        <label>
          <span>Tarih</span>
          <DatePicker value={f.date} onChange={(date) => setF({ ...f, date })} />
        </label>
        <label>
          <span>Belge no (damga)</span>
          <input value={f.no} inputMode="numeric" onChange={(e) => setF({ ...f, no: digits(e.target.value) })} />
        </label>
        <label>
          <span>Plaka</span>
          <input value={f.plate} onChange={(e) => setF({ ...f, plate: e.target.value.toLocaleUpperCase('tr-TR') })} />
        </label>
        <label>
          <span>Satış bedeli (TL)</span>
          <input className="num-input" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} />
        </label>
      </div>
      <div className="form-grid party-grid">
        <label>
          <span>Satıcı — ad soyad / unvan</span>
          <input value={f.sellerName} onChange={(e) => setF({ ...f, sellerName: e.target.value })} />
        </label>
        <label>
          <span>Satıcı TCKN / VKN</span>
          {idInput(f.sellerId, sellerOk, (v) => setF({ ...f, sellerId: v }))}
        </label>
        <label>
          <span>Alıcı — ad soyad / unvan</span>
          <input value={f.buyerName} onChange={(e) => setF({ ...f, buyerName: e.target.value })} />
        </label>
        <label>
          <span>Alıcı TCKN / VKN</span>
          {idInput(f.buyerId, buyerOk, (v) => setF({ ...f, buyerId: v }))}
        </label>
      </div>
      <div className="btn-row">
        <Button variant="primary" size="sm" icon={<IconCheck size={14} />} onClick={save} disabled={!sellerOk || !buyerOk || !f.date || price <= 0}>
          {reviewed ? 'Kaydet' : 'Kaydet ve onayla'}
        </Button>
        {JSON.stringify(f) !== JSON.stringify(initial) && (
          <Button size="sm" variant="ghost" onClick={() => setF(initial)}>
            Vazgeç
          </Button>
        )}
      </div>
      {inv.vehicle?.rows && (
        <details className="ocr-rows">
          <summary>Fotoğraftan okunan satırlar</summary>
          <pre>{inv.vehicle.rows.join('\n')}</pre>
        </details>
      )}
    </section>
  )
}
