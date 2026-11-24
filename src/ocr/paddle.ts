// PaddleOCR (PP-OCRv6, çok dilli) ONNX çıkarımı: metin algılama (DB) -> yön sınıflandırma -> tanıma (CTC).
// RapidOCR'ın Python ön/son işlemesinin TypeScript karşılığıdır. Tamamen yerel çalışır.

import { readFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as ort from 'onnxruntime-node'
import sharp from 'sharp'
import { enhanceForOcr } from './enhance'
import { expandRect, minAreaRect, meanInQuad, orderClockwise, type Pt } from './geometry'
import { cropQuad, resize, rotate180, writeNormalized, type Img3 } from './image'

export interface OcrLine {
  /** Sol-üst, sağ-üst, sağ-alt, sol-alt (özgün fotoğraf koordinatları). */
  quad: Pt[]
  text: string
  score: number
  /** Damga okumasında: soluk damgadan tahmin (kesin sayılmaz, kullanıcıya kontrol ettirilir) */
  guess?: boolean
}

export interface OcrResult {
  /** Özgün (EXIF'e göre döndürülmüş) fotoğraf boyutu. */
  width: number
  height: number
  lines: OcrLine[]
  timings: { load: number; det: number; cls: number; rec: number }
}

export interface LoadedImage {
  /** İşlenen (en uzun kenarı en fazla maxSide) RGB görüntü. */
  img: Img3
  origWidth: number
  origHeight: number
}

const DET_LIMIT_MIN = 736
const DET_THRESH = 0.3
const DET_BOX_THRESH = 0.5
const DET_UNCLIP = 1.6
const DET_MAX_CANDIDATES = 1000
const REC_H = 48
const REC_W = 320
const CLS_W = 192
const BATCH = 6
const TEXT_SCORE = 0.5

/**
 * Fotoğrafı yükler, EXIF yönünü düzeltir, en uzun kenarı maxSide'a indirir. Yol verilirse dosya önce belleğe okunur: sharp (libvips)
 * Windows'ta 260 karakterden uzun yolları açamıyor ("Input file is missing"), Node'un fs'i açabiliyor.
 */
export async function loadImage(source: string | Buffer, maxSide = 2000): Promise<LoadedImage> {
  const input = typeof source === 'string' ? await readFile(source) : source
  const meta = await sharp(input, { failOn: 'none' }).metadata()
  const swap = (meta.orientation ?? 1) >= 5
  const origWidth = (swap ? meta.height : meta.width) ?? 0
  const origHeight = (swap ? meta.width : meta.height) ?? 0
  const { data, info } = await sharp(input, { failOn: 'none' })
    .rotate()
    .resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true, kernel: 'linear' })
    .removeAlpha()
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true })
  return { img: { data: new Uint8Array(data.buffer, data.byteOffset, data.length), width: info.width, height: info.height }, origWidth, origHeight }
}

export interface CropRect {
  x: number
  y: number
  w: number
  h: number
}

/** İkinci okumada fiş bu genişliğe ölçeklenir (fiş satırı ~40 karakter: karakter başına ~24 px). */
export const CROP_TARGET_WIDTH = 960
const CROP_MAX_PIXELS = 7_000_000

/**
 * Tam çözünürlüklü fotoğraftan fiş bölgesini (kenar payıyla) kesip hedef genişliğe ölçekler.
 * Dönen ölçek ve başlangıç noktası, satırları özgün koordinatlara çevirmek için kullanılır.
 */
