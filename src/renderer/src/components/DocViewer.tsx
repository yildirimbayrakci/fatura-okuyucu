// Uygulama içi belge görüntüleyici: PDF (PDFium ile, sayfa sayfa), fotoğraf (fiş bölgesi vurgulu), XML (metin).

import JSZip from 'jszip'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import type { Invoice, PhotoRegion } from '../../../core/types'
import { api } from '../api'
import { useArchiver } from '../archiver'
import { closeViewerDoc, openViewerDoc, renderViewerPage, type ViewerDoc } from '../engine/client'
import { baseName, IMAGE_EXT } from '../format'
import { IconExternal, IconFolder, IconWarn } from '../icons'
import { useStore } from '../store'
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

function stepZoom(z: number, dir: 1 | -1): number {
  if (dir > 0) return ZOOMS.find((x) => x > z + 0.001) ?? z
  return [...ZOOMS].reverse().find((x) => x < z - 0.001) ?? z
}

function Toolbar({
  zoom,
  setZoom,
  info,
  path,
}: {
  zoom: number
  setZoom: (z: number) => void
  info?: ReactNode
  path: string
}) {
  return (
    <div className="viewer-bar">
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
function usePan(ref: RefObject<HTMLElement | null>): boolean {
  const [panning, setPanning] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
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
    }
  }, [ref])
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

export function PhotoViewer({ path, region }: { path: string; region?: PhotoRegion }) {
  const scroll = useRef<HTMLDivElement>(null)
  const width = useElementWidth(scroll)
  const [url, setUrl] = useState<string>()
  const [size, setSize] = useState<{ w: number; h: number }>()
  const [error, setError] = useState('')
  const [zoom, setZoom] = useState(1)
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
        setUrl(u)
      })
      .catch((e: Error) => alive && setError(e.message))
    return () => {
      alive = false
      if (u) URL.revokeObjectURL(u)
    }
  }, [path])

  const shownW = Math.max(160, (width - 28) * zoom)
  const k = size ? shownW / size.w : 0

  // Fiş bölgesini görünür alana getir
  useEffect(() => {
    if (!size || !region || !scroll.current) return
    const el = scroll.current
    el.scrollTop = Math.max(0, region.y * k - 40)
    el.scrollLeft = Math.max(0, region.x * k - 20)
  }, [size, region, k])

  return (
    <div className="viewer">
      <Toolbar zoom={zoom} setZoom={setZoom} path={path} info={size && `${size.w} × ${size.h} px`} />
      <div className={`viewer-scroll pan ${panning ? 'panning' : ''}`} ref={scroll}>
        {error && <div className="viewer-msg">Fotoğraf açılamadı: {error}</div>}
        {url && (
          <div className="photo-page" style={{ width: shownW }}>
            <img src={url} alt="" draggable={false} onLoad={(e) => setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />
            {size && region && (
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

export function XmlViewer({ path, entry }: { path: string; entry?: string }) {
  const [text, setText] = useState<string>()
  const [error, setError] = useState('')
  useEffect(() => {
    let alive = true
    api
      .readFile(path)
      .then(async (bytes) => {
        let data = bytes
        if (entry) {
          const f = (await JSZip.loadAsync(bytes)).file(entry)
          if (!f) throw new Error('ZIP içinde bulunamadı')
          data = await f.async('uint8array')
        }
        const xml = new TextDecoder('utf-8').decode(data)
        if (alive) setText(prettyXml(xml.length > 2_000_000 ? xml.slice(0, 2_000_000) : xml))
      })
      .catch((e: Error) => alive && setError(e.message))
    return () => {
      alive = false
    }
  }, [path, entry])
  return (
    <div className="viewer">
      <div className="viewer-bar">
        <div className="viewer-info">{text && /serbestMeslekMakbuz/.test(text) ? 'e-SMM XML' : 'UBL-TR XML'}</div>
        <div className="viewer-actions">
          <button type="button" className="icon-btn" onClick={() => api.showInFolder(path)} title="Klasörde göster">
            <IconFolder size={15} />
          </button>
        </div>
      </div>
      <div className="viewer-scroll">
        {error && <div className="viewer-msg">XML açılamadı: {error}</div>}
        {text !== undefined && <pre className="xml-view">{text}</pre>}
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
      if (!confirm('Seçilen dosyanın içeriği kayıtlı dosyadan farklı. Yine de bu belgeye bağlansın mı?')) return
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
  if (missing) return <MissingFile inv={inv} />
  // Tür dosyanın kendisinden (Belgeler'e çıkarılan ZIP girişi artık ayrı dosya)
  const name = s.entry ?? s.file
  if (s.kind === 'photo' || IMAGE_EXT.test(name)) return <PhotoViewer path={s.file} region={s.region} />
  if (/\.pdf$/i.test(name)) return <PdfViewer path={s.file} entry={s.entry} startPage={s.pages?.[0] ?? 1} />
  if (/\.xml$/i.test(name)) return <XmlViewer path={s.file} entry={s.entry} />
  return <div className="viewer-msg">Bu kayıt için gösterilecek belge yok.</div>
}
