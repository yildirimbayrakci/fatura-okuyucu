// OCR satırlarından fiş bölgelerini ayırma.
// Her fişte bir kez geçen "TOPLAM" satırı çapa alınır; çapanın sütunu ve üstündeki başlık bloğu
// (vergi dairesi / VKN satırı ve onun üstündeki sık satırlar) fişin sınırlarını belirler.
// Aynı fotoğrafta yan yana ve alt alta birden çok fiş olabilir.

export type Pt = [number, number]

export interface OcrLineIn {
  quad: Pt[]
  text: string
  score: number
}

export interface Box {
  x1: number
  y1: number
  x2: number
  y2: number
  cx: number
  cy: number
  h: number
  angle: number
  text: string
  /** Eşleştirme için katlanmış metin: büyük harf, Türkçe karakterler sadeleştirilmiş. */
  fold: string
  score: number
}

export interface ReceiptRegion {
  boxes: Box[]
  x1: number
  y1: number
  x2: number
  y2: number
}

const ALLOWED = /[^\p{Script=Latin}\p{N}\s.,:;/\\\-*+%#&()'"!?@$=_<>|]/gu

export function cleanOcrText(s: string): string {
  return s.replace(ALLOWED, '').replace(/\s+/g, ' ').trim()
}

const FOLD: Record<string, string> = { İ: 'I', I: 'I', ı: 'I', Ş: 'S', ş: 'S', $: 'S', Ğ: 'G', ğ: 'G', Ü: 'U', ü: 'U', Ö: 'O', ö: 'O', Ç: 'C', ç: 'C' }

export function foldReceipt(s: string): string {
  let out = ''
  for (const ch of s) out += FOLD[ch] ?? ch
  return out
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim()
}

export function toBoxes(lines: OcrLineIn[], minScore = 0.55): Box[] {
  const out: Box[] = []
  for (const l of lines) {
    if (l.score < minScore || l.quad.length < 4) continue
    const text = cleanOcrText(l.text)
    if (!text) continue
    const xs = l.quad.map((p) => p[0])
    const ys = l.quad.map((p) => p[1])
    const [q0, q1, q2, q3] = l.quad
    const h = (Math.hypot(q3[0] - q0[0], q3[1] - q0[1]) + Math.hypot(q2[0] - q1[0], q2[1] - q1[1])) / 2
    const x1 = Math.min(...xs)
    const y1 = Math.min(...ys)
    const x2 = Math.max(...xs)
    const y2 = Math.max(...ys)
    out.push({
      x1,
      y1,
      x2,
      y2,
      cx: (x1 + x2) / 2,
      cy: (y1 + y2) / 2,
      h: Math.max(1, h),
      angle: Math.atan2(q1[1] - q0[1], q1[0] - q0[0]),
      text,
      fold: foldReceipt(text),
      score: l.score,
    })
  }
  return out
}

export function median(values: number[]): number {
  if (!values.length) return 0
  const s = values.slice().sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

export const TOTAL_LABEL = /^TOP(?:LAM)?(?![A-Z])(?!\s*KDV)/
export const AMOUNT_RE = /[*+'"´`×]?\s*(-?\d{1,3}(?:[.,]\d{3})+|-?\d+)[.,](\d{2})(?!\d)/
// "T.C." yalnız ardından 11 hane geliyorsa (banka adındaki "T.C. ZİRAAT" sayılmasın)
const TAX_LINE = /\bV\s*\.?\s*D\b|VERG[I1]|DA[I1]RE|\bVKN\b|\bTCKN\b|\bT\.?\s*C\.?\s*[:.]?\s*\d{11}\b|(?<![\dA-Z])\d{10,11}(?![\dA-Z])|(?<![\dA-Z])\d{3}\s\d{3}\s\d{4,5}(?![\dA-Z])/
const FIS_LABEL = /\bF[I1]S?\s*N[O0U]\b/

interface Seed {
  y: number
  x1: number
  x2: number
  lo: number
  hi: number
  /** Fişin başladığı y (başlık bloğunun üstü). */
  start: number
  /** Fişin bittiği y (alttaki fişin başlangıcı). */
  end: number
}

function rowMates(boxes: Box[], b: Box, maxGap: number): Box[] {
  return boxes.filter((o) => o !== b && Math.abs(o.cy - b.cy) < 0.6 * Math.max(o.h, b.h) && o.x1 > b.x1 && o.x1 - b.x2 < maxGap)
}

/** Aynı sütun: fişlerin metin genişlikleri (genişletilmemiş) belirgin biçimde kesişiyor. */
const sameCol = (a: Seed, b: Seed) => Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1) > 0.3 * Math.min(a.x2 - a.x1, b.x2 - b.x1)
const inX = (s: Seed, b: Box) => b.cx >= s.lo && b.cx <= s.hi
/** Fişin kendi metin genişliği içinde (komşu fişlerin satırları karışmasın). */
const inCore = (s: Seed, b: Box) => b.cx >= s.x1 - 0.15 * (s.x2 - s.x1) && b.cx <= s.x2 + 0.15 * (s.x2 - s.x1)

/** Fotoğraftaki fiş bölgeleri (soldan sağa, yukarıdan aşağı). */
export function segmentReceipts(boxes: Box[], debug?: (msg: string) => void): ReceiptRegion[] {
  if (!boxes.length) return []
  const H = median(boxes.map((b) => b.h))

  // 1) Çapalar: TOPLAM satırları; TOPLAM'ı okunamamış fişler için "FİŞ NO" satırları.
  let seeds: Seed[] = []
  const addSeed = (label: Box) => {
    const mates = rowMates(boxes, label, 14 * H).filter((m) => AMOUNT_RE.test(m.fold))
    const x2 = Math.max(label.x2, ...mates.map((m) => m.x2), label.x1 + 9 * H)
    const w = x2 - label.x1
    const s: Seed = { y: label.cy, x1: label.x1, x2, lo: label.x1 - 0.3 * w, hi: x2 + 0.3 * w, start: 0, end: Infinity }
    // Aynı fişe ait ikinci çapa (ör. OCR satırı ikiye böldü) eklenmesin
    if (seeds.some((o) => Math.abs(o.y - s.y) < 2 * H && o.x1 < s.x2 && s.x1 < o.x2)) return
    seeds.push(s)
  }
  for (const b of boxes) if (TOTAL_LABEL.test(b.fold) && !/ARA\s*TOP/.test(b.fold)) addSeed(b)
  for (const b of boxes) {
    if (!FIS_LABEL.test(b.fold)) continue
    const covered = seeds.some((s) => inX(s, b) && s.y > b.cy && s.y - b.cy < 20 * H)
    if (!covered) addSeed(b)
  }
  seeds.sort((a, b) => a.y - b.y)

  // 2) Üstünde kendi fiş no'su / vergi satırı olmayan çapa, üstteki fişin devamıdır
  //    (ör. banka slibindeki "TOPLAM 400,00 TL"; sliplerde tarih de yazdığı için tarih sayılmaz).
  seeds = seeds.filter((s, k) => {
    const prev = seeds
      .slice(0, k)
      .filter((p) => sameCol(p, s) && p.y < s.y - 2 * H)
      .pop()
    if (!prev) return true
    return boxes.some((b) => inX(s, b) && b.cy > prev.y + 0.5 * H && b.cy < s.y && (FIS_LABEL.test(b.fold) || TAX_LINE.test(b.fold)))
  })
  if (!seeds.length) return []

  // 3) Her çapanın başlangıcı: üstündeki en yakın vergi satırı ve onun üstündeki sık başlık satırları.
  for (const [k, s] of seeds.entries()) {
    const prev = seeds
      .slice(0, k)
      .filter((p) => sameCol(p, s) && p.y < s.y - 2 * H)
      .pop()
    const floor = prev ? prev.y + 0.5 * H : -Infinity
    const above = boxes.filter((b) => inCore(s, b) && b.cy < s.y - 0.5 * H && b.cy > floor).sort((a, b) => a.cy - b.cy)
    const tax = [...above].reverse().find((b) => TAX_LINE.test(b.fold) && s.y - b.cy < 28 * H)
    if (tax) {
      let top = tax
      for (const b of [...above].reverse()) {
        if (b.cy >= tax.cy) continue
        if (top.y1 - b.y2 > 2.4 * H) break
        top = b
      }
      s.start = top.cy - 0.3 * H
    } else if (prev && above.length > 1) {
      // Vergi satırı yoksa: önceki fiş ile bu fiş arasındaki en büyük boşluk
      let gap = -Infinity
      let at = above[0].cy
      for (let i = 1; i < above.length; i++) {
        const g = above[i].y1 - above[i - 1].y2
        if (g > gap) {
          gap = g
          at = above[i].cy
        }
      }
      s.start = at - 0.3 * H
    } else {
      s.start = above.length ? Math.max(above[0].cy - 0.3 * H, s.y - 35 * H) : s.y - 0.5 * H
    }
  }
  // 4) Bitiş: alttaki (sütunu kesişen) ilk fişin başlangıcı.
  for (const s of seeds) {
    const below = seeds.filter((t) => t !== s && t.y > s.y + 2 * H && sameCol(s, t))
    s.end = below.length ? Math.min(...below.map((t) => t.start)) : Infinity
  }

  if (debug) for (const s of seeds) debug(`seed y=${Math.round(s.y)} x=${Math.round(s.x1)}-${Math.round(s.x2)} start=${Math.round(s.start)} end=${Math.round(s.end)}`)

  // 5) Kutu ataması: dikey aralığı ve sütunu kutuyu kapsayan fişlerden merkezi en yakın olanı.
  const assigned = new Map<Seed, Box[]>(seeds.map((s) => [s, []]))
  for (const b of boxes) {
    const cands = seeds.filter((s) => inX(s, b) && b.cy >= s.start && b.cy < s.end)
    if (!cands.length) continue
    const best = cands.reduce((a, s) => (Math.abs((s.x1 + s.x2) / 2 - b.cx) < Math.abs((a.x1 + a.x2) / 2 - b.cx) ? s : a))
    assigned.get(best)!.push(b)
  }

  const regions: ReceiptRegion[] = []
  for (const s of seeds) {
    const bs = assigned.get(s)!
    if (bs.length < 3) continue
    regions.push({
      boxes: bs,
      x1: Math.min(...bs.map((b) => b.x1)),
      y1: Math.min(...bs.map((b) => b.y1)),
      x2: Math.max(...bs.map((b) => b.x2)),
      y2: Math.max(...bs.map((b) => b.y2)),
    })
  }
  const W = Math.max(...boxes.map((b) => b.x2))
  return regions.sort((a, b) => Math.round(a.y1 / (W / 3)) - Math.round(b.y1 / (W / 3)) || a.x1 - b.x1)
}

/** Fiş içindeki kutuları eğim düzeltmesi yaparak satırlara gruplar. */
export function groupRows(boxes: Box[]): Box[][] {
  if (!boxes.length) return []
  const H = median(boxes.map((b) => b.h))
  const long = boxes.filter((b) => b.x2 - b.x1 > 4 * H).map((b) => b.angle)
  const a = long.length ? median(long) : 0
  const cos = Math.cos(-a)
  const sin = Math.sin(-a)
  const items = boxes
    .map((b) => ({ b, x: b.cx * cos - b.cy * sin, y: b.cx * sin + b.cy * cos }))
    .sort((p, q) => p.y - q.y)
  const rows: { y: number; list: typeof items }[] = []
  for (const it of items) {
    const row = rows.length ? rows[rows.length - 1] : undefined
    if (row && Math.abs(it.y - row.y) < 0.5 * Math.max(H, it.b.h)) {
      row.list.push(it)
      row.y = row.list.reduce((s, p) => s + p.y, 0) / row.list.length
    } else {
      rows.push({ y: it.y, list: [it] })
    }
  }
  return rows.map((r) => r.list.sort((p, q) => p.x - q.x).map((p) => p.b))
}
