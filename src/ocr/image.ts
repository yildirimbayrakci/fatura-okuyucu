// Basit görüntü işlemleri (3 kanallı, satır sıralı Uint8Array). Kanal sırası çağırana bağlıdır.

import { dist, type Pt } from './geometry'

export interface Img3 {
  data: Uint8Array
  width: number
  height: number
}

function clampi(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}

/** Çift doğrusal (bilinear) örnekleme; kenar dışı pikseller kenardan kopyalanır (BORDER_REPLICATE). */
function sample(img: Img3, x: number, y: number, out: Uint8Array, o: number) {
  const { width: w, height: h, data } = img
  const xf = clampi(x, 0, w - 1)
  const yf = clampi(y, 0, h - 1)
  const x0 = Math.floor(xf)
  const y0 = Math.floor(yf)
  const x1 = Math.min(x0 + 1, w - 1)
  const y1 = Math.min(y0 + 1, h - 1)
  const ax = xf - x0
  const ay = yf - y0
  const i00 = (y0 * w + x0) * 3
  const i10 = (y0 * w + x1) * 3
  const i01 = (y1 * w + x0) * 3
  const i11 = (y1 * w + x1) * 3
  for (let c = 0; c < 3; c++) {
    const top = data[i00 + c] * (1 - ax) + data[i10 + c] * ax
    const bot = data[i01 + c] * (1 - ax) + data[i11 + c] * ax
    out[o + c] = Math.round(top * (1 - ay) + bot * ay)
  }
}

/** OpenCV INTER_LINEAR ile aynı piksel merkezi hizalaması. */
export function resize(img: Img3, w: number, h: number): Img3 {
  const out = new Uint8Array(w * h * 3)
  const sx = img.width / w
  const sy = img.height / h
  for (let y = 0; y < h; y++) {
    const srcY = (y + 0.5) * sy - 0.5
    for (let x = 0; x < w; x++) sample(img, (x + 0.5) * sx - 0.5, srcY, out, (y * w + x) * 3)
  }
  return { data: out, width: w, height: h }
}

/** Döndürülmüş dikdörtgeni (sol-üst, sağ-üst, sağ-alt, sol-alt) düz bir görüntüye çıkarır (get_rotate_crop_image). */
export function cropQuad(img: Img3, quad: Pt[]): Img3 {
  const [p0, p1, p2, p3] = quad
  const w = Math.max(1, Math.floor(Math.max(dist(p0, p1), dist(p2, p3))))
  const h = Math.max(1, Math.floor(Math.max(dist(p0, p3), dist(p1, p2))))
  const out = new Uint8Array(w * h * 3)
  for (let v = 0; v < h; v++) {
    const t = h > 1 ? v / h : 0
    // Sol ve sağ kenar boyunca doğrusal enterpolasyon (dörtgen için yaklaşık perspektif)
    const lx = p0[0] + (p3[0] - p0[0]) * t
    const ly = p0[1] + (p3[1] - p0[1]) * t
    const rx = p1[0] + (p2[0] - p1[0]) * t
    const ry = p1[1] + (p2[1] - p1[1]) * t
    for (let u = 0; u < w; u++) {
      const s = w > 1 ? u / w : 0
      sample(img, lx + (rx - lx) * s, ly + (ry - ly) * s, out, (v * w + u) * 3)
    }
  }
  const crop = { data: out, width: w, height: h }
  return h / w >= 1.5 ? rotate90ccw(crop) : crop
}

export function rotate90ccw(img: Img3): Img3 {
  const { width: w, height: h, data } = img
  const out = new Uint8Array(w * h * 3)
  // np.rot90: yeni(y=w-1-x, x=y)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const s = (y * w + x) * 3
      const d = ((w - 1 - x) * h + y) * 3
      out[d] = data[s]
      out[d + 1] = data[s + 1]
      out[d + 2] = data[s + 2]
    }
  }
  return { data: out, width: h, height: w }
}

export function rotate180(img: Img3): Img3 {
  const n = img.width * img.height
  const out = new Uint8Array(n * 3)
  for (let i = 0; i < n; i++) {
    const s = i * 3
    const d = (n - 1 - i) * 3
    out[d] = img.data[s]
    out[d + 1] = img.data[s + 1]
    out[d + 2] = img.data[s + 2]
  }
  return { ...img, data: out }
}

/**
 * Görüntüyü modele uygun NCHW Float32'ye yazar: (x/255 - 0.5) / 0.5.
 * Kaynak RGB ise swapToBgr=true verilmelidir (PaddleOCR modelleri BGR ile eğitildi).
 */
export function writeNormalized(img: Img3, dst: Float32Array, offset: number, dstW: number, dstH: number, swapToBgr: boolean) {
  const plane = dstW * dstH
  const { width: w, height: h, data } = img
  for (let y = 0; y < Math.min(h, dstH); y++) {
    for (let x = 0; x < Math.min(w, dstW); x++) {
      const s = (y * w + x) * 3
      const d = offset + y * dstW + x
      const c0 = data[s]
      const c1 = data[s + 1]
      const c2 = data[s + 2]
      dst[d] = ((swapToBgr ? c2 : c0) / 255 - 0.5) / 0.5
      dst[d + plane] = (c1 / 255 - 0.5) / 0.5
      dst[d + 2 * plane] = ((swapToBgr ? c0 : c2) / 255 - 0.5) / 0.5
    }
  }
}
