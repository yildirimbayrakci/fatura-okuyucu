// Uygulama içi belge görüntüleyici: PDF (PDFium ile, sayfa sayfa), fotoğraf (fiş bölgesi vurgulu), XML (metin).

import JSZip from 'jszip'
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import type { Invoice, PhotoRegion } from '../../../core/types'
import { embeddedXslt, ublView, viewFromInvoice } from '../../../core/ublView'
import { api } from '../api'
import { useArchiver } from '../archiver'
import { closeViewerDoc, openViewerDoc, renderViewerPage, type ViewerDoc } from '../engine/client'
import { baseName, IMAGE_EXT } from '../format'
import { IconExternal, IconFolder, IconUp, IconWarn } from '../icons'
import { useStore } from '../store'
import { UblSummary } from './UblSummary'
import { ask } from './dialogs'
import { Button } from './ui'

const ZOOMS = [0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 2.5, 3]

export function useElementWidth(ref: RefObject<HTMLElement | null>): number {
  const [w, setW] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    setW(el.clientWidth)
    const ro = new ResizeObserver(() => setW(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref])
  return w
}

/** Belge panelinde "belgeyi gizle": verilirse görüntüleyici çubuğunun en solunda gösterilir (işleme modunda yok). */
export const ViewerCollapseContext = createContext<(() => void) | null>(null)

function CollapseBtn() {
  const collapse = useContext(ViewerCollapseContext)
  if (!collapse) return null
  return (
    <button type="button" className="icon-btn viewer-collapse" onClick={collapse} title="Belgeyi gizle (yalnız bilgiler)" aria-label="Belgeyi gizle">
      <IconUp size={15} />
    </button>
  )
}

function stepZoom(z: number, dir: 1 | -1): number {
  if (dir > 0) return ZOOMS.find((x) => x > z + 0.001) ?? z
  return [...ZOOMS].reverse().find((x) => x < z - 0.001) ?? z
}

function Toolbar({
  zoom,
  setZoom,
  info,
  path,
  extra,
}: {
  zoom: number
  setZoom: (z: number) => void
  info?: ReactNode
  path: string
  /** Sağdaki düğmelerin başında (ör. fotoğrafta Fiş / Tüm fotoğraf) */
  extra?: ReactNode
}) {
  return (
    <div className="viewer-bar">
      <CollapseBtn />
      <div className="viewer-zoom">
        <button type="button" className="icon-btn" onClick={() => setZoom(stepZoom(zoom, -1))} disabled={zoom <= ZOOMS[0]} aria-label="Uzaklaştır" title="Uzaklaştır">
          −
        </button>
        <button type="button" className="zoom-val" onClick={() => setZoom(1)} title="Genişliğe sığdır">
          {Math.round(zoom * 100)}%
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={() => setZoom(stepZoom(zoom, 1))}
          disabled={zoom >= ZOOMS[ZOOMS.length - 1]}
          aria-label="Yakınlaştır"
          title="Yakınlaştır"
        >
          +
        </button>
      </div>
      <div className="viewer-info">{info}</div>
      <div className="viewer-actions">
        {extra}
        <button type="button" className="icon-btn" onClick={() => api.showInFolder(path)} title="Klasörde göster">
          <IconFolder size={15} />
        </button>
        <button type="button" className="icon-btn" onClick={() => api.openPath(path)} title="Harici programda aç">
          <IconExternal size={15} />
        </button>
      </div>
    </div>
  )
}

/** Ctrl + tekerlek ile yakınlaştırma */
function useCtrlWheelZoom(ref: RefObject<HTMLElement | null>, zoom: number, setZoom: (z: number) => void) {
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      setZoom(stepZoom(zoom, e.deltaY < 0 ? 1 : -1))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [ref, zoom, setZoom])
}

