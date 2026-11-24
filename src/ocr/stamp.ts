// Mavi mürekkep okuma (ör. araç satış sözleşmesine basılan belge no damgası): bölgedeki mavi mürekkep koyu, siyah baskı ve
// kağıt beyaz yapılır; böylece damganın üstüne binen siyah yazılar (başlık, "MODELİ" satırı) okumayı bozmaz.

import sharp from 'sharp'
import { readStamp } from '../core/vehicle'
import type { Pt } from './geometry'
import type { Img3 } from './image'
import type { CropRect, OcrLine, OcrResult, PaddleOcr } from './paddle'

/** Maviliğin koyuluğa çevrildiği aralık: lo (mutlak) altı kağıt, mürekkebin tipik maviliğinin hi katı üstü tam koyu. */
export interface BlueLevels {
  /** Kağıt sayılan maviliğin üst sınırı: sabit değer ya da tipik maviliğin oranı (loRel) */
  lo?: number
  loRel?: number
  hiRel?: number
}

/** Maviliği (B − max(R, G)) koyuluğa çevirir; sonuç gri tonlu, 3 kanala çoğaltılmış görüntüdür. */
export function blueInkImage(img: Img3, levels: BlueLevels = {}): Img3 {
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
  const lo = Math.max(levels.lo ?? 12, top * (levels.loRel ?? 0))
  const hi = Math.max(lo + 18, top * (levels.hiRel ?? 0.7))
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
  const color: Img3 = { data: new Uint8Array(data.buffer, data.byteOffset, data.length), width: ow, height: oh }
  const img = blueInkImage(color)
  const load = performance.now() - t0
  const res = await engine.recognize(img)
  let lines = res.lines
  const whole = stampDigits(lines)
  if (!whole || whole.length < 5) lines = (await readBands(engine, img)) ?? (await readFaint(engine, color)) ?? lines
  const s = ow / cw
  return {
    width: full.width,
    height: full.height,
    lines: lines.map((l) => ({ ...l, quad: l.quad.map(([x, y]) => [Math.round(x0 + x / s), Math.round(y0 + y / s)] as [number, number]) })),
    timings: { ...res.timings, load: Math.round(load) },
  }
}

const stampDigits = (lines: OcrLine[]) => readStamp(lines.map((l) => ({ text: l.text, x: Math.min(...l.quad.map((p) => p[0])) })))?.digits

/** Şerit yüksekliği ve adımı (bölge yüksekliğinin oranı) */
const BAND_H = 0.4
const BAND_STEP = 0.1

/**
 * Bölge bütün olarak okunamadıysa üst üste binen yatay şeritler halinde okunur: damganın üstüne başka bir mavi yazı
 * (ör. elle basılan "06 Ekim 2026" tarih damgası) bindiğinde algılayıcı ikisini tek kutu yapar ve numara okunamaz; şeritte
 * ayrı kutulara düşerler. En az iki şeridin aynı 5 haneyi okuması gerekir (tek şerit, kesilmiş rakamlardan yanlış okuyabilir).
 * Seçilen şeridin satırları bölge görüntüsü koordinatlarında döner.
 */
async function readBands(engine: PaddleOcr, img: Img3): Promise<OcrLine[] | undefined> {
  const { width: w, height: h } = img
  const bh = Math.round(h * BAND_H)
  if (bh < 32) return undefined
  const votes = new Map<string, { n: number; lines: OcrLine[] }>()
  for (let y = 0; y + bh <= h; y += Math.max(1, Math.round(h * BAND_STEP))) {
    const band = { data: img.data.slice(y * w * 3, (y + bh) * w * 3), width: w, height: bh }
    const r = await engine.recognize(band)
    const d = stampDigits(r.lines)
    if (d?.length !== 5) continue
    const v = votes.get(d) ?? { n: 0, lines: r.lines.map((l) => ({ ...l, quad: l.quad.map(([x, py]) => [x, py + y] as Pt) })) }
    v.n++
    votes.set(d, v)
  }
  const best = [...votes.values()].sort((a, b) => b.n - a.n)[0]
  return best && best.n >= 2 ? best.lines : undefined
}

/**
 * Soluk, açık mavi damga için maviliği güçlendirilmiş görüntü: tam koyuluk mavi piksellerin %90'ında (tek bir koyu rakam
 * ölçeği belirlemesin), gamma 0,5 ile açık mürekkep koyulaştırılır. Yalnız damganın yerini bulmak için: açık mürekkebin ince
 * çizgileri burada da kopabiliyor ("2" -> "4").
 */
export function faintBlueImage(img: Img3): Img3 {
  const n = img.width * img.height
  const blue = new Int16Array(n)
  const vals: number[] = []
  for (let i = 0, o = 0; i < n; i++, o += 3) {
    const b = img.data[o + 2] - Math.max(img.data[o], img.data[o + 1])
    blue[i] = b
    if (b > 8) vals.push(b)
  }
  vals.sort((a, b) => a - b)
  const lo = 6
  const hi = Math.max(lo + 10, vals.length ? vals[Math.floor(vals.length * 0.9)] : 60)
  const out = new Uint8Array(n * 3)
  for (let i = 0, o = 0; i < n; i++, o += 3) {
    const t = Math.min(1, Math.max(0, (blue[i] - lo) / (hi - lo))) ** 0.5
    out[o] = out[o + 1] = out[o + 2] = Math.round(255 * (1 - t))
  }
  return { data: out, width: img.width, height: img.height }
}

/** Kırmızı kanal (mavi mürekkep bu kanalda koyu, kağıt açık) gri görüntü olarak */
function redImage(img: Img3): Img3 {
  const out = new Uint8Array(img.data.length)
  for (let o = 0; o < out.length; o += 3) out[o] = out[o + 1] = out[o + 2] = img.data[o]
  return { data: out, width: img.width, height: img.height }
}

/** Dörtgeni merkezinden büyütür (yükseklik iki kat payla: eğik damgada rakam uçları kesilmesin) */
function growQuad(q: Pt[], k: number): Pt[] {
  const cx = q.reduce((s, p) => s + p[0], 0) / q.length
  const cy = q.reduce((s, p) => s + p[1], 0) / q.length
  return q.map(([x, y]) => [Math.round(cx + (x - cx) * (1 + k)), Math.round(cy + (y - cy) * (1 + 2 * k))] as Pt)
}

/**
 * Son çare (bütün ve şerit okumaları sonuç vermediyse; soluk, açık mavi damga): damganın yeri güçlendirilmiş mavilik
 * görüntüsünde bulunur, numara o dörtgenden özgün renkli görüntüde okunur (gözle okunduğu gibi). Renkli ve kırmızı kanal
 * okumaları aynı 5 haneyi vermeli; sonuç yine de tahmin sayılır (guess): belge no doldurulur ama kontrol uyarısıyla.
 */
async function readFaint(engine: PaddleOcr, color: Img3): Promise<OcrLine[] | undefined> {
  const quads = await engine.detectQuads(faintBlueImage(color))
  const red = redImage(color)
  for (const q of quads) {
    const g = growQuad(q, 0.08)
    const [c] = await engine.readQuads(color, [g])
    const [r] = await engine.readQuads(red, [g])
    const d = readStamp([{ text: c.text, x: 0 }])?.digits
    if (d?.length !== 5 || readStamp([{ text: r.text, x: 0 }])?.digits !== d) continue
    return [{ quad: g, text: c.text, score: Math.min(c.score, r.score), guess: true }]
  }
  return undefined
}
