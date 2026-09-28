// Belgenin iş bilgileri: mükellef, durum, kayıt dönemi, kategori, soru. Ayrıntı çekmecesi ve işleme modu kullanır.

import { useMemo, useState, type RefObject } from 'react'
import { clientIndex, setPartyRule, updateClientRules } from '../../../core/categorize'
import type { Row } from '../../../core/report'
import { isReceipt } from '../../../core/receipt/toInvoice'
import type { DocStatus } from '../../../core/types'
import { docMonth, nextOpenPeriod, STATUS_LABEL, STATUS_ORDER } from '../../../core/work'
import { monthLabel } from '../format'
import { IconLock, IconWarn, IconX } from '../icons'
import { useStore } from '../store'
import { MonthPicker } from './pickers'
import { Button } from './ui'
import { assignClient, patchRows } from '../workActions'

/** İşleme modundaki kısayol tuşları. */
export const STATUS_KEYS: Record<DocStatus, string> = { new: 'Y', checked: 'K', ask: 'S', done: 'Enter', excluded: 'H' }

export function WorkPanel({
  row,
  showKeys = false,
  questionRef,
}: {
  row: Row
  showKeys?: boolean
  questionRef?: RefObject<HTMLTextAreaElement | null>
}) {
  const { db, rows, update } = useStore()
  const inv = row.inv
  const ix = useMemo(() => clientIndex(db.settings.clients), [db.settings.clients])
  const client = db.settings.clients.find((c) => c.id === row.clientId)
  // VKN/TCKN ile eşleşen faturada mükellef numaradan gelir; fişte ve eşleşmeyen faturada elle seçilir.
  const idMatched = !isReceipt(inv) && (ix.byTaxId.has(inv.buyer.id) || ix.byTaxId.has(inv.seller.id))
  const locked = row.locked
  const month = docMonth(inv)

  const setStatus = (status: DocStatus) => update((d) => patchRows(d, [row], { status }))
  const categoryValue = row.categorySource === 'manual' ? (row.categoryId ?? '__none') : '__auto'

  // Elle kategori seçilince: "bu mükellefte bu cari hep bu kategori olsun" önerisi (mükellefin cari kuralı).
  const partyId = row.counterparty.id
  const [offer, setOffer] = useState<{ rowKey: string; categoryId: string } | null>(null)
  const offerCategory = offer?.rowKey === row.key && row.categorySource === 'manual' && row.categoryId === offer.categoryId
    ? db.categories.find((c) => c.id === offer.categoryId)
    : undefined
  const offerOthers = useMemo(
    () =>
      offerCategory
        ? rows.filter((r) => r.clientId === row.clientId && r.counterparty.id === partyId && r.key !== row.key && r.categorySource !== 'manual' && r.categoryId !== offerCategory.id).length
        : 0,
    [offerCategory, rows, row.clientId, row.key, partyId],
  )
  const clientPartyRule = partyId ? client?.categoryRules?.parties?.[partyId] : undefined

  const setCategory = (v: string) => {
    update((d) => patchRows(d, [row], { categoryId: v === '__auto' ? undefined : v === '__none' ? null : v }))
    const offerable = row.clientId && partyId && v !== '__auto' && v !== '__none' && clientPartyRule !== v
    setOffer(offerable ? { rowKey: row.key, categoryId: v } : null)
  }

  /** Mükellefin cari kuralını yazar; bu belge de elle seçimden kurala döner. */
  const makePartyRule = (categoryId: string | undefined) => {
    const clientId = row.clientId
    if (!clientId || !partyId) return
    update((d) => {
      const next = updateClientRules(d, clientId, (r) => setPartyRule(r, partyId, categoryId))
      return categoryId ? patchRows(next, [row], { categoryId: undefined }) : next
    })
    setOffer(null)
  }
  const partyName = row.counterparty.name || partyId

  return (
    <section className={`work-panel ${locked ? 'is-locked' : ''}`}>
      {locked && (
        <div className="work-locked">
          <IconLock size={14} /> {monthLabel(row.period)} dönemi kapatıldı (beyan edildi). Değiştirmek için dönemi yeniden açın.
        </div>
      )}
      {row.late && (
        <div className="work-late">
          <IconWarn size={14} />
          <span>Bu belge dönem kapatıldıktan sonra geldi.</span>
          <button
            type="button"
            className="link-btn"
            onClick={() => update((d) => patchRows(d, [row], { period: nextOpenPeriod(client, row.period) }, { force: true }))}
          >
            {monthLabel(nextOpenPeriod(client, row.period))} dönemine taşı
          </button>
        </div>
      )}

      <div className="work-grid">
        <span className="work-label">Mükellef</span>
        <div>
          {idMatched ? (
            <span title="Alıcı / satıcı VKN-TCKN'sinden eşleşti">
              <strong>{client?.name}</strong> <span className="muted small">· {row.direction === 'out' ? 'satış' : 'alış'}</span>
            </span>
          ) : (
            <select
              value={row.clientId ?? ''}
              disabled={locked}
              onChange={(e) => update((d) => assignClient(d, [inv.key], e.target.value || undefined))}
              className={row.clientId ? '' : 'needs-value'}
            >
              <option value="">— Atanmamış —</option>
              {db.settings.clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
        </div>

        <span className="work-label">Durum</span>
        <div className="status-buttons" role="group" aria-label="Durum">
          {STATUS_ORDER.map((s) => (
            <button
              key={s}
              type="button"
              disabled={locked}
              className={`status-btn st-${s} ${row.status === s ? 'active' : ''}`}
              onClick={() => setStatus(s)}
              title={showKeys ? `Kısayol: ${STATUS_KEYS[s]}` : undefined}
            >
              {STATUS_LABEL[s]}
              {showKeys && <kbd>{STATUS_KEYS[s] === 'Enter' ? '↵' : STATUS_KEYS[s]}</kbd>}
            </button>
          ))}
        </div>

        <span className="work-label">Dönem</span>
        <div className="work-period">
          <MonthPicker
            value={row.period}
            disabled={locked}
            className={row.period ? '' : 'needs-value'}
            onChange={(ym) => update((d) => patchRows(d, [row], { period: ym === month ? undefined : ym }))}
          />
          {!month ? (
            <span className="field-hint">belge tarihi okunamadı: dönem seçin</span>
          ) : (
            row.period !== month && <span className="field-hint">belge tarihi: {monthLabel(month)}</span>
          )}
        </div>

        <span className="work-label">Kategori</span>
        <div>
          <select value={categoryValue} disabled={locked} onChange={(e) => setCategory(e.target.value)}>
            <option value="__auto">Otomatik ({row.categorySource === 'manual' ? 'kurala göre' : row.categoryName})</option>
            <option value="__none">Kategorisiz</option>
            {db.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <span className="field-hint">
            {row.categorySource === 'party'
              ? row.clientRule
                ? 'bu mükellefin cari kuralı'
                : 'cari varsayılanı (genel)'
              : row.categorySource === 'keyword'
                ? `${row.clientRule ? 'bu mükellefin anahtar kelimesi' : 'anahtar kelime (genel)'}: “${row.matchedKeyword}”`
                : row.categorySource === 'manual'
                  ? 'elle seçildi'
                  : 'eşleşme yok'}
            {clientPartyRule && !locked && (
              <>
                {row.categorySource === 'manual' && ' · bu mükellefte carinin kuralı var'}
                {' · '}
                <button type="button" className="link-btn" onClick={() => makePartyRule(undefined)} title="Bu mükellefte bu cari için yazılmış kural silinir; genel kurallar geçerli olur">
                  cari kuralını kaldır
                </button>
              </>
            )}
          </span>
          {offerCategory && (
            <div className="rule-offer">
              <span>
                Bu mükellefte <strong>{partyName}</strong> belgeleri hep <strong>{offerCategory.name}</strong> olsun mu?
                {offerOthers > 0 && <span className="muted"> ({offerOthers} belge daha bu kategoriye geçer)</span>}
              </span>
              <span className="rule-offer-actions">
                <Button size="sm" variant="primary" onClick={() => makePartyRule(offerCategory.id)}>
                  Evet, kural yap
                </Button>
                <button type="button" className="icon-btn" onClick={() => setOffer(null)} aria-label="Öneriyi kapat" title="Yalnız bu belge">
                  <IconX size={13} />
                </button>
              </span>
            </div>
          )}
        </div>

        {row.status === 'ask' && (
          <>
            <span className="work-label">Soru</span>
            <textarea
              ref={questionRef}
              key={row.key}
              className="note question"
              disabled={locked}
              placeholder="Mükellefe ne sorulacak? (ör. Bu harcama işletmeye mi ait?)"
              defaultValue={row.question ?? ''}
              onBlur={(e) => e.target.value !== (row.question ?? '') && update((d) => patchRows(d, [row], { question: e.target.value || undefined }))}
            />
          </>
        )}
      </div>
    </section>
  )
}
