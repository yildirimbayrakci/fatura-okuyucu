// Excel dışa aktarımı için düz veri. Renderer hazırlar, main süreci ExcelJS ile yazar.

import { NOTARY_SCENARIO, SMM_SCENARIO, VEHICLE_SCENARIO } from './docTypes'
import { formatRate } from './money'
import {
  DIRECTION_LABEL,
  summarizeByCategory,
  summarizeVat,
  type CategorySummaryRow,
  type Row,
  type VatSummaryRow,
} from './report'
import type { Db } from './types'
import { STATUS_LABEL } from './work'

export interface ExportInvoiceRow {
  direction: string
  docType: string
  client: string
  period: string
  status: string
  date: string
  no: string
  scenario: string
  type: string
  counterpartyId: string
  counterpartyName: string
  category: string
  currency: string
  lineTotal: number
  perRate: Record<string, { base: number; vat: number }>
  vat: number
  otherTaxes: number
  taxInclusive: number
  withholding: number
  /** G.V. stopajı (e-SMM) */
  incomeTaxWithholding: number
  payable: number
  source: string
  issues: string
  ettn: string
  file: string
}

export interface ExportLineRow {
  no: string
  date: string
  counterpartyName: string
  name: string
  quantity?: number
  unit?: string
  unitPrice?: number
  amount?: number
  vatRate?: number
  vatAmount?: number
}

export interface ExportPayload {
  title: string
  generatedAt: string
  filterDescription: string
  rates: number[]
  invoices: ExportInvoiceRow[]
  lines: ExportLineRow[]
  categorySummary: (CategorySummaryRow & { directionLabel: string })[]
  vatSummary: (VatSummaryRow & { directionLabel: string })[]
}

const SOURCE_LABEL = { qr: 'Karekod', text: 'PDF metni', xml: 'XML', photo: 'Fotoğraf (OCR)' } as const

/** Belge türü: e-Fatura, e-Arşiv, yazar kasa fişi, noter makbuzu, e-SMM ya da araç satış sözleşmesi. */
export function docTypeLabel(scenario?: string): string {
  if (scenario === 'OKCFIS') return 'Yazar kasa fişi'
  if (scenario === NOTARY_SCENARIO) return 'Noter makbuzu'
  if (scenario === SMM_SCENARIO) return 'e-SMM'
  if (scenario === VEHICLE_SCENARIO) return 'Araç satış sözleşmesi'
  if (scenario === 'EARSIVFATURA') return 'e-Arşiv'
  return 'e-Fatura'
}

export function rateKey(rate: number): string {
  return formatRate(rate)
}

/** Raporda belgelerde geçmese de her zaman sütunu açılan KDV oranları (mali müşavirin isteği); diğer oranlar geçerse eklenir. */
export const STANDARD_RATES = [20, 10, 1, 0]

export function buildExportPayload(rows: Row[], db: Db, filterDescription: string, now = new Date()): ExportPayload {
  const clientName = new Map(db.settings.clients.map((c) => [c.id, c.name]))
  const rates = [...new Set([...STANDARD_RATES, ...rows.flatMap((r) => r.inv.vat.map((v) => v.rate))])].sort((a, b) => b - a)
  const sorted = [...rows].sort((a, b) => a.inv.date.localeCompare(b.inv.date) || a.inv.no.localeCompare(b.inv.no))
  return {
    title: 'Fatura Raporu',
    generatedAt: now.toISOString(),
    filterDescription,
    rates,
    invoices: sorted.map((r) => {
      const perRate: ExportInvoiceRow['perRate'] = {}
      for (const v of r.inv.vat) {
        const k = rateKey(v.rate)
        perRate[k] = { base: (perRate[k]?.base ?? 0) + v.base, vat: (perRate[k]?.vat ?? 0) + v.amount }
      }
      return {
        direction: DIRECTION_LABEL[r.direction],
        docType: docTypeLabel(r.inv.scenario),
        client: (r.clientId && clientName.get(r.clientId)) || '',
        period: r.period,
        status: STATUS_LABEL[r.status],
        date: r.inv.date,
        no: r.inv.no,
        scenario: r.inv.scenario ?? '',
        type: r.inv.type ?? '',
        counterpartyId: r.counterparty.id,
        counterpartyName: r.counterparty.name ?? '',
        category: r.categoryName,
        currency: r.inv.currency,
        lineTotal: r.inv.lineTotal,
        perRate,
        vat: r.vat,
        otherTaxes: r.inv.otherTaxes ?? 0,
        taxInclusive: r.inv.taxInclusive,
        withholding: r.inv.withholding ?? 0,
        incomeTaxWithholding: r.inv.incomeTaxWithholding ?? 0,
        payable: r.inv.payable,
        source: SOURCE_LABEL[r.inv.source.kind],
        issues: r.inv.issues
          .filter((i) => i.level === 'warn')
          .map((i) => i.msg)
          .join('; '),
        ettn: r.inv.ettn ?? '',
        file: r.inv.source.entry ? `${r.inv.source.file} > ${r.inv.source.entry}` : r.inv.source.file,
      }
    }),
    lines: sorted.flatMap((r) =>
      (r.inv.lines ?? []).map((l) => ({
        no: r.inv.no,
        date: r.inv.date,
        counterpartyName: r.counterparty.name ?? r.counterparty.id,
        ...l,
      })),
    ),
    categorySummary: summarizeByCategory(
      rows,
      db.categories.map((c) => c.name),
    ).map((s) => ({ ...s, directionLabel: DIRECTION_LABEL[s.direction] })),
    vatSummary: summarizeVat(rows).map((s) => ({ ...s, directionLabel: DIRECTION_LABEL[s.direction] })),
  }
}
