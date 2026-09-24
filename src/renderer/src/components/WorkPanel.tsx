// Belgenin iş bilgileri: mükellef, durum, kayıt dönemi, kategori, soru. Ayrıntı çekmecesi ve işleme modu kullanır.

import { useMemo, type RefObject } from 'react'
import { clientIndex } from '../../../core/categorize'
import type { Row } from '../../../core/report'
import { isReceipt } from '../../../core/receipt/toInvoice'
import type { DocStatus } from '../../../core/types'
import { docMonth, nextOpenPeriod, STATUS_LABEL, STATUS_ORDER } from '../../../core/work'
import { monthLabel } from '../format'
import { IconLock, IconWarn } from '../icons'
import { useStore } from '../store'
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
  const { db, update } = useStore()
  const inv = row.inv
  const ix = useMemo(() => clientIndex(db.settings.clients), [db.settings.clients])
  const client = db.settings.clients.find((c) => c.id === row.clientId)
  // VKN/TCKN ile eşleşen faturada mükellef numaradan gelir; fişte ve eşleşmeyen faturada elle seçilir.
  const idMatched = !isReceipt(inv) && (ix.byTaxId.has(inv.buyer.id) || ix.byTaxId.has(inv.seller.id))
  const locked = row.locked
  const month = docMonth(inv)

  const setStatus = (status: DocStatus) => update((d) => patchRows(d, [row], { status }))
  const categoryValue = row.categorySource === 'manual' ? (row.categoryId ?? '__none') : '__auto'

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
          <input
            type="month"
            value={row.period}
            disabled={locked}
            onChange={(e) => e.target.value && update((d) => patchRows(d, [row], { period: e.target.value === month ? undefined : e.target.value }))}
          />
          {!month ? (
            <span className="field-hint">belge tarihi okunamadı: dönem seçin</span>
          ) : (
            row.period !== month && <span className="field-hint">belge tarihi: {monthLabel(month)}</span>
          )}
        </div>

        <span className="work-label">Kategori</span>
        <div>
          <select
            value={categoryValue}
            disabled={locked}
            onChange={(e) => {
              const v = e.target.value
              update((d) => patchRows(d, [row], { categoryId: v === '__auto' ? undefined : v === '__none' ? null : v }))
            }}
          >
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
              ? 'cari varsayılanı'
              : row.categorySource === 'keyword'
                ? `anahtar kelime: “${row.matchedKeyword}”`
                : row.categorySource === 'manual'
                  ? 'elle seçildi'
                  : 'eşleşme yok'}
          </span>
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
