// PDFium (WebAssembly) üzerinde ince bir sarmalayıcı: sayfa metni, sayfa görüntüsü ve gömülü resimler.
// Hem Electron renderer'da hem Node testlerinde aynı kod kullanılır; modül dışarıdan verilir.

import type { WrappedPdfiumModule } from '@embedpdf/pdfium'

export interface RasterImage {
  data: Uint8ClampedArray
  width: number
  height: number
}

const FPDF_ANNOT = 0x01
const FPDF_RENDER_NO_SMOOTHIMAGE = 0x2000
const FPDF_PAGEOBJ_IMAGE = 3
const FPDF_PAGEOBJ_FORM = 5

// FPDFBitmap_GetFormat değerleri (3 = BGRx, alfa yok)
const FMT_GRAY = 1
const FMT_BGR = 2
const FMT_BGRA = 4

export class PdfiumError extends Error {}

/** PDFium bitmap tamponunu (BGR/BGRA/Gri) beyaz zemin üzerinde RGBA'ya çevirir. */
function readBitmap(m: WrappedPdfiumModule, bmp: number): RasterImage | undefined {
  const width = m.FPDFBitmap_GetWidth(bmp)
  const height = m.FPDFBitmap_GetHeight(bmp)
  const stride = m.FPDFBitmap_GetStride(bmp)
  const format = m.FPDFBitmap_GetFormat(bmp)
  const ptr = m.FPDFBitmap_GetBuffer(bmp)
  if (!width || !height || !ptr) return undefined
  const heap = m.pdfium.HEAPU8
  const out = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    let s = ptr + y * stride
    let d = y * width * 4
    for (let x = 0; x < width; x++, d += 4) {
      if (format === FMT_GRAY) {
        const g = heap[s]
        out[d] = out[d + 1] = out[d + 2] = g
        s += 1
      } else if (format === FMT_BGR) {
        out[d] = heap[s + 2]
        out[d + 1] = heap[s + 1]
        out[d + 2] = heap[s]
        s += 3
      } else {
        const a = format === FMT_BGRA ? heap[s + 3] : 255
        const k = a / 255
        out[d] = heap[s + 2] * k + 255 * (1 - k)
        out[d + 1] = heap[s + 1] * k + 255 * (1 - k)
        out[d + 2] = heap[s] * k + 255 * (1 - k)
        s += 4
      }
      out[d + 3] = 255
    }
  }
  return { data: out, width, height }
}


export class PdfPage {
  constructor(
    private readonly m: WrappedPdfiumModule,
    private readonly handle: number,
  ) {}

  get width(): number {
    return this.m.FPDF_GetPageWidthF(this.handle)
  }

  get height(): number {
    return this.m.FPDF_GetPageHeightF(this.handle)
  }

  /** Sayfanın düz metni (satırlar). */
  textLines(): string[] {
    const tp = this.m.FPDFText_LoadPage(this.handle)
    if (!tp) return []
    try {
      const n = this.m.FPDFText_CountChars(tp)
      if (n <= 0) return []
      const buf = this.m.pdfium._malloc((n + 1) * 2)
      try {
        this.m.FPDFText_GetText(tp, 0, n, buf)
        const text = this.m.pdfium.UTF16ToString(buf)
        return text.split(/\r\n|\n|\r/)
      } finally {
        this.m.pdfium._free(buf)
      }
    } finally {
      this.m.FPDFText_ClosePage(tp)
    }
  }

  /** Sayfayı ölçek (72 dpi x ölçek) ile RGBA görüntüye çizer. */
  render(scale: number, maxPixels = 40_000_000): RasterImage {
    let w = Math.max(1, Math.round(this.width * scale))
    let h = Math.max(1, Math.round(this.height * scale))
    if (w * h > maxPixels) {
      const k = Math.sqrt(maxPixels / (w * h))
      w = Math.round(w * k)
      h = Math.round(h * k)
    }
    const bmp = this.m.FPDFBitmap_Create(w, h, 1)
    if (!bmp) throw new PdfiumError('Görüntü belleği ayrılamadı')
    try {
      this.m.FPDFBitmap_FillRect(bmp, 0, 0, w, h, 0xffffffff)
      this.m.FPDF_RenderPageBitmap(bmp, this.handle, 0, 0, w, h, 0, FPDF_ANNOT | FPDF_RENDER_NO_SMOOTHIMAGE)
      const img = readBitmap(this.m, bmp)
      if (!img) throw new PdfiumError('Sayfa çizilemedi')
      return img
    } finally {
      this.m.FPDFBitmap_Destroy(bmp)
    }
  }

