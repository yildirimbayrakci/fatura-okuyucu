// Okunan fişi uygulamanın ortak kayıt tipine (Invoice) çevirme ve kullanıcı düzeltmeleri.

import { isValidTaxId } from '../ids'
import { formatTr, round2 } from '../money'
import type { Invoice, InvoiceSource, Issue, VatLine } from '../types'
import type { ParsedReceipt } from './parse'

export const RECEIPT_SCENARIO = 'OKCFIS'
export const RECEIPT_TYPE = 'FIS'

export function isReceipt(inv: Pick<Invoice, 'scenario'>): boolean {
  return inv.scenario === RECEIPT_SCENARIO
}

export function receiptKey(taxId: string | undefined, date: string | undefined, zNo: string | undefined, fisNo: string | undefined, total: number | undefined): string {
  return ['FIS', taxId || '?', date || '?', zNo || '', fisNo || '', total ?? ''].join('|')
}

export function receiptNo(zNo: string | undefined, fisNo: string | undefined): string {
  return `${zNo ? `Z${zNo.padStart(4, '0')}-` : ''}F${fisNo ? fisNo.padStart(4, '0') : '?'}`
}

/** KDV dahil tutarlardan orana göre matrah / KDV. */
export function vatFromGross(lines: { rate: number; gross: number }[]): VatLine[] {
  const byRate = new Map<number, number>()
  for (const l of lines) byRate.set(l.rate, round2((byRate.get(l.rate) ?? 0) + l.gross))
  return [...byRate.entries()]
    .map(([rate, gross]) => {
      const base = round2((gross * 100) / (100 + rate))
      return { rate, base, amount: round2(gross - base) }
    })
    .sort((a, b) => b.rate - a.rate)
}

/** Akaryakıt ve bazı yeni nesil ÖKC fişlerindeki karekod: "<VKN> <GG-AA-YYYY> <fiş no> <ürün> <miktar>". */
export interface ReceiptQr {
  taxId: string
  date: string
  fisNo: string
  product?: string
  raw: string
}

export function parseReceiptQr(text: string): ReceiptQr | undefined {
  const m = /^\s*(\d{10,11})\s+(\d{2})[-./](\d{2})[-./](\d{4})\s+(\d{1,6})\b\s*(.*)$/.exec(text)
  if (!m || !isValidTaxId(m[1])) return undefined
  return { taxId: m[1], date: `${m[4]}-${m[3]}-${m[2]}`, fisNo: String(Number(m[5])), product: m[6]?.trim() || undefined, raw: text }
}

function receiptIssues(p: ParsedReceipt, qr?: ReceiptQr): Issue[] {
  const issues: Issue[] = []
  for (const c of p.checks) if (!c.ok && c.msg) issues.push({ level: 'warn', msg: c.msg })
  if (p.taxId && p.otherIds.length) issues.push({ level: 'info', msg: `Fişte başka kimlik no da var: ${p.otherIds.join(', ')}` })
  if (qr) issues.push({ level: 'info', msg: 'Fişteki karekod okundu; vergi no, tarih ve fiş no karekoddan alındı' })
  issues.push({ level: 'info', msg: `Fotoğraftan okundu (güven %${Math.round(p.confidence * 100)}); kontrol edip onaylayın` })
  return issues
}

