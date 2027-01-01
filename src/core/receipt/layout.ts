// OCR satırlarından fiş bölgelerini ayırma.
// Her fişte bir kez geçen "TOPLAM" satırı çapa alınır; çapanın sütunu ve üstündeki başlık bloğu
// (vergi dairesi / VKN satırı ve onun üstündeki sık satırlar) fişin sınırlarını belirler.
// Aynı fotoğrafta yan yana ve alt alta birden çok fiş olabilir; aralarında fiş gibi basılmış e-Arşiv faturalar da
// (çapası "E-ARŞİV FATURA" başlığı / belge no satırı; içindeki TOPLAM satırları faturanındır).

export type Pt = [number, number]

export interface OcrLineIn {
  quad: Pt[]
  text: string
  score: number
  /** Damga okumasında: soluk damgadan tahmin (kesin sayılmaz) */
  guess?: boolean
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
  /** 'earsiv': yazar kasa / POS'tan fiş gibi basılmış e-Arşiv fatura (BİM, File, Pavo…); yoksa yazar kasa fişi */
  kind?: 'earsiv'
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

/** "TOPLAM" / "TOP"; OCR'da "T0PLAM", "10PLAN", kenarı kesik fişte "OPLAM" de olabiliyor. */
export const TOTAL_LABEL = /^(?:TOP(?:LAM)?|[T1I]?[O0]P[L1I][A4][MN])(?![A-Z])(?!\s*KDV)/
/** TOPLAM okunamamış fişin yedek çapası: "TOPKDV" / "TOP KDV" (kenarı kesik: "OPKDV") */
const VAT_LABEL = /^[T1I]?[O0]P\s*KDV\b/
export const AMOUNT_RE = /[*+'"´`×]?\s*(-?\d{1,3}(?:[.,]\d{3})+|-?\d+)[.,](\d{2})(?!\d)/
/** Yalnız tutar ("*1.050,00", "3.319,61 TL"); satırda başka yazı yok. */
const AMOUNT_ONLY = /^[^A-Z0-9]{0,3}\s*-?\d{1,3}(?:[.,]?\s?\d{3})*[.,]\s?\d{2}\s*(?:TL|T|E)?$/
// "T.C." yalnız ardından 11 hane geliyorsa (banka adındaki "T.C. ZİRAAT" sayılmasın)
const TAX_LINE = /\bV\s*\.?\s*D\b|VERG[I1]|DA[I1]RE|\bVKN\b|\bTCKN\b|\bT\.?\s*C\.?\s*[:.]?\s*\d{11}\b|(?<![\dA-Z])\d{10,11}(?![\dA-Z])|(?<![\dA-Z])\d{3}\s\d{3}\s\d{4,5}(?![\dA-Z])/
/** Banka slibi satırları: içlerindeki 10-11 haneli numaralar (işyeri no, RRN…) vergi no sayılmaz. */
const BANK_LINE = /[I1]S\s*YER|TERM[I1]NAL|BATCH|\bSTAN\b|\bRRN\b|REF\b|REFERANS|ONAY|\bAID\b|PROV|[I1]SLEM|\bPOS\b|\bSN\s*:/
/**
 * "FİŞ NO"; OCR'da baştaki "F" çoğu zaman düşüyor ya da bozuluyor ("IS NO", "rt$ NO", "HS-NO", "=is No"). "POS NO",
 * "İŞLEM NO", "SİPARİŞ NO" ve e-Arşiv fişindeki "S No" (sıra no) sayılmaz.
 */
export const FIS_LABEL = /\bF[I1]S?\s*N[O0U]\b|(?:^|[^A-Z0-9])(?!PO)[A-Z]{1,2}S\s*-?\s*N[O0U]\b/
/**
 * Fişin son satırları: EKÜ NO, Z NO, "MF" logosu + cihaz sicil no ("MF SD0024327007", "NF JH 20096270", "/F BCK 00007219",
 * "MFAU 0000015849"). Başlık bloğu yukarı doğru toplanırken bunlarda durulur: üstteki fişe aittirler.
 */
const RECEIPT_END = /\bEK[U]\s*N[O0U]|\bZ\s*N[O0U]\b|^\W{0,3}[A-Z]{0,2}F[A-Z]{0,2}\s+(?:[A-Z0-9]{2,3}\s?)?\d{8,10}\s*$/

/** A4 e-Arşiv / e-Fatura sayfası (fotoğrafı, ekran görüntüsü): sayfa tek belgedir, fiş biçimli e-Arşiv aranmaz. */
export const A4_MARK = /SENARYO|OZELLE?STIRME/
/** Fiş biçimli e-Arşiv faturanın başlığı: "E-ARŞİV FATURA" (OCR'da "E-Arelv Fatura"; baştaki "E" kesilmiş olabilir). */
const SLIP_TITLE = /(?:^|\bE\s*[-.]?\s*)AR\w{1,3}V\s*FATURA\b/
/** Fatura / belge no ya da ETTN satırı */
const SLIP_NO = /\b(?:FATURA|BELGE)\s*N[O0U]\b|\bETTN/
/** GİB belge numarası: 3 karakter seri + yıl + 9 hane (OCR'da bazı rakamlar harfe döner) */
const SLIP_NUMBER = /(?<![A-Z0-9])[A-Z0-9]{3}\s?20[0-9OG]{2}[0-9OISBGZ]{9}(?![A-Z0-9])/
/** Başlık okunamadıysa belge no satırını doğrulayanlar: ETTN, nihai tüketici, GMU (Pavo) */
const SLIP_HINT = /\bETTN|N[I1]HA[I1]\s*TUKET|\bGMU\b/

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
  /** Fiş biçimli e-Arşiv fatura (çapası başlık ya da belge no satırı) */
  slip?: boolean
}

function rowMates(boxes: Box[], b: Box, maxGap: number): Box[] {
  return boxes.filter((o) => o !== b && Math.abs(o.cy - b.cy) < 0.6 * Math.max(o.h, b.h) && o.x1 > b.x1 && o.x1 - b.x2 < maxGap)
}

/** Aynı sütun: fişlerin metin genişlikleri (genişletilmemiş) belirgin biçimde kesişiyor. */
const sameCol = (a: Seed, b: Seed) => Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1) > 0.3 * Math.min(a.x2 - a.x1, b.x2 - b.x1)
const inX = (s: Seed, b: Box) => b.cx >= s.lo && b.cx <= s.hi
/** Fişin kendi metin genişliği içinde (komşu fişlerin satırları karışmasın). */
const inCore = (s: Seed, b: Box) => b.cx >= s.x1 - 0.15 * (s.x2 - s.x1) && b.cx <= s.x2 + 0.15 * (s.x2 - s.x1)