export async function cropForOcr(full: Img3, r: CropRect, targetWidth = CROP_TARGET_WIDTH): Promise<{ img: Img3; x0: number; y0: number; scale: number }> {
  const mx = r.w * 0.06
  const my = Math.max(r.h * 0.04, r.w * 0.1)
  const x0 = Math.max(0, Math.floor(r.x - mx))
  const y0 = Math.max(0, Math.floor(r.y - my))
  const x1 = Math.min(full.width, Math.ceil(r.x + r.w + mx))
  const y1 = Math.min(full.height, Math.ceil(r.y + r.h + my))
  const cw = Math.max(1, x1 - x0)
  const ch = Math.max(1, y1 - y0)
  let scale = Math.min(3, Math.max(0.5, targetWidth / cw))
  if (cw * ch * scale * scale > CROP_MAX_PIXELS) scale = Math.sqrt(CROP_MAX_PIXELS / (cw * ch))
  const ow = Math.max(32, Math.round(cw * scale))
  const oh = Math.max(32, Math.round(ch * scale))
  const data = await sharp(full.data, { raw: { width: full.width, height: full.height, channels: 3 } })
    .extract({ left: x0, top: y0, width: cw, height: ch })
    .resize(ow, oh, { kernel: 'lanczos3', fit: 'fill' })
    .raw()
    .toBuffer()
  return { img: { data: new Uint8Array(data.buffer, data.byteOffset, data.length), width: ow, height: oh }, x0, y0, scale: ow / cw }
}

export class PaddleOcr {
  private constructor(
    private readonly det: ort.InferenceSession,
    private readonly cls: ort.InferenceSession,
    private readonly rec: ort.InferenceSession,
    private readonly dict: string[],
  ) {}

  static async create(modelDir: string): Promise<PaddleOcr> {
    const opts: ort.InferenceSession.SessionOptions = { graphOptimizationLevel: 'all', executionProviders: ['cpu'] }
    const [det, cls, rec] = await Promise.all([
      ort.InferenceSession.create(join(modelDir, 'PP-OCRv6_det_small.onnx'), opts),
      ort.InferenceSession.create(join(modelDir, 'ch_ppocr_mobile_v2.0_cls_mobile.onnx'), opts),
      ort.InferenceSession.create(join(modelDir, 'PP-OCRv6_rec_small.onnx'), opts),
    ])
    // CRLF de kabul edilir: Windows'ta git (core.autocrlf) dosyayı CRLF ile çıkarabilir, "\r" her harfe eklenirdi
    const chars = readFileSync(join(modelDir, 'PP-OCRv6_rec_dict.txt'), 'utf8').split(/\r?\n/)
    if (chars[chars.length - 1] === '') chars.pop()
    // 0: CTC boşluğu (blank), sonda: boşluk karakteri
    return new PaddleOcr(det, cls, rec, ['', ...chars, ' '])
  }

  async recognizeFile(input: string | Buffer): Promise<OcrResult> {
    const t0 = performance.now()
    const loaded = await loadImage(input)
    const r = await this.recognize(loaded.img)
    const sx = loaded.origWidth / loaded.img.width
    const sy = loaded.origHeight / loaded.img.height
    return {
      width: loaded.origWidth,
      height: loaded.origHeight,
      lines: r.lines.map((l) => ({ ...l, quad: l.quad.map(([x, y]) => [Math.round(x * sx), Math.round(y * sy)] as Pt) })),
      timings: { ...r.timings, load: Math.round(performance.now() - t0 - r.timings.det - r.timings.cls - r.timings.rec) },
    }
  }

  /**
   * Fiş bölgesini tam çözünürlükten büyük boyutta yeniden okur (isteğe bağlı: soluk baskı iyileştirmesiyle).
   * Satırlar özgün fotoğraf koordinatlarında döner.
   */
  async recognizeCrop(full: Img3, region: CropRect, opts: { enhance?: boolean } = {}): Promise<OcrResult> {
    const t0 = performance.now()
    const crop = await cropForOcr(full, region)
    const img = opts.enhance ? await enhanceForOcr(crop.img) : crop.img
    const load = performance.now() - t0
    const r = await this.recognize(img)
    return {
      width: full.width,
      height: full.height,
      lines: r.lines.map((l) => ({
        ...l,
        quad: l.quad.map(([x, y]) => [Math.round(crop.x0 + x / crop.scale), Math.round(crop.y0 + y / crop.scale)] as Pt),
      })),
      timings: { ...r.timings, load: Math.round(load) },
    }
  }

