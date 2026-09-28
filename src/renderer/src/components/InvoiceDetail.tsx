import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { isSmm, isVehicle } from '../../../core/docTypes'
import { formatRate } from '../../../core/money'
import type { Row } from '../../../core/report'
import { api } from '../api'
import { renderPage } from '../engine/client'
import { monthLabel, money, plainAmount, scenarioLabel, SOURCE_SHORT, trDate, typeLabel } from '../format'
import { IconExternal, IconFolder, IconInfo, IconLock, IconWarn, IconX } from '../icons'
import { useStore } from '../store'
import { DocViewer, useElementWidth } from './DocViewer'
import { PhotoCrop, ReceiptEditor } from './ReceiptPanel'
import { VehicleEditor } from './VehiclePanel'
import { Badge, Button, ClientAvatar, CopyBtn, Segmented, StatusPill } from './ui'
import { WorkPanel } from './WorkPanel'

/** Çekmece bu genişliğin üstündeyse belge ve bilgiler birlikte gösterilir: belge üstte, bilgiler altında. */
export const SPLIT_MIN_WIDTH = 760

type DrawerTab = 'belge' | 'bilgiler'
const TAB_KEY = 'aphos.drawerTab'
/** Birlikte gösterimde belgenin yüksekliği (çekmece gövdesinin oranı); aradaki çizgi sürüklenerek değişir */
const DOC_HEIGHT_KEY = 'aphos.drawerDocHeight'
const DOC_HEIGHT_DEFAULT = 0.6

function loadDocHeight(): number {
  try {
    const v = Number(localStorage.getItem(DOC_HEIGHT_KEY))
    return v >= 0.2 && v <= 0.85 ? v : DOC_HEIGHT_DEFAULT
  } catch {
    return DOC_HEIGHT_DEFAULT
  }
}

function loadTab(): DrawerTab {
  try {
    return localStorage.getItem(TAB_KEY) === 'belge' ? 'belge' : 'bilgiler'
  } catch {
    return 'bilgiler'
  }
}

function PdfPreview({ path, page, onOpen }: { path: string; page: number; onOpen: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [status, setStatus] = useState<'loading' | 'ok' | 'error'>('loading')

  useEffect(() => {
    let cancelled = false
    setStatus('loading')
    api
      .readFile(path)
      .then((bytes) => renderPage(bytes, page - 1, 900))
      .then((r) => {
        if (cancelled) return
        const c = canvasRef.current
        if (!r.image || !c) return setStatus('error')
        c.width = r.image.width
        c.height = r.image.height
        c.getContext('2d')!.putImageData(new ImageData(r.image.data as Uint8ClampedArray<ArrayBuffer>, r.image.width, r.image.height), 0, 0)
        setStatus('ok')
      })
      .catch(() => !cancelled && setStatus('error'))
    return () => {
      cancelled = true
    }
  }, [path, page])

  return (
    <div className={`preview preview-${status}`} onClick={onOpen} title="Belgeyi görüntüle">
      <canvas ref={canvasRef} />
      {status === 'loading' && <span className="preview-msg">Önizleme hazırlanıyor…</span>}
      {status === 'error' && <span className="preview-msg">Önizleme yok (dosya taşınmış olabilir)</span>}
    </div>
  )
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
  const [tab, setTabState] = useState<DrawerTab>(loadTab)
  const setTab = (t: DrawerTab) => {
    setTabState(t)
    try {
      localStorage.setItem(TAB_KEY, t)
    } catch {
      // tarayıcı depolaması kullanılamıyor: yalnız bu oturum için
    }
  }
  const asideRef = useRef<HTMLElement>(null)
  const width = useElementWidth(asideRef)
  const split = width >= SPLIT_MIN_WIDTH
  const showDoc = split || tab === 'belge'
  const showDetails = split || tab === 'bilgiler'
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
  const isPdf = /\.pdf$/i.test(inv.source.file) && !inv.source.entry
  const isPhoto = inv.source.kind === 'photo'
  const isFis = inv.scenario === 'OKCFIS'
  const smm = isSmm(inv)
  const vehicle = isVehicle(inv)

  return (
    <aside ref={asideRef} className={`drawer ${split ? 'drawer-split' : ''}`} aria-label="Fatura ayrıntısı">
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
              {rowClient?.name ?? 'Atanmamış'}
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
              {row.counterparty.name || row.counterparty.id || '—'}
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
          {!split && (
            <Segmented
              value={tab}
              onChange={setTab}
              options={[
                { value: 'belge', label: 'Belge' },
                { value: 'bilgiler', label: 'Bilgiler' },
              ]}
            />
          )}
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Kapat">
            <IconX />
          </button>
        </div>
      </div>

      <div className="drawer-main" ref={mainRef}>
      {showDoc && (
        <div className="drawer-doc" style={split ? { flexBasis: `${docHeight * 100}%` } : undefined}>
          <DocViewer inv={inv} />
        </div>
      )}
      {split && (
        <div
          className="drawer-hsplit"
          onPointerDown={startDocResize}
          onDoubleClick={() => saveDocHeight(DOC_HEIGHT_DEFAULT)}
          title="Belgenin yüksekliğini değiştirmek için sürükleyin (çift tık: varsayılan)"
          role="separator"
          aria-orientation="horizontal"
        />
      )}
      {showDetails && (
      <div className="drawer-body">
        {isPdf && !split && <PdfPreview path={inv.source.file} page={inv.source.pages?.[0] ?? 1} onOpen={() => setTab('belge')} />}
        {/* Sözleşmede fotoğrafın tamamı belgedir; görüntüleyicide (Belge sekmesi) gösterilir */}
        {isPhoto && !vehicle && <PhotoCrop path={inv.source.file} region={inv.source.region} />}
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
                    {row.counterparty.name || <em className="muted">unvan okunamadı — eklemek için tıklayın</em>}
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
                  {inv.seller.name ?? '-'} <span className="mono muted">{inv.seller.id}</span>
                </span>
              </div>
              <div className="kv-row">
                <span>Alıcı</span>
                <span>
                  {inv.buyer.name ?? '-'} <span className="mono muted">{inv.buyer.id}</span>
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
              <span>{money(inv.lineTotal)}</span>
            </div>
            {!!inv.discountTotal && (
              <div>
                <span>İskonto</span>
                <span>-{money(inv.discountTotal)}</span>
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
                <span>{money(inv.otherTaxes)}</span>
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
                <span>-{money(inv.withholding)}</span>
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
                <span>-{money(inv.rounding)}</span>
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
            {!split && (
              <Button size="sm" variant="primary" onClick={() => setTab('belge')}>
                Belgeyi görüntüle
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
      )}
      </div>
    </aside>
  )
}
