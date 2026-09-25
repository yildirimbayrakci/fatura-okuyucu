// Mavi mürekkep okuma (ör. araç satış sözleşmesine basılan belge no damgası): bölgedeki mavi mürekkep koyu, siyah baskı ve
// kağıt beyaz yapılır; böylece damganın üstüne binen siyah yazılar (başlık, "MODELİ" satırı) okumayı bozmaz.

import sharp from 'sharp'
import type { Img3 } from './image'
import type { CropRect, OcrResult, PaddleOcr } from './paddle'

/** Maviliği (B − max(R, G)) koyuluğa çevirir; sonuç gri tonlu, 3 kanala çoğaltılmış görüntüdür. */
export function blueInkImage(img: Img3): Img3 {
  const n = img.width * img.height
  const blue = new Int16Array(n)
  const hist = new Uint32Array(256)
  for (let i = 0, o = 0; i < n; i++, o += 3) {
    const b = img.data[o + 2] - Math.max(img.data[o], img.data[o + 1])
    blue[i] = b
    if (b > 0) hist[Math.min(255, b)]++
  }
  // Mürekkebin tipik maviliği: mavi piksellerin üst %2'si (soluk damgada da tam koyuluk)
  let positives = 0
  for (let v = 1; v < 256; v++) positives += hist[v]
  let top = 60
  for (let v = 255, acc = 0; v > 0; v--) {
    acc += hist[v]
    if (acc >= positives * 0.02) {
      top = v
      break
    }
  }
  const lo = 12
  const hi = Math.max(lo + 18, top * 0.7)
  const out = new Uint8Array(n * 3)
  for (let i = 0, o = 0; i < n; i++, o += 3) {
    const t = Math.min(1, Math.max(0, (blue[i] - lo) / (hi - lo)))
    const g = Math.round(255 * (1 - t))
    out[o] = out[o + 1] = out[o + 2] = g
  }
  return { data: out, width: img.width, height: img.height }
}

/** Bölge OCR için en fazla bu genişliğe küçültülür (tam çözünürlükte damga rakamları gereğinden büyük gelir). */
const TARGET_WIDTH = 1200

/** Tam çözünürlüklü fotoğrafın bir bölgesindeki mavi yazıları okur; satırlar özgün fotoğraf koordinatlarında döner. */
export async function recognizeBlue(engine: PaddleOcr, full: Img3, r: CropRect): Promise<OcrResult> {
  const t0 = performance.now()
  const x0 = Math.max(0, Math.floor(r.x))
  const y0 = Math.max(0, Math.floor(r.y))
  const cw = Math.max(1, Math.min(full.width, Math.ceil(r.x + r.w)) - x0)
  const ch = Math.max(1, Math.min(full.height, Math.ceil(r.y + r.h)) - y0)
  const scale = Math.min(1, TARGET_WIDTH / cw)
  const ow = Math.max(32, Math.round(cw * scale))
  const oh = Math.max(32, Math.round(ch * scale))
  const data = await sharp(full.data, { raw: { width: full.width, height: full.height, channels: 3 } })
    .extract({ left: x0, top: y0, width: cw, height: ch })
    .resize(ow, oh, { kernel: 'lanczos3', fit: 'fill' })
    .raw()
    .toBuffer()
  const img = blueInkImage({ data: new Uint8Array(data.buffer, data.byteOffset, data.length), width: ow, height: oh })
  const load = performance.now() - t0
  const res = await engine.recognize(img)
  const s = ow / cw
  return {
    width: full.width,
    height: full.height,
    lines: res.lines.map((l) => ({ ...l, quad: l.quad.map(([x, y]) => [Math.round(x0 + x / s), Math.round(y0 + y / s)] as [number, number]) })),
    timings: { ...res.timings, load: Math.round(load) },
  }
}