  /** RGB görüntüde OCR; kutular görüntü koordinatlarında döner. */
  async recognize(img: Img3): Promise<{ lines: OcrLine[]; timings: { det: number; cls: number; rec: number } }> {
    let t = performance.now()
    const quads = await this.detect(img)
    const det = performance.now() - t
    t = performance.now()
    let crops = quads.map((q) => cropQuad(img, q))
    crops = await this.classify(crops)
    const cls = performance.now() - t
    t = performance.now()
    const texts = await this.recognizeCrops(crops)
    const rec = performance.now() - t
    const lines: OcrLine[] = []
    quads.forEach((quad, i) => {
      const r = texts[i]
      if (r.text.trim() && r.score >= TEXT_SCORE) lines.push({ quad, text: r.text, score: r.score })
    })
    return { lines, timings: { det: Math.round(det), cls: Math.round(cls), rec: Math.round(rec) } }
  }

  /** Yalnız metin kutuları (ör. bir görüntüde yer bulup başka bir görüntüden okumak için). */
  async detectQuads(img: Img3): Promise<Pt[][]> {
    return this.detect(img)
  }

  /** Verilen dörtgenlerdeki metin (algılama yapılmaz; dörtgen kesilip düzeltilerek okunur). */
  async readQuads(img: Img3, quads: Pt[][]): Promise<{ text: string; score: number }[]> {
    return this.recognizeCrops(await this.classify(quads.map((q) => cropQuad(img, q))))
  }

  private async detect(img: Img3): Promise<Pt[][]> {
    const { width: w, height: h } = img
    const ratio = Math.min(w, h) < DET_LIMIT_MIN ? DET_LIMIT_MIN / Math.min(w, h) : 1
    const rw = Math.max(32, Math.round(Math.floor(w * ratio) / 32) * 32)
    const rh = Math.max(32, Math.round(Math.floor(h * ratio) / 32) * 32)
    const input = new Float32Array(3 * rw * rh)
    writeNormalized(rw === w && rh === h ? img : resize(img, rw, rh), input, 0, rw, rh, true)
    const out = await this.det.run({ [this.det.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, rh, rw]) })
    const pred = out[this.det.outputNames[0]].data as Float32Array

    // İkili harita + 2x2 genişletme (cv2.dilate)
    const n = rw * rh
    const bin = new Uint8Array(n)
    for (let i = 0; i < n; i++) bin[i] = pred[i] > DET_THRESH ? 1 : 0
    const mask = new Uint8Array(n)
    for (let y = 0; y < rh; y++) {
      for (let x = 0; x < rw; x++) {
        const i = y * rw + x
        mask[i] = bin[i] | (x > 0 ? bin[i - 1] : 0) | (y > 0 ? bin[i - rw] : 0) | (x > 0 && y > 0 ? bin[i - rw - 1] : 0)
      }
    }

    // 8-komşuluklu bağlı bileşenler (findContours yerine)
    const labels = new Int32Array(n)
    const stack = new Int32Array(n)
    let count = 0
    for (let i = 0; i < n && count < DET_MAX_CANDIDATES; i++) {
      if (!mask[i] || labels[i]) continue
      count++
      let sp = 0
      stack[sp++] = i
      labels[i] = count
      while (sp) {
        const p = stack[--sp]
        const px = p % rw
        const py = (p - px) / rw
        for (let dy = -1; dy <= 1; dy++) {
          const ny = py + dy
          if (ny < 0 || ny >= rh) continue
          for (let dx = -1; dx <= 1; dx++) {
            const nx = px + dx
            if (nx < 0 || nx >= rw) continue
            const q = ny * rw + nx
            if (mask[q] && !labels[q]) {
              labels[q] = count
              stack[sp++] = q
            }
          }
        }
      }
    }
    // Her bileşen için satır uç noktaları (dışbükey zarf için yeterli)
    const pts: Pt[][] = Array.from({ length: count + 1 }, () => [])
    for (let y = 0; y < rh; y++) {
      let x = 0
      while (x < rw) {
        const l = labels[y * rw + x]
        if (!l) {
          x++
          continue
        }
        const start = x
        while (x + 1 < rw && labels[y * rw + x + 1] === l) x++
        pts[l].push([start, y], [x, y])
        x++
      }
    }