/** El aracı: sayfa tutulup sürüklenerek kaydırılır (kaydırma çubuklarına dokunulmaz). */
function usePan(ref: RefObject<HTMLElement | null>, enabled = true): boolean {
  const [panning, setPanning] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || !enabled) return
    let start: { id: number; x: number; y: number; left: number; top: number } | undefined
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || e.pointerType === 'touch') return
      const r = el.getBoundingClientRect()
      if (e.clientX - r.left >= el.clientLeft + el.clientWidth || e.clientY - r.top >= el.clientTop + el.clientHeight) return
      e.preventDefault()
      start = { id: e.pointerId, x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop }
      el.setPointerCapture(e.pointerId)
      setPanning(true)
    }
    const move = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return
      el.scrollLeft = start.left - (e.clientX - start.x)
      el.scrollTop = start.top - (e.clientY - start.y)
    }
    const up = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return
      start = undefined
      setPanning(false)
    }
    el.addEventListener('pointerdown', down)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
    return () => {
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      setPanning(false)
    }
  }, [ref, enabled])
  return panning
}

function PdfPageView({ docId, page, width, aspect, root }: { docId: number; page: number; width: number; aspect: number; root: RefObject<HTMLDivElement | null> }) {
  const wrap = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [visible, setVisible] = useState(false)
  const [drawn, setDrawn] = useState(false)
  const seq = useRef(0)

  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const io = new IntersectionObserver((entries) => setVisible(entries.some((e) => e.isIntersecting)), { root: root.current, rootMargin: '600px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [root])

  useEffect(() => {
    if (!visible || width < 50) return
    const my = ++seq.current
    const t = setTimeout(() => {
      const px = Math.min(3200, Math.round(width * (window.devicePixelRatio || 1)))
      renderViewerPage(docId, page, px)
        .then((img) => {
          const c = canvas.current
          if (my !== seq.current || !c) return
          c.width = img.width
          c.height = img.height
          c.getContext('2d')!.putImageData(new ImageData(img.data as Uint8ClampedArray<ArrayBuffer>, img.width, img.height), 0, 0)
          setDrawn(true)
        })
        .catch(() => undefined)
    }, 120)
    return () => clearTimeout(t)
  }, [visible, width, docId, page])

  return (
    <div className="pdf-page" ref={wrap} data-page={page + 1} style={{ width, height: Math.round(width * aspect) }}>
      <canvas ref={canvas} style={{ opacity: drawn ? 1 : 0 }} />
      {!drawn && <span className="page-loading">Sayfa {page + 1}</span>}
    </div>
  )
}

export function PdfViewer({ path, entry, startPage = 1 }: { path: string; entry?: string; startPage?: number }) {
  const scroll = useRef<HTMLDivElement>(null)
  const width = useElementWidth(scroll)
  const [doc, setDoc] = useState<ViewerDoc>()
  const [error, setError] = useState('')
  const [zoom, setZoom] = useState(1)
  const [current, setCurrent] = useState(1)
  useCtrlWheelZoom(scroll, zoom, setZoom)
  const panning = usePan(scroll)

  useEffect(() => {
    let alive = true
    let opened: number | undefined
    setDoc(undefined)
    setError('')
    api
      .readFile(path)
      .then((bytes) => openViewerDoc(bytes, entry))
      .then((d) => {
        if (!alive) return closeViewerDoc(d.docId)
        opened = d.docId
        setDoc(d)
      })
      .catch((e: Error) => alive && setError(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')))
    return () => {
      alive = false
      if (opened !== undefined) closeViewerDoc(opened)
    }
  }, [path, entry])

  // İlgili sayfaya git (çok faturalı PDF'lerde fatura 3. sayfada olabilir)
  useEffect(() => {
    if (!doc || startPage <= 1) return
    requestAnimationFrame(() => scroll.current?.querySelector(`[data-page="${startPage}"]`)?.scrollIntoView({ block: 'start' }))
  }, [doc, startPage])

  const onScroll = useCallback(() => {
    const el = scroll.current
    if (!el) return
    const mid = el.scrollTop + el.clientHeight / 3
    let page = 1
    for (const p of el.querySelectorAll<HTMLElement>('.pdf-page')) {
      if (p.offsetTop <= mid) page = Number(p.dataset.page)
    }
    setCurrent(page)
  }, [])

  const pageWidth = Math.max(160, (width - 28) * zoom)

  return (
    <div className="viewer">
      <Toolbar zoom={zoom} setZoom={setZoom} path={path} info={doc && `Sayfa ${current} / ${doc.pages.length}`} />
      <div className={`viewer-scroll pan ${panning ? 'panning' : ''}`} ref={scroll} onScroll={onScroll}>
        {error && <div className="viewer-msg">PDF açılamadı: {error}</div>}
        {!error && !doc && <div className="viewer-msg">Yükleniyor…</div>}
        {doc &&
          width > 0 &&
          doc.pages.map((p, i) => <PdfPageView key={i} docId={doc.docId} page={i} width={pageWidth} aspect={p.height / p.width} root={scroll} />)}
      </div>
    </div>
  )
}

function clampRegion(r: PhotoRegion, w: number, h: number): PhotoRegion {
  const x = Math.max(0, Math.min(w - 1, r.x))
  const y = Math.max(0, Math.min(h - 1, r.y))
  return { x, y, w: Math.max(1, Math.min(w - x, r.w)), h: Math.max(1, Math.min(h - y, r.h)) }
}

/**
 * Fotoğraf. Kaydın fotoğraftaki yeri (fiş bölgesi) biliniyorsa varsayılan "Fiş" görünümü: yalnız o bölge gösterilir ve
 * yakınlaştırma o bölgeyi büyütür (%100 = fiş panel genişliğinde). "Tüm fotoğraf" görünümünde bölge çerçeveyle işaretlenir.
 */
export function PhotoViewer({ path, region }: { path: string; region?: PhotoRegion }) {
  const scroll = useRef<HTMLDivElement>(null)
  const width = useElementWidth(scroll)
  const [url, setUrl] = useState<string>()
  const [size, setSize] = useState<{ w: number; h: number }>()
  const [error, setError] = useState('')
  const [zoom, setZoom] = useState(1)
  const [focus, setFocus] = useState(true)
  useCtrlWheelZoom(scroll, zoom, setZoom)
  const panning = usePan(scroll)

  useEffect(() => {
    let alive = true
    let u: string | undefined
    setUrl(undefined)
    setSize(undefined)
    api
      .readFile(path)
      .then((bytes) => {
        if (!alive) return
        u = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>]))
        // Boyut önce öğrenilir: fiş görünümü ilk karede doğru kesilir (tüm fotoğraf bir an görünmez)
        const probe = new Image()
        probe.onload = () => {
          if (!alive) return
          setSize({ w: probe.naturalWidth, h: probe.naturalHeight })
          setUrl(u)
        }
        probe.onerror = () => alive && setError('görüntü çözülemedi')
        probe.src = u
      })
      .catch((e: Error) => alive && setError(e.message))
    return () => {
      alive = false
      if (u) URL.revokeObjectURL(u)
    }
  }, [path])

  const crop = focus && region && size ? clampRegion(region, size.w, size.h) : null
  const shownW = Math.max(160, (width - 28) * zoom)
  // Ekran pikseli / fotoğraf pikseli: fiş görünümünde bölge, diğerinde tüm fotoğraf panel genişliğine sığar
  const k = size ? shownW / (crop ? crop.w : size.w) : 0

  // Görünüm ya da belge değişince: fiş görünümünde başa, tüm fotoğrafta fiş bölgesine git
  useEffect(() => {
    const el = scroll.current
    if (!size || !el) return
    if (crop || !region) {
      el.scrollTop = 0
      el.scrollLeft = 0
    } else {
      el.scrollTop = Math.max(0, region.y * k - 40)
      el.scrollLeft = Math.max(0, region.x * k - 20)
    }
    // yalnız görünüm / belge değişince (yakınlaştırmada kaydırma korunur)
  }, [size, region, focus])

  const modeSwitch = region && (
    <div className="viewer-mode" role="group" aria-label="Fotoğraf görünümü">
      <button type="button" className={focus ? 'active' : ''} onClick={() => (setFocus(true), setZoom(1))} title="Yalnız bu kaydın fotoğraftaki bölgesi">
        Fiş
      </button>
      <button type="button" className={!focus ? 'active' : ''} onClick={() => (setFocus(false), setZoom(1))} title="Tüm fotoğraf, bölge işaretli">
        Tüm fotoğraf
      </button>
    </div>
  )

  return (
    <div className="viewer">
      <Toolbar
        zoom={zoom}
        setZoom={setZoom}
        path={path}
        info={size && (crop ? `${Math.round(crop.w)} × ${Math.round(crop.h)} px bölge` : `${size.w} × ${size.h} px`)}
        extra={modeSwitch}
      />
      <div className={`viewer-scroll pan ${panning ? 'panning' : ''}`} ref={scroll}>
        {error && <div className="viewer-msg">Fotoğraf açılamadı: {error}</div>}
        {url && size && crop && (
          <div className="photo-page" style={{ width: shownW, height: Math.round(crop.h * k) }}>
            <img
              src={url}
              alt=""
              draggable={false}
              className="photo-cropped"
              style={{ width: size.w * k, left: -crop.x * k, top: -crop.y * k }}
            />
          </div>
        )}
        {url && size && !crop && (
          <div className="photo-page" style={{ width: shownW }}>
            <img src={url} alt="" draggable={false} />
            {region && (
              <div
                className="photo-region"
                style={{ left: region.x * k, top: region.y * k, width: region.w * k, height: region.h * k }}
                title="Bu kaydın fotoğraftaki yeri"
              />
            )}
          </div>
        )}
      </div>
    </div>
  )
}

/** XML'i girintili metin olarak gösterir; gömülü büyük base64 blokları kısaltılır. */
function prettyXml(xml: string): string {
  const shortened = xml.replace(/>([A-Za-z0-9+/=\r\n]{400,})</g, (_m, b64: string) => `>[${b64.length.toLocaleString('tr-TR')} karakter gömülü veri]<`)
  const tokens = shortened.replace(/>\s*</g, '>\n<').split('\n')
  let depth = 0
  const out: string[] = []
  for (const raw of tokens) {
    const t = raw.trim()
    if (!t) continue
    if (/^<\//.test(t)) depth = Math.max(0, depth - 1)
    out.push('  '.repeat(depth) + t)
    if (/^<[^!?/][^>]*[^/]>$/.test(t) && !/<\/[^>]+>$/.test(t)) depth++
  }
  return out.join('\n')
}

/**
 * Faturaya gömülü XSLT ile entegratörün fatura görünümü (HTML). Çalışmazsa null (okunur özet gösterilir).
 * HTML komut dosyası çalıştırmayan korumalı bir çerçevede gösterilir; dış adreslere (http) giden resim / yazı tipi CSP'ye takılır.
 */
function renderOfficial(xml: string): string | null {
  try {
    const xslt = embeddedXslt(xml)
    if (!xslt || typeof XSLTProcessor === 'undefined') return null
    const parse = (s: string) => {
      const d = new DOMParser().parseFromString(s, 'application/xml')
      return d.getElementsByTagName('parsererror').length ? null : d
    }
    const xmlDoc = parse(xml)
    const xslDoc = parse(xslt)
    if (!xmlDoc || !xslDoc) return null
    const p = new XSLTProcessor()
    p.importStylesheet(xslDoc)
    const out = p.transformToDocument(xmlDoc)
    const root = out?.documentElement
    if (!root || !root.textContent?.trim()) return null
    return `<!doctype html>${root.outerHTML}`
  } catch {
    return null
  }
}

type XmlMode = 'belge' | 'ozet' | 'kaynak'
const XML_MODE_KEY = 'aphos.xmlMode'

function loadXmlMode(): XmlMode {
  try {
    const v = localStorage.getItem(XML_MODE_KEY)
    return v === 'ozet' || v === 'kaynak' ? v : 'belge'
  } catch {
    return 'belge'
  }
}

/**
 * XML belge: "Belge" = gömülü şablonla faturanın kendi görünümü, "Özet" = tüm bilgilerin okunur sayfası (şablon yoksa varsayılan),
 * "Kaynak" = girintili XML metni. Seçim hatırlanır.
 */
export function XmlViewer({ path, entry, inv }: { path: string; entry?: string; inv?: Invoice }) {
  const [text, setText] = useState<string>()
  const [error, setError] = useState('')
  const [mode, setModeState] = useState<XmlMode>(loadXmlMode)
  const [zoom, setZoom] = useState(1)
  const scroll = useRef<HTMLDivElement>(null)
  const width = useElementWidth(scroll)
  const frame = useRef<HTMLIFrameElement>(null)
  const [frameSize, setFrameSize] = useState<{ w: number; h: number }>()
  const setMode = (m: XmlMode) => {
    setModeState(m)
    setZoom(1)
    try {
      localStorage.setItem(XML_MODE_KEY, m)
    } catch {
      // yalnız bu oturum
    }
  }
  useEffect(() => {
    let alive = true
    setText(undefined)
    setError('')
    api
      .readFile(path)
      .then(async (bytes) => {
        let data = bytes
        if (entry) {
          const f = (await JSZip.loadAsync(bytes)).file(entry)
          if (!f) throw new Error('ZIP içinde bulunamadı')
          data = await f.async('uint8array')
        }
        if (alive) setText(new TextDecoder('utf-8').decode(data))
      })
      .catch((e: Error) => alive && setError(e.message))
    return () => {
      alive = false
    }
  }, [path, entry])

  const official = useMemo(() => (text ? renderOfficial(text) : null), [text])
  const view = useMemo(() => (text ? ublView(text) : null), [text])
  const summary = view ?? (inv ? viewFromInvoice(inv) : null)
  const source = useMemo(() => (text && mode === 'kaynak' ? prettyXml(text.length > 2_000_000 ? text.slice(0, 2_000_000) : text) : ''), [text, mode])
  // Şablon yoksa "Belge" yerine özet; özet de yoksa kaynak
  const shown: XmlMode = mode === 'belge' && !official ? (summary ? 'ozet' : 'kaynak') : mode === 'ozet' && !summary ? 'kaynak' : mode
  useCtrlWheelZoom(scroll, zoom, setZoom)
  // El aracı yalnız "Belge"de: özette / kaynakta metin seçilebilsin
  const panning = usePan(scroll, shown === 'belge')

  // "Belge" çerçevesi kendi içinde kaydırılmaz: %100'deki doğal boyutu ölçülür, yakınlaştırma çerçeveyi ölçekler ve dış alan
  // kaydırılır (fare olayları dışarıda kalır: el aracı ve Ctrl + tekerlek PDF'teki gibi çalışır, şablon her adımda yeniden yüklenmez)
  const measureFrame = useCallback(() => {
    const f = frame.current
    const d = f?.contentDocument
    if (!f || !d || d.URL !== 'about:srcdoc' || width < 50) return
    const root = d.documentElement
    root.style.overflow = 'hidden'
    f.style.width = `${width}px`
    f.style.height = '0px'
    const w = Math.max(width, Math.ceil(root.scrollWidth))
    f.style.width = `${w}px`
    const h = Math.ceil(root.scrollHeight)
    f.style.height = `${h}px`
    setFrameSize({ w, h })
  }, [width])
  useLayoutEffect(measureFrame, [measureFrame, shown])

  const modeSwitch = text !== undefined && (
    <div className="viewer-mode" role="group" aria-label="XML görünümü">
      {official && (
        <button type="button" className={shown === 'belge' ? 'active' : ''} onClick={() => setMode('belge')} title="Faturanın kendi şablonuyla görünümü">
          Belge
        </button>
      )}
      {summary && (
        <button type="button" className={shown === 'ozet' ? 'active' : ''} onClick={() => setMode('ozet')} title="Tüm bilgiler okunur düzende">
          Özet
        </button>
      )}
      <button type="button" className={shown === 'kaynak' ? 'active' : ''} onClick={() => setMode('kaynak')} title="XML kaynağı (etiketlerle)">
        Kaynak
      </button>
    </div>
  )

  return (
    <div className="viewer">
      <Toolbar
        zoom={zoom}
        setZoom={setZoom}
        path={path}
        info={text !== undefined && (/serbestMeslekMakbuz|eArsivVeri/.test(text.slice(0, 5000)) ? 'e-SMM XML' : 'UBL-TR XML')}
        extra={modeSwitch}
      />
      <div className={`viewer-scroll xml-scroll xml-${shown} ${shown === 'belge' ? 'pan' : ''} ${panning ? 'panning' : ''}`} ref={scroll}>
        {error && <div className="viewer-msg">XML açılamadı: {error}</div>}
        {text !== undefined && shown === 'belge' && official && (
          <div className="xslt-page" style={frameSize && { width: frameSize.w * zoom, height: frameSize.h * zoom }}>
            {/* allow-same-origin yalnız ölçmek için; komut dosyası izni yok, şablondaki script çalışmaz */}
            <iframe
              ref={frame}
              className="xslt-frame"
              sandbox="allow-same-origin"
              srcDoc={official}
              title="Fatura görünümü"
              tabIndex={-1}
              onLoad={measureFrame}
              style={{ transform: `scale(${zoom})` }}
            />
          </div>
        )}
        {text !== undefined && shown === 'ozet' && summary && (
          <div style={{ zoom }}>
            <UblSummary view={summary} fromRecord={!view} />
          </div>
        )}
        {text !== undefined && shown === 'kaynak' && (
          <pre className="xml-view" style={{ zoom }}>
            {source}
          </pre>
        )}
      </div>
    </div>
  )
}

/** Dosya yerinde değil: Belgeler ve gelen klasörlerinde parmak iziyle / adıyla aranır ya da elle gösterilir. */
function MissingFile({ inv }: { inv: Invoice }) {
  const { relink } = useArchiver()
  const { toast } = useStore()
  const [busy, setBusy] = useState(false)
  const s = inv.source
  const auto = async () => {
    setBusy(true)
    try {
      const found = await api.archiveLocate({ name: baseName(s.file), size: s.stored?.size, sha256: s.stored?.sha256 })
      if (found) {
        relink(inv, found)
        toast('Dosya bulundu ve belgeye bağlandı', 'success')
      } else toast('Belgeler ve gelen klasörlerinde bulunamadı; “Dosyayı seç…” ile gösterin', 'error')
    } finally {
      setBusy(false)
    }
  }
  const pick = async () => {
    const [path] = await api.pickFiles()
    if (!path) return
    if (s.stored?.sha256 && (await api.archiveHash(path)).sha256 !== s.stored.sha256) {
      const ok = await ask({ title: 'Farklı dosya', message: 'Seçilen dosyanın içeriği kayıtlı dosyadan farklı. Yine de bu belgeye bağlansın mı?', ok: 'Bağla' })
      if (!ok) return
    }
    relink(inv, path)
    toast('Dosya belgeye bağlandı', 'success')
  }
  return (
    <div className="viewer-msg missing-file">
      <IconWarn size={22} className="warn-icon" />
      <strong>Dosya bulunamadı</strong>
      <span className="mono small">{s.file}</span>
      <span className="muted small">Taşınmış, adı değişmiş ya da silinmiş olabilir.</span>
      <div className="btn-row center">
        <Button size="sm" variant="primary" onClick={() => void auto()} disabled={busy}>
          {busy ? 'Aranıyor…' : 'Otomatik bul'}
        </Button>
        <Button size="sm" onClick={() => void pick()} disabled={busy}>
          Dosyayı seç…
        </Button>
      </div>
    </div>
  )
}

export function DocViewer({ inv }: { inv: Invoice }) {
  const s = inv.source
  const [missing, setMissing] = useState(false)
  useEffect(() => {
    let alive = true
    setMissing(false)
    void api.archiveProbe([s.file]).then(([p]) => alive && setMissing(!p?.exists))
    return () => {
      alive = false
    }
  }, [s.file])
  // Tür dosyanın kendisinden (Belgeler'e çıkarılan ZIP girişi artık ayrı dosya)
  const name = s.entry ?? s.file
  if (!missing && (s.kind === 'photo' || IMAGE_EXT.test(name))) return <PhotoViewer path={s.file} region={s.region} />
  if (!missing && /\.pdf$/i.test(name)) return <PdfViewer path={s.file} entry={s.entry} startPage={s.pages?.[0] ?? 1} />
  if (!missing && /\.xml$/i.test(name)) return <XmlViewer path={s.file} entry={s.entry} inv={inv} />
  // Dosya yok / gösterilecek belge yok: yalnız "gizle" düğmeli çubuk (belge panelinde)
  return (
    <div className="viewer">
      <div className="viewer-bar viewer-bar-bare">
        <CollapseBtn />
      </div>
      {missing ? <MissingFile inv={inv} /> : <div className="viewer-msg">Bu kayıt için gösterilecek belge yok.</div>}
    </div>
  )
}
