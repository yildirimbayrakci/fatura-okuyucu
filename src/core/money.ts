// Tutar ayrıştırma ve biçimlendirme.

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

/** Makine biçimi sayı ("1500.00", "505000", "20,5"). Karekod ve XML için. */
export function parseMachineNumber(input: unknown): number | undefined {
  if (typeof input === 'number') return Number.isFinite(input) ? input : undefined
  if (typeof input !== 'string') return undefined
  let s = input.trim().replace(/\s+/g, '').replace(/^%/, '')
  if (!s) return undefined
  const hasComma = s.includes(',')
  const hasDot = s.includes('.')
  if (hasComma && hasDot) {
    // Son ayraç ondalık kabul edilir.
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.')
    else s = s.replace(/,/g, '')
  } else if (hasComma) {
    s = s.replace(',', '.')
  }
  if (!/^-?\d+(\.\d+)?$/.test(s)) return undefined
  const n = Number(s)
  return Number.isFinite(n) ? n : undefined
}

/** Türkçe metin biçimi tutar ("1.500,00 TL", "2.100", "7TL", "13.750,00TRY"). */
export function parseTrAmount(input: string | undefined): number | undefined {
  if (!input) return undefined
  let s = input
    .replace(/TL|TRY|₺|EUR|USD|GBP/gi, '')
    .replace(/\s+/g, '')
    .replace(/^%/, '')
  if (!s) return undefined
  if (s.includes(',')) {
    s = s.replace(/\./g, '').replace(',', '.')
  } else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) {
    s = s.replace(/\./g, '')
  }
  if (!/^-?\d+(\.\d+)?$/.test(s)) return undefined
  const n = Number(s)
  return Number.isFinite(n) ? n : undefined
}

// Yazıyla tutar sözcükleri (katlanmış: büyük harf, Türkçe karakterler sadeleştirilmiş). Uzun olan önce denenir
// ("ALTMIS" / "ALTI").
const WORDS: [string, number][] = (
  [
    ['SIFIR', 0], ['BIR', 1], ['IKI', 2], ['UC', 3], ['DORT', 4], ['BES', 5], ['ALTI', 6], ['YEDI', 7], ['SEKIZ', 8], ['DOKUZ', 9],
    ['ON', 10], ['YIRMI', 20], ['OTUZ', 30], ['KIRK', 40], ['ELLI', 50], ['ALTMIS', 60], ['YETMIS', 70], ['SEKSEN', 80], ['DOKSAN', 90],
    ['YUZ', 100], ['BIN', 1000], ['MILYON', 1e6], ['MILYAR', 1e9],
  ] as [string, number][]
).sort((a, b) => b[0].length - a[0].length)

/**
 * Yazıyla yazılmış tam sayı ("Altıyüzyetmişbeşbindörtyüzkırkbeş" -> 675445). Girdi katlanmış olmalı (bkz. foldReceipt);
 * boşluklar yok sayılır. Tanınmayan bir parça varsa undefined.
 */
export function parseTrWords(folded: string): number | undefined {
  const s = folded.replace(/[^A-Z]/g, '')
  if (!s) return undefined
  let total = 0
  let group = 0
  let i = 0
  while (i < s.length) {
    const hit = WORDS.find(([w]) => s.startsWith(w, i))
    if (!hit) return undefined
    const v = hit[1]
    i += hit[0].length
    if (v === 100) group = (group || 1) * 100
    else if (v >= 1000) {
      total += (group || 1) * v
      group = 0
    } else group += v
  }
  return total + group
}

const trFormatter = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function formatTr(n: number | undefined): string {
  if (n === undefined || !Number.isFinite(n)) return ''
  return trFormatter.format(n)
}

export function formatRate(rate: number): string {
  return Number.isInteger(rate) ? String(rate) : String(rate).replace('.', ',')
}

export function nearlyEqual(a: number, b: number, tolerance = 0.05): boolean {
  return Math.abs(a - b) <= tolerance
}
