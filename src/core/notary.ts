// Noter makbuzu ("NOTERLİK E-MAKBUZU"): metin katmanlı PDF, karekod yok. Metin katmanında sıra karışık gelir (etiketler
// ile değerler ayrı satırlarda), bu yüzden alanlar biçimlerinden tanınır ve tutarlar birbiriyle doğrulanır.
// Satıcı: noterlik (noterin TCKN/VKN'si); alıcı: "İlgilinin Ad Soyad / Unvan" satırındaki kişi/şirket (mükellef buradan eşleşir).
// KDV yalnız noter ücreti + sair tahsilata uygulanır; harç, değerli kağıt, tescil vb. KDV dışıdır (%0 satırı olarak tutulur).

import { finalizeInvoice, invoiceKey } from './build'
import { NOTARY_SCENARIO, NOTARY_TYPE } from './docTypes'
import { isValidTaxId } from './ids'
import { formatTr, parseTrAmount, round2 } from './money'
import type { Invoice, InvoiceSource, Issue, VatLine } from './types'

export interface NotaryReceipt {
  /** "ÜSKÜDAR 22. NOTERLİĞİ" */
  office?: string
  notaryName?: string
  notaryId?: string
  payerName?: string
  payerId?: string
  /** YYYY-MM-DD */
  date?: string
  /** Belge no (e-makbuz numarası) */
  no?: string
  ettn?: string
  /** "D / 22025" */
  journalNo?: string
  /** İşlem: "Araç Satış Sözleşmesi (Kati- Mülk. Muhfz.) (ONY)" */
  description?: string
  /** Genel toplam (KDV dahil) */
  total?: number
  vat?: number
  vatRate?: number
  /** KDV'ye tabi tutar (noter ücreti + sair tahsilat) */
  vatBase?: number
  /** KDV matrahı bulunamayıp orandan hesaplandıysa */
  vatBaseDerived?: boolean
  payment?: string
  /** Metinde geçen tüm tutarlar (doğrulama için) */
  amounts: number[]
}

const TITLE = /NOTERL[İI]K\s+E-?\s?MAKBUZ/i
const RATES = [20, 18, 10, 8, 1]

export function isNotaryPage(lines: string[]): boolean {
  return lines.some((l) => TITLE.test(l))
}

