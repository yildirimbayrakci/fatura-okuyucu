// Karekod / metin / XML verilerinden Invoice nesnesi üretme ve tutarlılık kontrolleri.

import { NOTARY_SCENARIO, SMM_SCENARIO } from './docTypes'
import { isPlaceholderId, isStandardInvoiceNo, isValidEttn, isValidTaxId } from './ids'
import { formatRate, formatTr, round2 } from './money'
import { partyNameForId, type TextInvoiceData } from './pdfText'
import type { QrInvoiceData } from './qr'
import type { UblInvoiceData } from './ubl'
import type { Invoice, InvoiceSource, Issue, VatLine } from './types'

export function invoiceKey(ettn: string | undefined, sellerId: string, no: string): string {
  return ettn ? ettn.toLowerCase() : `${sellerId}|${no}`.toUpperCase()
}

const TOL = 0.05

/** Tutarlılık kontrolleri; türetilebilen alanları (tevkifat, yuvarlama, diğer vergiler) doldurur. */
export function finalizeInvoice(inv: Invoice): Invoice {
  const issues: Issue[] = [...inv.issues]
  const add = (level: Issue['level'], msg: string) => {
    if (!issues.some((i) => i.msg === msg)) issues.push({ level, msg })
  }

  if (inv.seller.id && !isValidTaxId(inv.seller.id)) add('warn', `Satıcı VKN/TCKN (${inv.seller.id}) kontrol hanesi hatalı`)
  // e-Arşivde kimliği bilinmeyen nihai tüketiciye 11111111111 yazılır: hata değil
  if (inv.buyer.id && isPlaceholderId(inv.buyer.id)) add('info', `Alıcı kimlik no yerine ${inv.buyer.id} yazılmış (nihai tüketici)`)
  else if (inv.buyer.id && !isValidTaxId(inv.buyer.id)) add('warn', `Alıcı VKN/TCKN (${inv.buyer.id}) kontrol hanesi hatalı`)
  if (!inv.seller.id) add('warn', 'Satıcı VKN/TCKN okunamadı')
  if (!inv.buyer.id) add('warn', 'Alıcı VKN/TCKN okunamadı')
  if (inv.ettn && !isValidEttn(inv.ettn)) add('warn', 'ETTN biçimi hatalı')
  if (!inv.ettn) add('info', 'ETTN yok; mükerrer kontrolü satıcı + fatura no ile yapılır')
  // Noter makbuzunun belge numarası fatura seri biçiminde değildir
  if (inv.no && inv.scenario !== NOTARY_SCENARIO && !isStandardInvoiceNo(inv.no)) add('info', `Fatura numarası standart biçimde değil (${inv.no})`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(inv.date) || Number.isNaN(Date.parse(inv.date))) add('warn', 'Fatura tarihi okunamadı')

  const vatSum = round2(inv.vat.reduce((s, v) => s + v.amount, 0))
  const baseSum = round2(inv.vat.reduce((s, v) => s + v.base, 0))
  const net = round2(inv.lineTotal - (inv.discountTotal ?? 0))

  for (const v of inv.vat) {
    if (v.derived) continue
    const expected = round2((v.base * v.rate) / 100)
    if (Math.abs(expected - v.amount) > Math.max(TOL, v.base * 0.0005)) {
      add('warn', `%${formatRate(v.rate)} KDV tutarı (${formatTr(v.amount)}) matrahla uyuşmuyor (beklenen ${formatTr(expected)})`)
    }
  }

  // Stopaj normalde vergiler dahil tutardan sonra düşülür; bazı XML'lerde vergiler dahil tutara zaten düşülmüş gelebilir.
  const stopaj = inv.incomeTaxWithholding ?? 0
  const stopajInInclusive = stopaj > 0 && !!inv.taxInclusive && Math.abs(round2(inv.taxInclusive - net - vatSum + stopaj)) <= TOL

  // Vergiler dahil tutar = net + KDV + diğer vergiler
  if (inv.otherTaxes === undefined && inv.taxInclusive && !stopajInInclusive) {
    const other = round2(inv.taxInclusive - net - vatSum)
    if (other > TOL) {
      inv.otherTaxes = other
      add('info', `KDV dışı vergi/fon: ${formatTr(other)} (ör. ÖTV, enerji tüketim vergisi)`)
    } else if (other < -TOL) {
      add('warn', `Vergiler dahil tutar, mal/hizmet + KDV toplamından ${formatTr(-other)} düşük (belge iskontosu olabilir)`)
    }
  }

  if (inv.vat.length && !inv.vat.some((v) => v.derived)) {
    const okPlain = Math.abs(baseSum - net) <= TOL
    const okWithOther = inv.otherTaxes !== undefined && Math.abs(baseSum - (net + inv.otherTaxes)) <= TOL
    if (!okPlain && !okWithOther && Math.abs(baseSum - inv.lineTotal) > TOL) {
      add('warn', `KDV matrahları toplamı (${formatTr(baseSum)}) mal/hizmet tutarından (${formatTr(net)}) farklı`)
    }
  }

  // Ödenecek = vergiler dahil - KDV tevkifatı - stopaj (+/- yuvarlama)
  if (inv.taxInclusive && inv.payable) {
    const diff = round2(inv.taxInclusive - inv.payable - (stopajInInclusive ? 0 : stopaj))
    const isWithholdingType = /TEVKIFAT/.test(inv.type ?? '')
    if (inv.withholding === undefined && isWithholdingType && diff > TOL) inv.withholding = diff
    const residual = round2(diff - (inv.withholding ?? 0))
    if (Math.abs(residual) > TOL) {
      if (Math.abs(residual) < 1) {
        inv.rounding = residual
        add('info', `Ödenecek tutarda ${formatTr(residual)} yuvarlama farkı`)
      } else {
        add('warn', `Ödenecek tutar vergiler dahil tutardan ${formatTr(residual)} farklı`)
      }
    }
  }
  // e-SMM'de KDV tevkifatı ayrı bir belge tipi gerektirmez
  if (inv.withholding && !/TEVKIFAT/.test(inv.type ?? '') && inv.scenario !== SMM_SCENARIO)
    add('info', `Tevkifat var (${formatTr(inv.withholding)}) ama fatura tipi ${inv.type ?? '?'}`)

  inv.issues = issues
  return inv
}

