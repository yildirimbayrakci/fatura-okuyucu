import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { isSmm, isVehicle } from '../../../core/docTypes'
import { formatRate } from '../../../core/money'
import type { Row } from '../../../core/report'
import { api } from '../api'
import { monthLabel, money, plainAmount, scenarioLabel, SOURCE_SHORT, trDate, typeLabel } from '../format'
import { displayName } from '../../../core/nameCase'
import { IconExternal, IconFolder, IconInfo, IconLock, IconRight, IconWarn, IconX } from '../icons'
import { useStore } from '../store'
import { DocViewer, ViewerCollapseContext } from './DocViewer'
import { ReceiptEditor } from './ReceiptPanel'
import { VehicleEditor } from './VehiclePanel'
import { Badge, Button, ClientAvatar, CopyBtn, StatusPill } from './ui'
import { WorkPanel } from './WorkPanel'

// Belge paneli: belge üstte, bilgiler altında (her genişlikte); aradaki çizgi sürüklenir. Belge gizlenebilir (görüntüleyici
// çubuğundaki düğme; gizliyken ince şerit geri açar); seçim hatırlanır.

/** Belgenin yüksekliği (panel gövdesinin oranı) */
const DOC_HEIGHT_KEY = 'aphos.drawerDocHeight'
const DOC_HEIGHT_DEFAULT = 0.6
/** Belge açık mı ("0" = daraltılmış) */
const DOC_OPEN_KEY = 'aphos.drawerDocOpen'

function loadDocHeight(): number {
  try {
    const v = Number(localStorage.getItem(DOC_HEIGHT_KEY))
    return v >= 0.2 && v <= 0.85 ? v : DOC_HEIGHT_DEFAULT
  } catch {
    return DOC_HEIGHT_DEFAULT
  }
}

function loadDocOpen(): boolean {
  try {
    return localStorage.getItem(DOC_OPEN_KEY) !== '0'
  } catch {
    return true
  }
}

