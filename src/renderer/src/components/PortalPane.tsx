// Mükellef sekmesinin Portal bölümü: entegratör portalı sekmenin içinde, geniş açılır. Portal sayfası ana süreçte bir görünümdür
// (WebContentsView); burada yalnız yeri tutulur ve yeri değiştikçe bildirilir. Yerel görünüm arayüzün üstünde çizildiğinden
// açılır menü, pencere, komut paleti vb. açıkken gizlenir. Sekmeden çıkınca gizlenir ama kapanmaz: portaldaki sayfa ve oturum korunur.
// Altta indirme şeridi: indirilen her dosya, okunup okunmadığı ve kaç yeni belge geldiği; "Göster" o yüklemenin belgelerini açar.

import { useEffect, useRef, useState } from 'react'
import { portalName } from '../../../core/portals'
import type { Client, PortalAccount } from '../../../core/types'
import { api } from '../api'
import type { InvoiceFilters } from '../filters'
import { IconCheck, IconDownload, IconFolder, IconGlobe, IconHome, IconLeft, IconLock, IconRefresh, IconRight, IconWarn, IconX } from '../icons'
import { useImporter } from '../importer'
import { clearDownloads, usePortalStore, type DownloadEntry } from '../portalStore'
import { ContextBar } from './ContextBar'

/** Bu öğelerden biri açıkken portal görünümü gizlenir (görünüm onları örterdi). */
const OVERLAYS = '.modal-backdrop, .dropdown-panel, .ctab-panel, .tab-menu, .drop-overlay, .process, .blerp'

const mb = (n: number) => `${(n / 1024 / 1024).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} MB`

function statusText(d: DownloadEntry): string {
  switch (d.status) {
    case 'downloading':
      return d.total > 0 ? `İndiriliyor… %${Math.floor((d.received / d.total) * 100)}` : `İndiriliyor… ${mb(d.received)}`
    case 'reading':
      return 'Okunuyor…'
    case 'imported': {
      const old = (d.docs ?? 0) - (d.added ?? 0)
      return `${d.added} yeni belge${old > 0 ? `, ${old} zaten kayıtlı` : ''}`
    }
    case 'existing':
      return `${d.docs} belge, hepsi zaten kayıtlı`
    case 'problem':
      return d.message ?? 'Belge bulunamadı'
    case 'saved':
      return 'Kaydedildi (belge değil, aktarılmadı)'
    case 'cancelled':
      return 'İptal edildi'
    default:
      return 'İndirilemedi'
  }
}

function DownloadChip({ d, onShow }: { d: DownloadEntry; onShow: (batchId: string) => void }) {
  const busy = d.status === 'downloading' || d.status === 'reading'
  const bad = d.status === 'problem' || d.status === 'failed'
  const pct = d.status === 'downloading' && d.total > 0 ? (d.received / d.total) * 100 : null
  return (
    <div className={`dl-chip ${bad ? 'dl-bad' : ''} ${d.status === 'imported' ? 'dl-good' : ''}`} title={d.path}>
      <span className="dl-icon">{busy ? <span className="spinner" /> : bad ? <IconWarn size={15} /> : <IconCheck size={15} />}</span>
      <span className="dl-text">
        <span className="dl-name">{d.fileName}</span>
        <span className="dl-status">{statusText(d)}</span>
      </span>
      {d.batchId && (d.added ?? 0) > 0 && (
        <button type="button" className="link-btn" onClick={() => onShow(d.batchId!)}>
          Göster
        </button>
      )}
      {!busy && d.status !== 'failed' && d.status !== 'cancelled' && (
        <button type="button" className="icon-btn" onClick={() => void api.showInFolder(d.path)} title="Klasörde göster" aria-label="Klasörde göster">
          <IconFolder size={14} />
        </button>
      )}
      {pct !== null && <i className="dl-bar" style={{ width: `${pct}%` }} />}
    </div>
  )
}