function namesFromText(lines: string[] | undefined, sellerId: string, buyerId: string) {
  if (!lines?.length) return { sellerName: undefined, buyerName: undefined }
  return {
    sellerName: sellerId ? partyNameForId(lines, sellerId) : undefined,
    buyerName: buyerId ? partyNameForId(lines, buyerId) : undefined,
  }
}

export function invoiceFromQr(
  qr: QrInvoiceData,
  qrRaw: string,
  text: TextInvoiceData | undefined,
  lines: string[] | undefined,
  source: InvoiceSource,
): Invoice {
  const sellerId = qr.sellerId ?? text?.sellerId ?? ''
  const buyerId = qr.buyerId ?? text?.buyerId ?? ''
  const no = qr.no ?? text?.no ?? ''
  const issues: Issue[] = []
  // Metin başka bir faturaya aitse (çok faturalı PDF) metinden bilgi alma.
  const textMatches = !!text && (!text.ettn || !qr.ettn || text.ettn === qr.ettn) && (!text.no || !qr.no || text.no === qr.no)
  const t = textMatches ? text : undefined
  if (text && !textMatches) issues.push({ level: 'warn', msg: 'Sayfa metnindeki ETTN / fatura no karekoddakinden farklı' })
  const { sellerName, buyerName } = namesFromText(textMatches ? lines : undefined, sellerId, buyerId)

  // Karekodda matrah yoksa (ya da 0 yazılmışsa) tek oranlı faturada matrah mal/hizmet tutarıdır (KDV'si tutuyorsa)
  let vat = qr.vat
  const lineTotal = qr.lineTotal ?? t?.lineTotal ?? 0
  const net = round2(lineTotal - (t?.discountTotal ?? 0))
  if (vat.length === 1 && vat[0].derived && vat[0].rate > 0) {
    if (Math.abs(round2((net * vat[0].rate) / 100) - vat[0].amount) <= TOL) vat = [{ rate: vat[0].rate, base: net, amount: vat[0].amount }]
  }

  // Bazı entegratörler karekoda "vergidahil" olarak KDV'siz tutarı yazıyor; ödenecek tutar mal/hizmet + KDV'ye tam
  // eşitse vergiler dahil tutar odur.
  let taxInclusive = qr.taxInclusive ?? t?.taxInclusive ?? 0
  const payable = qr.payable ?? t?.payable ?? 0
  const vatSum = round2(vat.reduce((s, v) => s + v.amount, 0))
  if (vatSum > TOL && Math.abs(taxInclusive - net) <= TOL && Math.abs(payable - round2(net + vatSum)) <= TOL) {
    taxInclusive = payable
    issues.push({ level: 'info', msg: "Karekoddaki vergiler dahil tutar KDV'siz yazılmış; ödenecek tutar kullanıldı" })
  }

  const inv: Invoice = {
    key: invoiceKey(qr.ettn ?? t?.ettn, sellerId, no),
    ettn: qr.ettn ?? t?.ettn,
    no,
    date: qr.date ?? t?.date ?? '',
    scenario: qr.scenario ?? t?.scenario,
    type: qr.type ?? t?.type,
    currency: qr.currency ?? t?.currency ?? 'TRY',
    seller: { id: sellerId, name: sellerName },
    buyer: { id: buyerId, name: buyerName },
    lineTotal,
    discountTotal: t?.discountTotal || undefined,
    vat,
    taxInclusive,
    payable,
    withholding: t?.withholding,
    itemsText: t?.itemsText,
    source,
    qrRaw: qrRaw.trim(),
    issues,
  }
  return finalizeInvoice(inv)
}