    const boxes: Pt[][] = []
    for (let l = 1; l <= count; l++) {
      if (pts[l].length < 2) continue
      const r = minAreaRect(pts[l])
      if (Math.min(r.width, r.height) < 3) continue
      if (meanInQuad(pred, rw, rh, r.points) < DET_BOX_THRESH) continue
      const d = (r.width * r.height * DET_UNCLIP) / (2 * (r.width + r.height))
      const ex = expandRect(r, d)
      if (Math.min(ex.width, ex.height) < 5) continue
      const scaled = ex.points.map(([x, y]) => [
        Math.min(Math.max(Math.round((x / rw) * w), 0), w - 1),
        Math.min(Math.max(Math.round((y / rh) * h), 0), h - 1),
      ]) as Pt[]
      const q = orderClockwise(scaled)
      const bw = Math.floor(Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]))
      const bh = Math.floor(Math.hypot(q[3][0] - q[0][0], q[3][1] - q[0][1]))
      if (bw <= 3 || bh <= 3) continue
      boxes.push(q)
    }
    // Yukarıdan aşağı, aynı satırda soldan sağa
    boxes.sort((a, b) => a[0][1] - b[0][1])
    const lineIds: number[] = []
    let line = 0
    boxes.forEach((b, i) => {
      if (i > 0 && b[0][1] - boxes[i - 1][0][1] >= 10) line++
      lineIds.push(line)
    })
    return boxes
      .map((b, i) => ({ b, l: lineIds[i] }))
      .sort((a, b) => a.l - b.l || a.b[0][0] - b.b[0][0])
      .map((x) => x.b)
  }

  private async classify(crops: Img3[]): Promise<Img3[]> {
    const out = crops.slice()
    for (let s = 0; s < crops.length; s += BATCH) {
      const batch = crops.slice(s, s + BATCH)
      const input = new Float32Array(batch.length * 3 * REC_H * CLS_W)
      batch.forEach((c, i) => {
        const rw = Math.min(CLS_W, Math.ceil(REC_H * (c.width / c.height)))
        writeNormalized(resize(c, rw, REC_H), input, i * 3 * REC_H * CLS_W, CLS_W, REC_H, true)
      })
      const res = await this.cls.run({ [this.cls.inputNames[0]]: new ort.Tensor('float32', input, [batch.length, 3, REC_H, CLS_W]) })
      const prob = res[this.cls.outputNames[0]].data as Float32Array
      batch.forEach((c, i) => {
        if (prob[i * 2 + 1] > prob[i * 2] && prob[i * 2 + 1] > 0.9) out[s + i] = rotate180(c)
      })
    }
    return out
  }

  private async recognizeCrops(crops: Img3[]): Promise<{ text: string; score: number }[]> {
    const results: { text: string; score: number }[] = crops.map(() => ({ text: '', score: 0 }))
    const order = crops.map((c, i) => ({ i, r: c.width / c.height })).sort((a, b) => a.r - b.r)
    for (let s = 0; s < order.length; s += BATCH) {
      const batch = order.slice(s, s + BATCH)
      const maxRatio = Math.max(REC_W / REC_H, ...batch.map((b) => b.r))
      const imgW = Math.floor(REC_H * maxRatio)
      const input = new Float32Array(batch.length * 3 * REC_H * imgW)
      batch.forEach((b, k) => {
        const c = crops[b.i]
        const rw = Math.min(imgW, Math.ceil(REC_H * b.r))
        writeNormalized(resize(c, rw, REC_H), input, k * 3 * REC_H * imgW, imgW, REC_H, true)
      })
      const res = await this.rec.run({ [this.rec.inputNames[0]]: new ort.Tensor('float32', input, [batch.length, 3, REC_H, imgW]) })
      const t = res[this.rec.outputNames[0]]
      const [, T, C] = t.dims as number[]
      const data = t.data as Float32Array
      batch.forEach((b, k) => {
        let text = ''
        let sum = 0
        let cnt = 0
        let prev = -1
        for (let step = 0; step < T; step++) {
          const base = (k * T + step) * C
          let best = 0
          let bestP = data[base]
          for (let c = 1; c < C; c++) {
            const p = data[base + c]
            if (p > bestP) {
              bestP = p
              best = c
            }
          }
          if (best !== 0 && best !== prev) {
            text += this.dict[best] ?? ''
            sum += bestP
            cnt++
          }
          prev = best
        }
        results[b.i] = { text, score: cnt ? sum / cnt : 0 }
      })
    }
    return results
  }
}