/**
 * Fiş biçimli e-Arşiv faturaların çapaları: başlık ("E-ARŞİV FATURA") ve yakınındaki belge no / ETTN satırı; başlık
 * okunamamışsa ETTN / "nihai tüketici" / GMU ile doğrulanan belge no satırı. Sütun genişliği bu satırlardan.
 */
function slipSeeds(boxes: Box[], H: number): Seed[] {
  if (boxes.some((b) => A4_MARK.test(b.fold))) return []
  const out: Seed[] = []
  const add = (anchor: Box, mates: Box[]) => {
    const all = [anchor, ...mates]
    const x1 = Math.min(...all.map((b) => b.x1))
    const x2 = Math.max(...all.map((b) => b.x2), x1 + 9 * H)
    const w = x2 - x1
    const s: Seed = { y: anchor.cy, x1, x2, lo: x1 - 0.3 * w, hi: x2 + 0.3 * w, start: 0, end: Infinity, slip: true }
    if (out.some((o) => Math.abs(o.y - s.y) < 15 * H && sameCol(o, s))) return
    out.push(s)
  }
  const near = (a: Box, b: Box, up: number, down: number) => b !== a && b.cy > a.cy - up * H && b.cy - a.cy < down * H && Math.abs(b.cx - a.cx) < 14 * H
  const numbers = boxes.filter((b) => SLIP_NO.test(b.fold))
  for (const t of boxes) {
    if (!SLIP_TITLE.test(t.fold)) continue
    const mates = numbers.filter((b) => near(t, b, 3, 14))
    if (mates.length) add(t, mates)
  }
  for (const n of numbers) {
    if (!/FATURA|BELGE/.test(n.fold)) continue
    const row = [n, ...rowMates(boxes, n, 14 * H)]
    if (!row.some((b) => SLIP_NUMBER.test(b.fold))) continue
    const hints = boxes.filter((b) => SLIP_HINT.test(b.fold) && near(n, b, 4, 10))
    if (hints.length) add(n, [...row.filter((b) => SLIP_NUMBER.test(b.fold)), ...hints])
  }
  return out
}