/** Karekodsuz sayfa: tüm bilgiler metinden. Yeterli bilgi yoksa undefined döner. */
export function invoiceFromText(text: TextInvoiceData, lines: string[], source: InvoiceSource): Invoice | undefined {
  if (!(text.no || text.ettn) || !text.date) return undefined
  if (text.taxInclusive === undefined && text.payable === undefined) return undefined
  const sellerId = text.sellerId ?? ''
  const buyerId = text.buyerId ?? ''
  const lineTotal = text.lineTotal ?? 0
  const net = round2(lineTotal - (text.discountTotal ?? 0))
  const issues: Issue[] = [{ level: 'info', msg: 'Karekod bulunamadı; bilgiler PDF metninden okundu' }]

  let vat: VatLine[]
  if (text.vat.length === 1) {
    const v = text.vat[0]
    const base =
      v.base ?? (v.rate === 0 ? net : Math.abs(round2((net * v.rate) / 100) - v.amount) <= 0.05 ? net : round2((v.amount * 100) / v.rate))
    vat = [{ rate: v.rate, base, amount: v.amount, derived: v.base === undefined && base !== net ? true : undefined }]
  } else if (text.vat.length > 1) {
    // Sayfada yazan matrah ("KDV Matrahı (%20)") varsa o, yoksa KDV tutarından türetilir
    vat = text.vat.map((v) => ({
      rate: v.rate,
      base: v.base ?? (v.rate > 0 ? round2((v.amount * 100) / v.rate) : 0),
      amount: v.amount,
      derived: v.base === undefined ? true : undefined,
    }))
    const zero = vat.find((v) => v.rate === 0)
    if (zero?.derived) zero.base = round2(net - vat.filter((v) => v.rate > 0).reduce((s, v) => s + v.base, 0))
  } else {
    const inclusive = text.taxInclusive ?? text.payable ?? 0
    const impliedVat = round2(inclusive - net)
    vat = Math.abs(impliedVat) <= 0.05 ? [{ rate: 0, base: net, amount: 0, derived: true }] : []
    if (!vat.length) issues.push({ level: 'warn', msg: 'KDV dağılımı metinden okunamadı' })
  }

  const { sellerName, buyerName } = namesFromText(lines, sellerId, buyerId)
  const inv: Invoice = {
    key: invoiceKey(text.ettn, sellerId, text.no ?? ''),
    ettn: text.ettn,
    no: text.no ?? '',
    date: text.date,
    scenario: text.scenario,
    type: text.type,
    currency: text.currency ?? 'TRY',
    seller: { id: sellerId, name: sellerName },
    buyer: { id: buyerId, name: buyerName },
    lineTotal,
    discountTotal: text.discountTotal || undefined,
    vat,
    taxInclusive: text.taxInclusive ?? text.payable ?? 0,
    payable: text.payable ?? text.taxInclusive ?? 0,
    withholding: text.withholding,
    itemsText: text.itemsText,
    source,
    issues,
  }
  return finalizeInvoice(inv)
}

export function invoiceFromUbl(u: UblInvoiceData, source: InvoiceSource): Invoice {
  const inv: Invoice = {
    key: invoiceKey(u.ettn, u.seller.id, u.no),
    ettn: u.ettn,
    no: u.no,
    date: u.date,
    scenario: u.scenario,
    type: u.type,
    currency: u.currency,
    seller: u.seller,
    buyer: u.buyer,
    lineTotal: u.lineTotal,
    discountTotal: u.discountTotal || undefined,
    vat: u.vat,
    taxInclusive: u.taxInclusive,
    payable: u.payable,
    withholding: u.withholding,
    incomeTaxWithholding: u.incomeTaxWithholding,
    otherTaxes: u.otherTaxes,
    lines: u.lines,
    itemsText: u.lines.map((l) => l.name).join(' | ') || undefined,
    source,
    issues: [],
  }
  return finalizeInvoice(inv)
}

/**
 * Aynı anahtarlı mevcut kayıtla yeni okunan kaydı birleştirir.
 * XML en zengin kaynak olduğu için önceliklidir; kullanıcı düzenlemeleri korunur.
 */
export function mergeInvoices(existing: Invoice, incoming: Invoice): Invoice {
  const rank = { xml: 3, qr: 2, text: 1, photo: 0 } as const
  const primary = rank[incoming.source.kind] > rank[existing.source.kind] ? incoming : existing
  const secondary = primary === incoming ? existing : incoming
  return {
    ...secondary,
    ...primary,
    seller: { id: primary.seller.id || secondary.seller.id, name: primary.seller.name || secondary.seller.name },
    buyer: { id: primary.buyer.id || secondary.buyer.id, name: primary.buyer.name || secondary.buyer.name },
    lines: primary.lines ?? secondary.lines,
    itemsText: primary.itemsText ?? secondary.itemsText,
    qrRaw: primary.qrRaw ?? secondary.qrRaw,
    categoryId: existing.categoryId,
    note: existing.note,
    clientId: existing.clientId ?? incoming.clientId,
    work: existing.work,
  }
}