export function parseNotaryReceipt(lines: string[]): NotaryReceipt {
  const text = lines.join('\n')
  const r: NotaryReceipt = { amounts: [] }
  const trimmed = lines.map((l) => l.trim()).filter(Boolean)

  r.ettn = /ETTN\s*:?\s*([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(text)?.[1].toLowerCase()
  r.no = /Belge\s*No\s*:?\s*(\d{8,20})/i.exec(text)?.[1]
  const date = /\b(\d{2})\.(\d{2})\.(\d{4})\b/.exec(text)
  if (date) r.date = `${date[3]}-${date[2]}-${date[1]}`
  r.office = trimmed.find((l) => /NOTERL[İI]Ğ[İI]$/i.test(l) && !TITLE.test(l))
  r.notaryName = /Noter\s*Ad[ıi]\s*Soyad[ıi]\s*:\s*(.+)$/im.exec(text)?.[1].trim() || undefined

  // İlgili: "AD SOYAD / UNVAN (TCKN veya VKN)"
  for (const l of trimmed) {
    const m = /^(.+?)\s*\((\d{10,11})\)$/.exec(l)
    if (m && isValidTaxId(m[2])) {
      r.payerName = m[1].trim()
      r.payerId = m[2]
      break
    }
  }
  // Noterin numarası: etiketin yanında ya da (metin sırası karışıkken) tek başına duran geçerli 10/11 haneli sayı
  const labelled = /T\.?\s*C\.?\s*Kimlik\s*No\s*:?\s*(\d{11})/i.exec(text)?.[1]
  r.notaryId =
    (labelled && isValidTaxId(labelled) ? labelled : undefined) ??
    trimmed.find((l) => /^\d{10,11}$/.test(l) && isValidTaxId(l) && l !== r.payerId)

  const job = trimmed.map((l) => /^(D\s*\/\s*\d+)\s+KOD\s*:\s*[\d.]+\s+(.+)$/i.exec(l)).find(Boolean)
  if (job) {
    r.journalNo = job[1].replace(/\s+/g, ' ')
    r.description = job[2].trim()
  }

  const sums = /NAK[İI]T\s*:\s*([\d.,]+)\s+KRED[İI]\s*KART[Iİ]\s*:\s*([\d.,]+)\s+KDV\s*:\s*([\d.,]+)\s+TOPLAM\s*:\s*([\d.,]+)/i.exec(text)
  if (sums) {
    const cash = parseTrAmount(sums[1]) ?? 0
    const card = parseTrAmount(sums[2]) ?? 0
    r.vat = parseTrAmount(sums[3])
    r.total = parseTrAmount(sums[4])
    r.payment = [cash > 0 && 'Nakit', card > 0 && 'Kredi kartı'].filter(Boolean).join(' + ') || undefined
  } else {
    r.total = parseTrAmount(/GENEL\s*TOPLAM\s*:?\s*([\d.]+,\d{2})/i.exec(text)?.[1])
  }

  r.amounts = [...new Set((text.match(/\d{1,3}(?:\.\d{3})*,\d{2}/g) ?? []).map((a) => parseTrAmount(a)).filter((a): a is number => a !== undefined))]
  // KDV matrahı: KDV'yi veren yasal orandaki tutar (metinde geçen tutarlardan)
  if (r.vat) {
    for (const rate of RATES) {
      const base = r.amounts.find((a) => Math.abs(round2((a * rate) / 100) - r.vat!) <= 0.01)
      if (base !== undefined) {
        r.vatRate = rate
        r.vatBase = base
        break
      }
    }
    if (r.vatBase === undefined) {
      r.vatRate = 20
      r.vatBase = round2((r.vat * 100) / 20)
      r.vatBaseDerived = true
    }
  }
  return r
}

export function notaryToInvoice(n: NotaryReceipt, source: InvoiceSource): Invoice | undefined {
  if (!n.total || !(n.ettn || n.no)) return undefined
  const issues: Issue[] = []
  const vatAmount = n.vat ?? 0
  const net = round2(n.total - vatAmount)
  const vat: VatLine[] = []
  if (vatAmount > 0 && n.vatBase !== undefined) vat.push({ rate: n.vatRate ?? 20, base: n.vatBase, amount: vatAmount })
  const exempt = round2(net - (n.vatBase ?? 0))
  if (exempt > 0.005) vat.push({ rate: 0, base: exempt, amount: 0 })
  if (n.vatBaseDerived) issues.push({ level: 'warn', msg: `KDV matrahı belgede bulunamadı; %20 orandan hesaplandı (${formatTr(n.vatBase ?? 0)})` })
  // KDV dışı kısım (harç, değerli kağıt…) belgede yazan bir tutar olmalı
  else if (exempt > 0.005 && !n.amounts.some((a) => Math.abs(a - exempt) <= 0.01)) {
    issues.push({ level: 'warn', msg: `KDV dışı tutar (${formatTr(exempt)}) belgedeki kalemlerle doğrulanamadı` })
  }
  if (!n.payerId) issues.push({ level: 'warn', msg: 'İlgilinin (ödeyenin) TCKN/VKN\'si okunamadı' })
  issues.push({ level: 'info', msg: 'Noter makbuzu PDF metninden okundu' })

  const office = n.office ? n.office.replace(/\s+/g, ' ') : undefined
  const sellerName = office && n.notaryName ? `${office} (${n.notaryName})` : (office ?? n.notaryName)
  return finalizeInvoice({
    key: invoiceKey(n.ettn, n.notaryId ?? '', n.no ?? ''),
    ettn: n.ettn,
    no: n.no ?? '',
    date: n.date ?? '',
    scenario: NOTARY_SCENARIO,
    type: NOTARY_TYPE,
    currency: 'TRY',
    seller: { id: n.notaryId ?? '', name: sellerName },
    buyer: { id: n.payerId ?? '', name: n.payerName },
    lineTotal: net,
    vat,
    taxInclusive: n.total,
    payable: n.total,
    lines: [
      ...(n.vatBase ? [{ name: n.description ?? 'Noter ücreti ve sair tahsilat', amount: n.vatBase, vatRate: n.vatRate ?? 20 }] : []),
      ...(exempt > 0.005 ? [{ name: 'Harç, değerli kağıt ve benzeri (KDV dışı)', amount: exempt, vatRate: 0 }] : []),
    ],
    itemsText: ['Noter', n.journalNo, n.description, n.payment].filter(Boolean).join(' | '),
    source: { ...source, kind: 'text' },
    issues,
  })
}