  /** Sayfadaki gömülü resimler (özgün çözünürlükte). Karekod çoğu zaman böyle gömülüdür. */
  images(minSide = 21, maxCount = 12): RasterImage[] {
    const out: RasterImage[] = []
    const visit = (count: number, get: (i: number) => number, depth: number) => {
      for (let i = 0; i < count && out.length < maxCount; i++) {
        const obj = get(i)
        if (!obj) continue
        const type = this.m.FPDFPageObj_GetType(obj)
        if (type === FPDF_PAGEOBJ_IMAGE) {
          const bmp = this.m.FPDFImageObj_GetBitmap(obj)
          if (!bmp) continue
          try {
            const w = this.m.FPDFBitmap_GetWidth(bmp)
            const h = this.m.FPDFBitmap_GetHeight(bmp)
            if (Math.min(w, h) >= minSide && w * h <= 25_000_000) {
              const img = readBitmap(this.m, bmp)
              if (img) out.push(img)
            }
          } finally {
            this.m.FPDFBitmap_Destroy(bmp)
          }
        } else if (type === FPDF_PAGEOBJ_FORM && depth < 4) {
          visit(this.m.FPDFFormObj_CountObjects(obj), (j) => this.m.FPDFFormObj_GetObject(obj, j), depth + 1)
        }
      }
    }
    visit(this.m.FPDFPage_CountObjects(this.handle), (i) => this.m.FPDFPage_GetObject(this.handle, i), 0)
    return out
  }

  close(): void {
    this.m.FPDF_ClosePage(this.handle)
  }
}

export class PdfDocument {
  private constructor(
    private readonly m: WrappedPdfiumModule,
    private readonly handle: number,
    private readonly dataPtr: number,
  ) {}

  static open(m: WrappedPdfiumModule, data: Uint8Array, password = ''): PdfDocument {
    const ptr = m.pdfium._malloc(data.length)
    m.pdfium.HEAPU8.set(data, ptr)
    const handle = m.FPDF_LoadMemDocument(ptr, data.length, password)
    if (!handle) {
      const code = m.FPDF_GetLastError()
      m.pdfium._free(ptr)
      const reasons: Record<number, string> = {
        2: 'dosya bulunamadı',
        3: 'PDF bozuk veya geçersiz',
        4: 'PDF şifreli',
        5: 'güvenlik kısıtı',
        6: 'sayfa hatası',
      }
      throw new PdfiumError(`PDF açılamadı (${reasons[code] ?? 'hata kodu ' + code})`)
    }
    return new PdfDocument(m, handle, ptr)
  }

  get pageCount(): number {
    return this.m.FPDF_GetPageCount(this.handle)
  }

  page(index: number): PdfPage {
    const p = this.m.FPDF_LoadPage(this.handle, index)
    if (!p) throw new PdfiumError(`Sayfa ${index + 1} yüklenemedi`)
    return new PdfPage(this.m, p)
  }

  /** PDF'e gömülü dosyalar (ör. e-SMM PDF'ine GİB kuralıyla eklenen XML). Çok büyükler atlanır. */
  attachments(maxBytes = 20_000_000): { name: string; data: Uint8Array }[] {
    const out: { name: string; data: Uint8Array }[] = []
    const m = this.m
    const n = m.FPDFDoc_GetAttachmentCount(this.handle)
    for (let i = 0; i < n; i++) {
      const att = m.FPDFDoc_GetAttachment(this.handle, i)
      if (!att) continue
      let name = ''
      const nameBytes = m.FPDFAttachment_GetName(att, 0, 0)
      if (nameBytes > 2) {
        const buf = m.pdfium._malloc(nameBytes)
        try {
          m.FPDFAttachment_GetName(att, buf, nameBytes)
          name = m.pdfium.UTF16ToString(buf)
        } finally {
          m.pdfium._free(buf)
        }
      }
      const lenPtr = m.pdfium._malloc(4)
      try {
        if (!m.FPDFAttachment_GetFile(att, 0, 0, lenPtr)) continue
        const size = m.pdfium.getValue(lenPtr, 'i32') >>> 0
        if (!size || size > maxBytes) continue
        const buf = m.pdfium._malloc(size)
        try {
          if (m.FPDFAttachment_GetFile(att, buf, size, lenPtr)) out.push({ name, data: m.pdfium.HEAPU8.slice(buf, buf + size) })
        } finally {
          m.pdfium._free(buf)
        }
      } finally {
        m.pdfium._free(lenPtr)
      }
    }
    return out
  }

  close(): void {
    this.m.FPDF_CloseDocument(this.handle)
    this.m.pdfium._free(this.dataPtr)
  }
}