export function InvoiceDetail({
  row,
  onClose,
  onResizeStart,
  onResetWidth,
}: {
  row: Row
  onClose: () => void
  onResizeStart: (e: ReactPointerEvent) => void
  onResetWidth: () => void
}) {
  const { db, update, toast } = useStore()
  const inv = row.inv
  const rowClient = row.clientId ? db.settings.clients.find((c) => c.id === row.clientId) : undefined
  const [docOpen, setDocOpenState] = useState(loadDocOpen)
  const setDocOpen = (open: boolean) => {
    setDocOpenState(open)
    try {
      localStorage.setItem(DOC_OPEN_KEY, open ? '1' : '0')
    } catch {
      // tarayıcı depolaması kullanılamıyor: yalnız bu oturum için
    }
  }
  const mainRef = useRef<HTMLDivElement>(null)
  const [docHeight, setDocHeight] = useState(loadDocHeight)
  const saveDocHeight = (v: number) => {
    setDocHeight(v)
    try {
      localStorage.setItem(DOC_HEIGHT_KEY, String(v))
    } catch {
      // depolama yok: yalnız bu oturum
    }
  }
  /** Belge ile bilgiler arasındaki çizgi: sürükleyerek belgenin yüksekliği değişir */
  const startDocResize = (e: ReactPointerEvent) => {
    const box = mainRef.current?.getBoundingClientRect()
    if (!box) return
    e.preventDefault()
    const el = e.currentTarget as HTMLElement
    el.setPointerCapture(e.pointerId)
    document.body.classList.add('resizing-v')
    let last = docHeight
    const move = (ev: PointerEvent) => {
      last = Math.min(0.85, Math.max(0.2, (ev.clientY - box.top) / box.height))
      setDocHeight(last)
    }
    const up = () => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      document.body.classList.remove('resizing-v')
      saveDocHeight(last)
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
  }
  const [editingName, setEditingName] = useState(false)
  const [nameDraft, setNameDraft] = useState(row.counterparty.name ?? '')
  const [showRaw, setShowRaw] = useState(false)

  useEffect(() => {
    setEditingName(false)
    setNameDraft(row.counterparty.name ?? '')
    setShowRaw(false)
  }, [inv.key, row.counterparty.name])

  const setInvoice = (patch: Partial<typeof inv>) =>
    update((d) => ({ ...d, invoices: d.invoices.map((i) => (i.key === inv.key ? { ...i, ...patch } : i)) }))

  const saveName = () => {
    const id = row.counterparty.id
    const name = nameDraft.trim()
    update((d) => ({
      ...d,
      settings: { ...d.settings, parties: { ...d.settings.parties, [id]: { ...d.settings.parties[id], name: name || undefined } } },
    }))
    setEditingName(false)
    toast('Unvan bu VKN/TCKN\'li tüm faturalarda güncellendi', 'success')
  }

  const warns = inv.issues.filter((i) => i.level === 'warn')
  const infos = inv.issues.filter((i) => i.level === 'info')
  const isFis = inv.scenario === 'OKCFIS'
  const smm = isSmm(inv)
  const vehicle = isVehicle(inv)

  return (
    <aside className={`drawer ${docOpen ? 'drawer-split' : 'drawer-doc-closed'}`} aria-label="Fatura ayrıntısı">
      <div
        className="drawer-resizer"
        onPointerDown={onResizeStart}
        onDoubleClick={onResetWidth}
        title="Genişliği değiştirmek için sürükleyin (çift tık: varsayılan)"
        role="separator"
        aria-orientation="vertical"
      />
      <div className="drawer-head">
        <div className="drawer-head-main">
          {/* Kimin belgesi: mükellef · alış/satış · kayıt dönemi · durum */}
          <div className="drawer-context">
            <ClientAvatar client={rowClient} size={22} />
            <span className="drawer-client" title={rowClient?.name}>
              {rowClient ? displayName(rowClient.name) : 'Atanmamış'}
            </span>
            <Badge tone={row.direction === 'in' ? 'in' : row.direction === 'out' ? 'out' : 'neutral'}>
              {row.direction === 'in' ? 'Alış' : row.direction === 'out' ? 'Satış' : 'Yön belirsiz'}
            </Badge>
            <span className="drawer-period" title="Kayıt dönemi">
              {row.locked && <IconLock size={12} aria-label="Dönem kapalı" />}
              {row.period ? monthLabel(row.period) : 'Tarihsiz'}
            </span>
            <StatusPill status={row.status} />
          </div>
          <div className="drawer-title">
            <span className="drawer-party ellipsis" title={row.counterparty.name}>
              {displayName(row.counterparty.name) || row.counterparty.id || '—'}
            </span>
            <span className="drawer-no">
              {inv.no || '(numarasız)'} <CopyBtn text={inv.no} label="Belge no" />
            </span>
          </div>
          <div className="drawer-badges">
            <Badge>{typeLabel(inv.type)}</Badge>
            <Badge>{scenarioLabel(inv.scenario)}</Badge>
            <Badge tone={inv.source.kind === 'text' ? 'warn' : 'good'}>{SOURCE_SHORT[inv.source.kind]}</Badge>
          </div>
        </div>
        <div className="drawer-head-right">
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Kapat">
            <IconX />
          </button>
        </div>
      </div>

      <div className="drawer-main" ref={mainRef}>
      {docOpen ? (
        <>
          <div className="drawer-doc" style={{ flexBasis: `${docHeight * 100}%` }}>
            {/* "Belgeyi gizle" görüntüleyici çubuğunda (klasör düğmesinin solunda); gizliyken şerit ya da Kaynak'taki düğme açar */}
            <ViewerCollapseContext.Provider value={() => setDocOpen(false)}>
              <DocViewer inv={inv} />
            </ViewerCollapseContext.Provider>
          </div>
          <div
            className="drawer-hsplit"
            onPointerDown={startDocResize}
            onDoubleClick={() => saveDocHeight(DOC_HEIGHT_DEFAULT)}
            title="Belgenin yüksekliğini değiştirmek için sürükleyin (çift tık: varsayılan)"
            role="separator"
            aria-orientation="horizontal"
          />
        </>
      ) : (
        <button type="button" className="drawer-doc-bar" onClick={() => setDocOpen(true)} title="Belgeyi göster">
          <IconRight size={13} /> Belge gizli <span className="muted">· göstermek için tıklayın</span>
        </button>
      )}
      <div className="drawer-body">
        {/* Fotoğraf yalnız üstteki görüntüleyicide (Fiş / Tüm fotoğraf); burada ikinci kopyası yok */}
        {isFis && <ReceiptEditor inv={inv} />}
        {vehicle && <VehicleEditor inv={inv} />}

        {warns.length > 0 && (
          <div className="issues issues-warn">
            {warns.map((w, i) => (
              <div key={i}>
                <IconWarn size={14} /> {w.msg}
              </div>
            ))}
          </div>
        )}

        <WorkPanel row={row} />

        <section className="kv">
          <div className="kv-row">
            <span>Tarih</span>
            <strong>
              {trDate(inv.date)} <CopyBtn text={trDate(inv.date)} label="Tarih" />
            </strong>
          </div>
          <div className="kv-row">
            <span>Karşı taraf</span>
            <div className="kv-party">
              {editingName ? (
                <div className="inline-edit">
                  <input
                    autoFocus
                    value={nameDraft}
                    onChange={(e) => setNameDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') saveName()
                      if (e.key === 'Escape') setEditingName(false)
                    }}
                  />
                  <Button size="sm" variant="primary" onClick={saveName}>
                    Kaydet
                  </Button>
                </div>
              ) : (
                <span>
                  <button type="button" className="link-btn" title="Unvanı düzelt" onClick={() => setEditingName(true)}>
                    {displayName(row.counterparty.name) || <em className="muted">unvan okunamadı — eklemek için tıklayın</em>}
                  </button>{' '}
                  <CopyBtn text={row.counterparty.name ?? ''} label="Unvan" />
                </span>
              )}
              <span className="mono muted">
                {row.counterparty.id} <CopyBtn text={row.counterparty.id} label="VKN/TCKN" />
              </span>
            </div>
          </div>
          {!isFis && (
            <>
              <div className="kv-row">
                <span>Satıcı</span>
                <span>
                  {displayName(inv.seller.name) || '-'} <span className="mono muted">{inv.seller.id}</span>
                  {inv.seller.id && <CopyBtn text={inv.seller.id} label="Satıcı VKN/TCKN" />}
                </span>
              </div>
              <div className="kv-row">
                <span>Alıcı</span>
                <span>
                  {displayName(inv.buyer.name) || '-'} <span className="mono muted">{inv.buyer.id}</span>
                  {inv.buyer.id && <CopyBtn text={inv.buyer.id} label="Alıcı VKN/TCKN" />}
                </span>
              </div>
            </>
          )}
          {vehicle && (
            <div className="kv-row">
              <span>Plaka</span>
              <span className="mono">
                {inv.vehicle?.plate ?? '-'} {inv.vehicle?.plate && <CopyBtn text={inv.vehicle.plate} label="Plaka" />}
              </span>
            </div>
          )}
          {!isFis && !vehicle && (
            <div className="kv-row">
              <span>ETTN</span>
              <span className="mono small">
                {inv.ettn ?? '-'} {inv.ettn && <CopyBtn text={inv.ettn} label="ETTN" />}
              </span>
            </div>
          )}
          {isFis && inv.receipt && (
            <div className="kv-row">
              <span>Fiş</span>
              <span className="small">
                {[inv.receipt.payment, inv.receipt.deviceSerial && `ÖKC ${inv.receipt.deviceSerial}`, inv.receipt.ekuNo && `EKÜ ${inv.receipt.ekuNo}`]
                  .filter(Boolean)
                  .join(' · ') || '-'}
              </span>
            </div>
          )}
        </section>

        <section>
          <h3>Tutarlar {inv.currency !== 'TRY' && <Badge tone="warn">{inv.currency}</Badge>}</h3>
          <table className="mini-table">
            <thead>
              <tr>
                <th>KDV oranı</th>
                <th className="num">Matrah</th>
                <th className="num">KDV</th>
              </tr>
            </thead>
            <tbody>
              {inv.vat.map((v) => (
                <tr key={v.rate}>
                  <td>
                    %{formatRate(v.rate)}
                    {v.derived && <span className="muted" title="Matrah belgede ayrı yazmadığı için KDV'den hesaplandı"> *</span>}
                  </td>
                  <td className="num">
                    {money(v.base)} <CopyBtn text={plainAmount(v.base)} label="Matrah" />
                  </td>
                  <td className="num">
                    {money(v.amount)} <CopyBtn text={plainAmount(v.amount)} label="KDV" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="totals">
            <div>
              <span>{smm ? 'Brüt ücret' : vehicle ? 'Satış bedeli' : 'Mal / hizmet tutarı'}</span>
              <span>
                {money(inv.lineTotal)} <CopyBtn text={plainAmount(inv.lineTotal)} label={smm ? 'Brüt ücret' : 'Mal / hizmet tutarı'} />
              </span>
            </div>
            {!!inv.discountTotal && (
              <div>
                <span>İskonto</span>
                <span>
                  -{money(inv.discountTotal)} <CopyBtn text={plainAmount(inv.discountTotal)} label="İskonto" />
                </span>
              </div>
            )}
            <div>
              <span>KDV toplamı</span>
              <span>
                {money(row.vat)} <CopyBtn text={plainAmount(row.vat)} label="KDV toplamı" />
              </span>
            </div>
            {!!inv.otherTaxes && (
              <div>
                <span>Diğer vergiler</span>
                <span>
                  {money(inv.otherTaxes)} <CopyBtn text={plainAmount(inv.otherTaxes)} label="Diğer vergiler" />
                </span>
              </div>
            )}
            <div className="strong">
              <span>Vergiler dahil</span>
              <span>
                {money(inv.taxInclusive)} <CopyBtn text={plainAmount(inv.taxInclusive)} label="Vergiler dahil" />
              </span>
            </div>
            {!!inv.withholding && (
              <div>
                <span>{smm ? 'KDV tevkifatı' : 'Tevkifat'}</span>
                <span>
                  -{money(inv.withholding)} <CopyBtn text={plainAmount(inv.withholding)} label="Tevkifat" />
                </span>
              </div>
            )}
            {!!inv.incomeTaxWithholding && (
              <div>
                <span>G.V. stopajı</span>
                <span>
                  -{money(inv.incomeTaxWithholding)} <CopyBtn text={plainAmount(inv.incomeTaxWithholding)} label="Stopaj" />
                </span>
              </div>
            )}
            {!!inv.rounding && (
              <div>
                <span>Yuvarlama</span>
                <span>
                  -{money(inv.rounding)} <CopyBtn text={plainAmount(inv.rounding)} label="Yuvarlama" />
                </span>
              </div>
            )}
            <div className="strong big">
              <span>{smm ? 'Net tahsilat' : vehicle ? 'Satış bedeli (KDV yok)' : 'Ödenecek'}</span>
              <span>
                {money(inv.payable)} <CopyBtn text={plainAmount(inv.payable)} label="Ödenecek" />
              </span>
            </div>
          </div>
        </section>

        {(inv.lines?.length || inv.itemsText) && (
          <section>
            <h3>Kalemler</h3>
            {inv.lines?.length ? (
              <table className="mini-table">
                <thead>
                  <tr>
                    <th>Açıklama</th>
                    <th className="num">Miktar</th>
                    <th className="num">Tutar</th>
                    <th className="num">KDV</th>
                  </tr>
                </thead>
                <tbody>
                  {inv.lines.map((l, i) => (
                    <tr key={i}>
                      <td>{l.name}</td>
                      <td className="num">{l.quantity ?? ''}</td>
                      <td className="num">{money(l.amount)}</td>
                      <td className="num">{l.vatRate !== undefined ? `%${formatRate(l.vatRate)}` : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="items-text">{inv.itemsText}</p>
            )}
          </section>
        )}

        <section>
          <h3>Not</h3>
          <textarea
            className="note"
            placeholder="Bu faturaya not ekleyin (anahtar kelime eşleşmesinde de kullanılır)"
            defaultValue={inv.note ?? ''}
            key={inv.key}
            onBlur={(e) => e.target.value !== (inv.note ?? '') && setInvoice({ note: e.target.value || undefined })}
          />
        </section>

        {infos.length > 0 && (
          <div className="issues issues-info">
            {infos.map((w, i) => (
              <div key={i}>
                <IconInfo size={14} /> {w.msg}
              </div>
            ))}
          </div>
        )}

        <section>
          <h3>Kaynak</h3>
          <div className="source-line" title={inv.source.file}>
            {inv.source.fileName}
            {inv.source.entry && <span className="muted"> › {inv.source.entry}</span>}
            {inv.source.pages && <span className="muted"> · sayfa {inv.source.pages.join(', ')}</span>}
          </div>
          {inv.source.stored && (
            <div className="muted small source-stored" title={inv.source.file}>
              Belgeler klasöründe: <span className="mono">{inv.source.stored.rel}</span>
              {inv.source.stored.original && <> · ilk geldiği yer: {inv.source.stored.original}</>}
            </div>
          )}
          <div className="btn-row">
            {!docOpen && (
              <Button size="sm" variant="primary" onClick={() => setDocOpen(true)}>
                Belgeyi göster
              </Button>
            )}
            <Button size="sm" icon={<IconExternal size={14} />} onClick={() => api.openPath(inv.source.file)}>
              Harici programda aç
            </Button>
            <Button size="sm" icon={<IconFolder size={14} />} onClick={() => api.showInFolder(inv.source.file)}>
              Klasörde göster
            </Button>
            {inv.qrRaw && (
              <Button size="sm" variant="ghost" onClick={() => setShowRaw((v) => !v)}>
                {showRaw ? 'Karekodu gizle' : 'Karekod içeriği'}
              </Button>
            )}
          </div>
          {showRaw && <pre className="raw">{inv.qrRaw}</pre>}
        </section>
      </div>
      </div>
    </aside>
  )
}
