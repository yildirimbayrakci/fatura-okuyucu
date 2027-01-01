// VKN / TCKN / ETTN / fatura numarası doğrulamaları.

export function isValidVkn(v: string): boolean {
  if (!/^\d{10}$/.test(v)) return false
  const d = [...v].map(Number)
  let sum = 0
  for (let i = 0; i < 9; i++) {
    const t = (d[i] + 9 - i) % 10
    sum += t === 9 ? 9 : (t * 2 ** (9 - i)) % 9
  }
  return (10 - (sum % 10)) % 10 === d[9]
}

export function isValidTckn(v: string): boolean {
  if (!/^[1-9]\d{10}$/.test(v)) return false
  const d = [...v].map(Number)
  const odd = d[0] + d[2] + d[4] + d[6] + d[8]
  const even = d[1] + d[3] + d[5] + d[7]
  const d10 = (((odd * 7 - even) % 10) + 10) % 10
  const d11 = d.slice(0, 10).reduce((a, b) => a + b, 0) % 10
  return d10 === d[9] && d11 === d[10]
}

/** OCR'ın termal baskıda sık karıştırdığı rakamlar */
const DIGIT_CONFUSIONS: Record<string, string> = { 0: '689', 1: '74', 2: '7', 3: '8', 4: '1', 5: '6', 6: '058', 7: '12', 8: '0369', 9: '08' }

/**
 * Kontrol haneleri tutmayan 11 haneli TCKN'de tek rakam okuma hatası: karışan rakamlardan biri değiştirilince geçerli olan
 * tek bir numara varsa o ("50990016150" -> "50990016550"). İki kontrol hanesi olduğundan yanlış düzeltme olasılığı düşüktür;
 * tek kontrol haneli VKN'de denenmez (birçok aday çıkar).
 */
export function repairTckn(v: string): string | undefined {
  if (!/^\d{11}$/.test(v) || isValidTckn(v)) return undefined
  const hits = new Set<string>()
  for (let i = 0; i < v.length; i++)
    for (const c of DIGIT_CONFUSIONS[v[i]]) {
      const x = v.slice(0, i) + c + v.slice(i + 1)
      if (isValidTckn(x)) hits.add(x)
    }
  return hits.size === 1 ? [...hits][0] : undefined
}

export type IdKind = 'VKN' | 'TCKN'

export function idKind(id: string): IdKind | undefined {
  if (id.length === 10) return 'VKN'
  if (id.length === 11) return 'TCKN'
  return undefined
}

/** Nihai tüketici / yabancı alıcı yer tutucusu (11111111111, 2222222222): tek rakamın tekrarı. */
export function isPlaceholderId(id: string): boolean {
  return !id || /^(\d)\1+$/.test(id)
}

export function isValidTaxId(id: string): boolean {
  return id.length === 10 ? isValidVkn(id) : isValidTckn(id)
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isValidEttn(s: string): boolean {
  return UUID_RE.test(s)
}

/** GİB belge numarası: 3 karakter seri + 4 hane yıl + 9 hane sıra = 16 karakter. */
export function isStandardInvoiceNo(no: string): boolean {
  return /^[A-Z0-9]{3}20\d{2}\d{9}$/.test(no)
}