/** Küçük gömülü resmi (ör. 140x140 karekod) keskin biçimde büyütür ve beyaz kenar boşluğu ekler. */
export function prepareForDecode(img: RasterImage, targetMin = 480, pad = 24): RasterImage {
  const factor = Math.max(1, Math.min(8, Math.ceil(targetMin / Math.min(img.width, img.height))))
  const w = img.width * factor + pad * 2
  const h = img.height * factor + pad * 2
  const out = new Uint8ClampedArray(w * h * 4).fill(255)
  for (let y = 0; y < img.height * factor; y++) {
    const sy = Math.floor(y / factor)
    for (let x = 0; x < img.width * factor; x++) {
      const sx = Math.floor(x / factor)
      const s = (sy * img.width + sx) * 4
      const d = ((y + pad) * w + (x + pad)) * 4
      out[d] = img.data[s]
      out[d + 1] = img.data[s + 1]
      out[d + 2] = img.data[s + 2]
      out[d + 3] = 255
    }
  }
  return { data: out, width: w, height: h }
}

/** Keys kübik çekirdeği (a = -0.5): büyütürken kenarları hafifçe keskinleştirir. */
function cubicWeights(t: number): [number, number, number, number] {
  const a = -0.5
  const w = (x: number) => {
    x = Math.abs(x)
    if (x <= 1) return (a + 2) * x ** 3 - (a + 3) * x ** 2 + 1
    if (x < 2) return a * x ** 3 - 5 * a * x ** 2 + 8 * a * x - 4 * a
    return 0
  }
  return [w(1 + t), w(t), w(1 - t), w(2 - t)]
}

/** Tek eksende kübik örnekleme tablosu: her hedef konum için 4 kaynak indisi ve ağırlığı. */
function cubicTable(srcLen: number, dstLen: number, factor: number) {
  const idx = new Int32Array(dstLen * 4)
  const wts = new Float32Array(dstLen * 4)
  for (let i = 0; i < dstLen; i++) {
    const f = (i + 0.5) / factor - 0.5
    const i0 = Math.floor(f)
    const ws = cubicWeights(f - i0)
    for (let k = 0; k < 4; k++) {
      idx[i * 4 + k] = Math.min(srcLen - 1, Math.max(0, i0 - 1 + k))
      wts[i * 4 + k] = ws[k]
    }
  }
  return { idx, wts }
}

/** Görüntünün bir dikdörtgenini (görüntü sınırlarına kırpılmış) kopyalar. */
export function cropRaster(img: RasterImage, r: { x: number; y: number; w: number; h: number }): RasterImage {
  const x0 = Math.max(0, Math.floor(r.x))
  const y0 = Math.max(0, Math.floor(r.y))
  const w = Math.max(1, Math.min(img.width, Math.ceil(r.x + r.w)) - x0)
  const h = Math.max(1, Math.min(img.height, Math.ceil(r.y + r.h)) - y0)
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) data.set(img.data.subarray(((y0 + y) * img.width + x0) * 4, ((y0 + y) * img.width + x0 + w) * 4), y * w * 4)
  return { data, width: w, height: h }
}

/**
 * Görüntüyü gri tonlamada kübik (yumuşak) büyütür. Düşük çözünürlüklü ekran görüntüsündeki / fotoğraftaki sık karekodda
 * modüller 2-3 pikselde kalınca JPEG bozulmasıyla çözülemiyor; kübik büyütme çözücünün eşiklemesine yardım ediyor
 * (en yakın komşu ya da çift doğrusal büyütme çoğu ölçekte işe yaramıyor).
 */
export function upscaleSmooth(img: RasterImage, factor: number): RasterImage {
  const sw = img.width
  const sh = img.height
  const w = Math.round(sw * factor)
  const h = Math.round(sh * factor)
  const gray = new Float32Array(sw * sh)
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) gray[i] = 0.299 * img.data[p] + 0.587 * img.data[p + 1] + 0.114 * img.data[p + 2]
  // Önce yatay, sonra dikey
  const cx = cubicTable(sw, w, factor)
  const rows = new Float32Array(w * sh)
  for (let y = 0; y < sh; y++) {
    const r = y * sw
    for (let x = 0; x < w; x++) {
      const k = x * 4
      rows[y * w + x] =
        gray[r + cx.idx[k]] * cx.wts[k] +
        gray[r + cx.idx[k + 1]] * cx.wts[k + 1] +
        gray[r + cx.idx[k + 2]] * cx.wts[k + 2] +
        gray[r + cx.idx[k + 3]] * cx.wts[k + 3]
    }
  }
  const cy = cubicTable(sh, h, factor)
  const out = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) {
    const k = y * 4
    const r0 = cy.idx[k] * w
    const r1 = cy.idx[k + 1] * w
    const r2 = cy.idx[k + 2] * w
    const r3 = cy.idx[k + 3] * w
    const [w0, w1, w2, w3] = [cy.wts[k], cy.wts[k + 1], cy.wts[k + 2], cy.wts[k + 3]]
    for (let x = 0; x < w; x++) {
      const v = rows[r0 + x] * w0 + rows[r1 + x] * w1 + rows[r2 + x] * w2 + rows[r3 + x] * w3
      const d = (y * w + x) * 4
      out[d] = out[d + 1] = out[d + 2] = v
      out[d + 3] = 255
    }
  }
  return { data: out, width: w, height: h }
}