export function receiptToInvoice(p: ParsedReceipt, src: Omit<InvoiceSource, 'kind' | 'region'>, qr?: ReceiptQr): Invoice {
  const taxId = qr?.taxId ?? p.taxId ?? ''
  const date = qr?.date ?? p.date ?? ''
  const fisNo = qr?.fisNo ?? p.fisNo
  const vat: VatLine[] = p.vatByRate.map((v) => ({ rate: v.rate, base: v.base, amount: v.amount }))
  const total = p.total ?? 0
  const lineTotal = round2(vat.reduce((s, v) => s + v.base, 0))
  const payment = p.payments[0]
  return {
    key: receiptKey(taxId, date, p.zNo, fisNo, total),
    no: receiptNo(p.zNo, fisNo),
    date,
    time: p.time,
    scenario: RECEIPT_SCENARIO,
    type: RECEIPT_TYPE,
    currency: 'TRY',
    seller: { id: taxId, name: p.businessName },
    buyer: { id: '' },
    lineTotal,
    discountTotal: p.discount,
    vat,
    taxInclusive: total,
    payable: total,
    lines: p.items.map((i) => ({ name: i.name, quantity: i.quantity, unitPrice: i.unitPrice, amount: i.amount, vatRate: i.rate })),
    itemsText: p.items.map((i) => i.name).join(' | ') || undefined,
    source: { ...src, kind: 'photo', region: p.region },
    qrRaw: qr?.raw,
    issues: receiptIssues(p, qr),
    receipt: {
      zNo: p.zNo,
      ekuNo: p.ekuNo,
      fisNo,
      deviceSerial: p.deviceSerial,
      taxOffice: p.taxOffice,
      payment: payment ? `${payment.type}${payment.amount !== undefined ? ' ' + formatTr(payment.amount) : ''}` : undefined,
      otherIds: p.otherIds.length ? p.otherIds : undefined,
      confidence: p.confidence,
      rows: p.rows,
    },
  }
}

export interface ReceiptEdit {
  taxId: string
  date: string
  time?: string
  fisNo?: string
  zNo?: string
  /** KDV dahil tutarların oranlara dağılımı. */
  vatLines: { rate: number; gross: number }[]
}

/** Kullanıcının düzelttiği alanlarla fişi yeniden hesaplar ve onaylı işaretler. Kayıt anahtarı değişmez. */
export function applyReceiptEdit(inv: Invoice, e: ReceiptEdit): Invoice {
  const vat = vatFromGross(e.vatLines.filter((l) => l.gross > 0))
  const total = round2(e.vatLines.reduce((s, l) => s + l.gross, 0))
  const issues: Issue[] = []
  if (e.taxId && !isValidTaxId(e.taxId)) issues.push({ level: 'warn', msg: `VKN/TCKN (${e.taxId}) kontrol hanesi hatalı` })
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date)) issues.push({ level: 'warn', msg: 'Tarih eksik' })
  issues.push({ level: 'info', msg: 'Fotoğraftan okundu; kullanıcı tarafından kontrol edildi' })
  return {
    ...inv,
    seller: { ...inv.seller, id: e.taxId },
    date: e.date,
    time: e.time || undefined,
    no: receiptNo(e.zNo, e.fisNo),
    vat,
    lineTotal: round2(vat.reduce((s, v) => s + v.base, 0)),
    taxInclusive: total,
    payable: total,
    issues,
    receipt: { ...(inv.receipt ?? { confidence: 1 }), fisNo: e.fisNo, zNo: e.zNo, reviewed: true },
  }
}

/**
 * Elle "yüksek kalitede yeniden oku": yeni okumayla fiş alanlarını günceller. Kayıt anahtarı, mükellef, iş durumu,
 * kategori ve not korunur; fiş yeniden "kontrol bekliyor" olur.
 */
export function applyReread(inv: Invoice, p: ParsedReceipt): Invoice {
  const qr = inv.qrRaw ? parseReceiptQr(inv.qrRaw) : undefined
  const { kind: _kind, region, ...src } = inv.source
  const fresh = receiptToInvoice({ ...p, region: region ?? p.region }, src, qr)
  return {
    ...fresh,
    key: inv.key,
    source: inv.source,
    clientId: inv.clientId,
    work: inv.work,
    categoryId: inv.categoryId,
    note: inv.note,
    issues: [...fresh.issues, { level: 'info', msg: `Büyük boyutta yeniden okundu (önceki güven %${Math.round((inv.receipt?.confidence ?? 0) * 100)})` }],
  }
}
