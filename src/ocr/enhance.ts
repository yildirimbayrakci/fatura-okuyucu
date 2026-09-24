// Soluk / gölgeli fiş görüntüsünü OCR için iyileştirme:
// 1) kağıt rengini yerel en büyük değerle tahmin edip görüntüyü ona böl (gölge ve ışık farkı gider),
// 2) seviyeleri gerip soluk mürekkebi koyulaştır, kağıdı beyaza çek,
// 3) hafif keskinleştir. Sonuç gri tonlu, 3 kanala çoğaltılmış görüntüdür.

import sharp from 'sharp'
import type { Img3 } from './image'

/** Ayrılabilir kayan pencere en büyük değeri (monoton kuyruk, O(n)). */
function maxFilter(src: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const tmp = new Uint8Array(w * h)
  const out = new Uint8Array(w * h)
  const dq = new Int32Array(Math.max(w, h) + 1)
  for (let y = 0; y < h; y++) {
    const row = y * w
    let head = 0
    let tail = 0
    for (let x = 0; x < w + r; x++) {
      if (x < w) {
        const v = src[row + x]
        while (tail > head && src[row + dq[tail - 1]] <= v) tail--
        dq[tail++] = x
      }
      const c = x - r
      if (c < 0) continue
      while (dq[head] < c - r) head++
      tmp[row + c] = src[row + dq[head]]
    }
  }
  for (let x = 0; x < w; x++) {
    let head = 0
    let tail = 0
    for (let y = 0; y < h + r; y++) {
      if (y < h) {
        const v = tmp[y * w + x]
        while (tail > head && tmp[dq[tail - 1] * w + x] <= v) tail--
        dq[tail++] = y
      }
      const c = y - r
      if (c < 0) continue
      while (dq[head] < c - r) head++
      out[c * w + x] = tmp[dq[head] * w + x]
    }
  }
  return out
}

/** Beyaz kabul edilen oran eşiği (bunun üstü kağıt). */
const PAPER = 0.93
/** Soluk mürekkebi koyulaştıran üs. */
const GAMMA = 1.7

export async function enhanceForOcr(img: Img3): Promise<Img3> {
  const { width: w, height: h, data } = img
  const n = w * h
  const grey = new Uint8Array(n)
  for (let i = 0, j = 0; i < n; i++, j += 3) grey[i] = (data[j] * 299 + data[j + 1] * 587 + data[j + 2] * 114) / 1000

  // Kağıt rengi: yazıdan kalın bir pencerede en açık değer, sonra yumuşatma
  const r = Math.max(6, Math.round(Math.min(w, h) / 60))
  const bgMax = maxFilter(grey, w, h, r)
  const bg = await sharp(bgMax, { raw: { width: w, height: h, channels: 1 } })
    .blur(Math.max(2, r / 2))
    .raw()
    .toBuffer()

  // Oran (mürekkep < 1, kağıt ≈ 1) ve en koyu %1'lik dilim
  const ratio = new Float32Array(n)
  const hist = new Uint32Array(256)
  for (let i = 0; i < n; i++) {
    const v = Math.min(1, grey[i] / Math.max(8, bg[i]))
    ratio[i] = v
    hist[Math.min(255, Math.round(v * 255))]++
  }
  let acc = 0
  let lo = 0
  for (let b = 0; b < 256; b++) {
    acc += hist[b]
    if (acc >= n * 0.01) {
      lo = b / 255
      break
    }
  }
  lo = Math.min(lo, PAPER - 0.2)

  const out = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    const v = Math.min(1, Math.max(0, (ratio[i] - lo) / (PAPER - lo)))
    out[i] = Math.round(Math.pow(v, GAMMA) * 255)
  }
  const sharp1 = await sharp(out, { raw: { width: w, height: h, channels: 1 } })
    .sharpen({ sigma: 0.8 })
    .raw()
    .toBuffer()
  const rgb = new Uint8Array(n * 3)
  for (let i = 0, j = 0; i < n; i++, j += 3) rgb[j] = rgb[j + 1] = rgb[j + 2] = sharp1[i]
  return { data: rgb, width: w, height: h }
}