/** Fotoğraftaki fiş bölgeleri (soldan sağa, yukarıdan aşağı); fiş biçimli e-Arşiv faturalar kind 'earsiv'. */
export function segmentReceipts(boxes: Box[], debug?: (msg: string) => void): ReceiptRegion[] {
  if (!boxes.length) return []
  const H = median(boxes.map((b) => b.h))
  // Banka slibi satırındaki yalın numara ("İŞYERİ NO" kutusunun sağındaki "2600919662") vergi no sayılmaz. Yalnız numara
  // kutusu: aynı hizadaki komşu fişin "MALTEPE VD: 3099001545" satırı etkilenmesin.
  const bankRow = new Set(
    boxes
      .filter((b) => BANK_LINE.test(b.fold))
      .flatMap((b) => [b, ...rowMates(boxes, b, 20 * H).filter((m) => /^\W*\d{10,11}\W*$/.test(m.fold))]),
  )
  const isTaxLine = (b: Box) => TAX_LINE.test(b.fold) && !bankRow.has(b)

  // 1) Çapalar: TOPLAM satırları; TOPLAM'ı okunamamış fişler için "TOPKDV" ve "FİŞ NO" satırları.
  let seeds: Seed[] = []
  const addSeed = (label: Box) => {
    // Satırdaki tutar: etiketin sağındaki en yakın, yalnız tutardan oluşan kutu ("TOPLAM 2.300,00 TL" gibi tek kutuda tutar
    // varsa o). Daha uzaktakiler komşu fişin satırı olabilir (ör. yandaki akaryakıt fişinin "50,320 LT X 65,97" satırı);
    // çapa genişlerse komşunun çapası elenirdi.
    const amount = AMOUNT_RE.test(label.fold)
      ? undefined
      : rowMates(boxes, label, 14 * H)
          .filter((m) => AMOUNT_ONLY.test(m.fold))
          .sort((a, b) => a.x1 - b.x1)[0]
    const x2 = Math.max(label.x2, amount?.x2 ?? 0, label.x1 + 9 * H)
    const w = x2 - label.x1
    const s: Seed = { y: label.cy, x1: label.x1, x2, lo: label.x1 - 0.3 * w, hi: x2 + 0.3 * w, start: 0, end: Infinity }
    // Aynı fişe ait ikinci çapa (ör. OCR satırı ikiye böldü) eklenmesin
    if (seeds.some((o) => Math.abs(o.y - s.y) < 2 * H && o.x1 < s.x2 && s.x1 < o.x2)) return
    seeds.push(s)
  }
  for (const b of boxes) if (TOTAL_LABEL.test(b.fold) && !/ARA\s*TOP/.test(b.fold)) addSeed(b)
  for (const b of boxes) {
    if (VAT_LABEL.test(b.fold) && !seeds.some((s) => inX(s, b) && Math.abs(s.y - b.cy) < 4 * H)) addSeed(b)
  }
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
    return boxes.some((b) => inX(s, b) && b.cy > prev.y + 0.5 * H && b.cy < s.y && (FIS_LABEL.test(b.fold) || isTaxLine(b)))
  })

  // 2b) Fiş biçimli e-Arşiv faturalar: altlarındaki TOPLAM satırları (toplam, banka slibi) faturanındır. Aradaki satırlarda
  //     fiş no yoksa (e-Arşivde "Fatura No" / "Sıra No" yazar) çapa e-Arşive katılır.
  const slips = slipSeeds(boxes, H)
  if (slips.length) {
    seeds = seeds.filter(
      (s) =>
        !slips.some(
          (e) =>
            sameCol(e, s) &&
            s.y > e.y - 2 * H &&
            !boxes.some((b) => inCore(s, b) && b.cy > e.y && b.cy < s.y && FIS_LABEL.test(b.fold)),
        ),
    )
    seeds = [...seeds, ...slips].sort((a, b) => a.y - b.y)
  }
  if (!seeds.length) return []

  // 3) Her çapanın başlangıcı: üstündeki en yakın vergi satırı ve onun üstündeki sık başlık satırları. e-Arşivde başlığın
  //    üstündeki unvan / adres bloğu (logo boşluğu biraz daha büyük olabilir), alttaki fişin son satırlarına kadar.
  for (const [k, s] of seeds.entries()) {
    const prev = seeds
      .slice(0, k)
      .filter((p) => sameCol(p, s) && p.y < s.y - 2 * H)
      .pop()
    const floor = prev ? prev.y + 0.5 * H : -Infinity
    const above = boxes.filter((b) => inCore(s, b) && b.cy < s.y - 0.5 * H && b.cy > floor).sort((a, b) => a.cy - b.cy)
    if (s.slip) {
      let edge = s.y - 0.5 * H
      let top = s.y
      for (const b of [...above].reverse()) {
        if (edge - b.y2 > 3 * H || RECEIPT_END.test(b.fold)) break
        edge = Math.min(edge, b.y1)
        top = b.cy
      }
      s.start = top - 0.3 * H
      continue
    }
    const tax = [...above].reverse().find((b) => isTaxLine(b) && s.y - b.cy < 28 * H)
    if (tax) {
      let top = tax
      for (const b of [...above].reverse()) {
        if (b.cy >= tax.cy) continue
        if (top.y1 - b.y2 > 2.4 * H || RECEIPT_END.test(b.fold)) break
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

  if (debug)
    for (const s of seeds)
      debug(`${s.slip ? 'slip' : 'seed'} y=${Math.round(s.y)} x=${Math.round(s.x1)}-${Math.round(s.x2)} start=${Math.round(s.start)} end=${Math.round(s.end)}`)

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
      ...(s.slip ? { kind: 'earsiv' as const } : {}),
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
