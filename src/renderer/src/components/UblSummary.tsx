// XML faturanın okunur sayfası ("Özet"): kağıt fatura düzeninde taraflar, belge bilgileri, kalemler, vergiler, toplamlar,
// ödeme ve notlar. Veri core/ublView.ts'ten; adlar büyük harfle gelse de olduğu gibi gösterilir (belgenin kendisi).

import { formatRate } from '../../../core/money'
import type { UblView, ViewParty } from '../../../core/ublView'
import { money, scenarioLabel, trDate, typeLabel } from '../format'

function PartyBox({ title, p }: { title: string; p: ViewParty }) {
  return (
    <section className="ubl-party">
      <h4>{title}</h4>
      <div className="ubl-party-name">{p.name ?? '—'}</div>
      {p.ids.map((i) => (
        <div key={`${i.scheme}-${i.value}`} className="ubl-kv">
          <span>{i.scheme || 'No'}</span>
          <span className="mono">{i.value}</span>
        </div>
      ))}
      {p.taxOffice && (
        <div className="ubl-kv">
          <span>Vergi dairesi</span>
          <span>{p.taxOffice}</span>
        </div>
      )}
      {p.address && <div className="ubl-address">{p.address}</div>}
      {(p.phone || p.email || p.web) && <div className="ubl-contact">{[p.phone, p.email, p.web].filter(Boolean).join(' · ')}</div>}
    </section>
  )
}

export function UblSummary({ view: v, fromRecord }: { view: UblView; fromRecord?: boolean }) {
  const cur = v.currency !== 'TRY' ? ` ${v.currency}` : ''
  const m = (n?: number) => (n === undefined ? '' : `${money(n)}${cur}`)
  return (
    <article className="ubl-page">
      <header className="ubl-head">
        <div>
          <div className="ubl-kind">
            {scenarioLabel(v.scenario)} · {typeLabel(v.type)}
          </div>
          <div className="ubl-no mono">{v.no}</div>
        </div>
        <div className="ubl-meta">
          <div className="ubl-kv">
            <span>Tarih</span>
            <span>
              {trDate(v.date)}
              {v.time && ` ${v.time}`}
            </span>
          </div>
          {v.ettn && (
            <div className="ubl-kv">
              <span>ETTN</span>
              <span className="mono small">{v.ettn}</span>
            </div>
          )}
          {v.currency !== 'TRY' && (
            <div className="ubl-kv">
              <span>Para birimi</span>
              <span>
                {v.currency}
                {v.exchangeRate && ` · kur ${formatRate(v.exchangeRate)}`}
              </span>
            </div>
          )}
          {v.references.map((r, i) => (
            <div key={i} className="ubl-kv">
              <span>{r.label}</span>
              <span>{r.value}</span>
            </div>
          ))}
        </div>
      </header>

      <div className="ubl-parties">
        <PartyBox title="Satıcı" p={v.supplier} />
        <PartyBox title="Alıcı" p={v.customer} />
      </div>

      {v.lines.length > 0 && (
        <table className="ubl-lines">
          <thead>
            <tr>
              <th>#</th>
              <th>Mal / hizmet</th>
              <th className="num">Miktar</th>
              <th className="num">Birim fiyat</th>
              <th className="num">İskonto</th>
              <th className="num">KDV</th>
              <th className="num">Tutar</th>
            </tr>
          </thead>
          <tbody>
            {v.lines.map((l, i) => (
              <tr key={i}>
                <td className="muted">{l.no ?? i + 1}</td>
                <td>
                  <div>{l.name}</div>
                  {l.description && <div className="muted small">{l.description}</div>}
                  {l.notes.map((n, j) => (
                    <div key={j} className="muted small">
                      {n}
                    </div>
                  ))}
                </td>
                <td className="num nowrap">
                  {l.quantity !== undefined && `${formatRate(l.quantity)} ${l.unit ?? ''}`}
                </td>
                <td className="num">{m(l.unitPrice)}</td>
                <td className="num">
                  {l.discount ? (
                    <>
                      {m(l.discount)}
                      {l.discountRate !== undefined && <div className="muted small">%{formatRate(l.discountRate)}</div>}
                    </>
                  ) : (
                    ''
                  )}
                </td>
                <td className="num">
                  {l.vatRate !== undefined && `%${formatRate(l.vatRate)}`}
                  {l.vatAmount !== undefined && <div className="muted small">{m(l.vatAmount)}</div>}
                </td>
                <td className="num strong">{m(l.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <div className="ubl-bottom">
        <div className="ubl-bottom-left">
          {v.taxes.length > 0 && (
            <section>
              <h4>Vergiler</h4>
              <table className="ubl-taxes">
                <tbody>
                  {v.taxes.map((t, i) => (
                    <tr key={i}>
                      <td>
                        {t.name}
                        {t.code && <span className="muted small"> ({t.code})</span>}
                        {t.reason && <div className="muted small">{t.reason}</div>}
                      </td>
                      <td className="num muted">{t.rate !== undefined && `%${formatRate(t.rate)}`}</td>
                      <td className="num muted">{t.base !== undefined && m(t.base)}</td>
                      <td className="num">{t.withholding ? `−${m(t.amount)}` : m(t.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
          {v.payment.length > 0 && (
            <section>
              <h4>Ödeme</h4>
              {v.payment.map((p, i) => (
                <div key={i} className="ubl-kv">
                  <span>{p.label}</span>
                  <span className={/IBAN/.test(p.label) ? 'mono small' : undefined}>{/tarih|Vade/i.test(p.label) ? trDate(p.value) : p.value}</span>
                </div>
              ))}
            </section>
          )}
        </div>
        <section className="ubl-totals">
          {v.totals.map((t) => (
            <div key={t.label} className={t.strong ? 'strong' : undefined}>
              <span>{t.label}</span>
              <span>{m(t.value)}</span>
            </div>
          ))}
        </section>
      </div>

      {v.notes.length > 0 && (
        <section className="ubl-notes">
          <h4>Notlar</h4>
          {v.notes.map((n, i) => (
            <p key={i}>{n}</p>
          ))}
        </section>
      )}
      {fromRecord && <p className="muted small">Bu XML UBL-TR fatura değil; görünüm kayıtlı belge bilgilerinden hazırlandı. Tüm içerik için “Kaynak”a bakın.</p>}
    </article>
  )
}