export function PortalPane({
  client,
  account,
  filters,
  setFilters,
}: {
  client: Client
  account: PortalAccount
  filters: InvoiceFilters
  setFilters: (f: InvoiceFilters) => void
}) {
  const hostRef = useRef<HTMLDivElement>(null)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** Görünüm gizliyken (üstte menü / pencere) gösterilen sayfa görüntüsü */
  const [snapshot, setSnapshot] = useState<string | null>(null)
  const { states, downloads } = usePortalStore()
  const { showBatch } = useImporter()
  const state = states[account.id]
  const mine = downloads.filter((d) => d.accountId === account.id)
  const accountId = account.id

  // Görünümü hazırla (ilk açılışta giriş sayfası yüklenir, sonra aynı sayfa korunur)
  useEffect(() => {
    let live = true
    setError(null)
    void api
      .portalOpen({ accountId, clientId: client.id, clientName: client.name, kind: account.kind, url: account.url, username: account.username })
      .then((r) => {
        if (!live) return
        if (r.ok) setReady(true)
        else setError(r.error ?? 'Portal açılamadı')
      })
    return () => {
      live = false
    }
  }, [accountId, account.url, account.username, account.kind, client.id, client.name])

  // Görünümü yer tutucunun üstüne yerleştir; boyut / konum değişince ya da üstte bir pencere açılınca güncelle
  useEffect(() => {
    const el = hostRef.current
    if (!ready || !el) return
    let raf = 0
    let sent = ''
    let first = true
    let live = true
    const place = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        const r = el.getBoundingClientRect()
        const overlay = !!document.querySelector(OVERLAYS)
        const covered = overlay || r.width < 40 || r.height < 40
        const key = covered ? 'hidden' : [r.left, r.top, r.width, r.height].map(Math.round).join(',')
        if (key === sent) return
        sent = key
        if (covered && overlay) {
          // Üstte menü / pencere: önce sayfanın görüntüsü alınıp yer tutucuda çizilir, sonra görünüm gizlenir (arada boş kare olmasın)
          void api.portalSnapshot(accountId).then(async (image) => {
            if (!live || sent !== 'hidden') return
            if (image) {
              const img = new Image()
              img.src = image
              await img.decode().catch(() => undefined)
              if (!live || sent !== 'hidden') return
              setSnapshot(image)
              await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
            }
            if (live && sent === 'hidden') void api.portalHide(accountId)
          })
        } else if (covered) void api.portalHide(accountId)
        else {
          void api.portalShow(accountId, { x: r.left, y: r.top, width: r.width, height: r.height }, first).then(() => {
            if (live && sent === key) setSnapshot(null)
          })
          first = false
        }
      })
    }
    const ro = new ResizeObserver(place)
    ro.observe(el)
    const mo = new MutationObserver(place)
    mo.observe(document.body, { childList: true, subtree: true })
    window.addEventListener('resize', place)
    document.body.classList.add('portal-shown')
    place()
    return () => {
      live = false
      setSnapshot(null)
      cancelAnimationFrame(raf)
      ro.disconnect()
      mo.disconnect()
      window.removeEventListener('resize', place)
      document.body.classList.remove('portal-shown')
      void api.portalHide(accountId)
    }
  }, [ready, accountId])

  const nav = (action: 'back' | 'forward' | 'reload' | 'stop' | 'home') => void api.portalNav(accountId, action)
  const added = mine.reduce((s, d) => s + (d.added ?? 0), 0)
  const busy = mine.filter((d) => d.status === 'downloading' || d.status === 'reading').length
  let address = state?.url ?? account.url
  let secure = false
  try {
    const u = new URL(address)
    secure = u.protocol === 'https:'
    address = `${u.host}${u.pathname === '/' ? '' : u.pathname}`
  } catch {
    // adres henüz yok
  }

  return (
    <div className="page portal-page">
      <ContextBar filters={filters} onChange={(patch) => setFilters({ ...filters, ...patch })} noPeriod />
      <div className="portal-frame">
        <div className="portal-toolbar">
          <button type="button" className="icon-btn" disabled={!state?.canGoBack} onClick={() => nav('back')} title="Geri (Alt+←)" aria-label="Geri">
            <IconLeft size={16} />
          </button>
          <button type="button" className="icon-btn" disabled={!state?.canGoForward} onClick={() => nav('forward')} title="İleri (Alt+→)" aria-label="İleri">
            <IconRight size={16} />
          </button>
          {state?.loading ? (
            <button type="button" className="icon-btn" onClick={() => nav('stop')} title="Durdur" aria-label="Durdur">
              <IconX size={16} />
            </button>
          ) : (
            <button type="button" className="icon-btn" onClick={() => nav('reload')} title="Yenile (F5)" aria-label="Yenile">
              <IconRefresh size={15} />
            </button>
          )}
          <button type="button" className="icon-btn" onClick={() => nav('home')} title="Giriş sayfası" aria-label="Giriş sayfası">
            <IconHome size={15} />
          </button>
          <div className="portal-address" title={state?.title || state?.url || account.url}>
            {state?.loading ? <span className="spinner" /> : secure ? <IconLock size={12} /> : <IconGlobe size={13} />}
            <span className="portal-url">{address}</span>
            {state?.title && <span className="portal-title">{state.title}</span>}
          </div>
          <span className="portal-account" title={account.username ? `Kullanıcı: ${account.username}` : undefined}>
            {portalName(account)}
          </span>
        </div>
        <div className="portal-view" ref={hostRef}>
          {snapshot && !error && <img className="portal-snapshot" src={snapshot} alt="" draggable={false} />}
          {error ? (
            <div className="portal-note portal-error">
              <IconWarn size={18} /> {error}
            </div>
          ) : (
            <div className="portal-note">{ready ? '' : 'Portal hazırlanıyor…'}</div>
          )}
        </div>
      </div>
      <div className={`portal-shelf ${mine.length ? '' : 'portal-shelf-empty'}`} aria-live="polite">
        <span className="shelf-head">
          <IconDownload size={15} />
          {mine.length ? (
            <>
              <strong>{mine.length} indirme</strong>
              {busy > 0 ? <span>· {busy} sürüyor</span> : <span>· {added} yeni belge aktarıldı</span>}
            </>
          ) : (
            <span>İndirdiğiniz XML / ZIP / PDF dosyaları okunup {client.name} mükellefine aktarılır; sonuç burada görünür.</span>
          )}
        </span>
        {mine.length > 0 && (
          <>
            <div className="shelf-list">
              {mine.map((d) => (
                <DownloadChip key={d.id} d={d} onShow={showBatch} />
              ))}
            </div>
            <button type="button" className="link-btn" onClick={() => clearDownloads(accountId)} disabled={mine.length === busy}>
              Temizle
            </button>
          </>
        )}
      </div>
    </div>
  )
}
