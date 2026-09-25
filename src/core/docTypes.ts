// Belge türleri: fatura (e-Fatura / e-Arşiv), yazar kasa fişi, noter makbuzu.

import type { Invoice } from './types'

export const NOTARY_SCENARIO = 'NOTERMAKBUZ'
export const NOTARY_TYPE = 'MAKBUZ'

export type DocKind = 'fatura' | 'fis' | 'noter'

export const DOC_KIND_LABEL: Record<DocKind, string> = { fatura: 'Fatura', fis: 'Fiş', noter: 'Noter makbuzu' }

export function docKind(inv: Pick<Invoice, 'scenario'>): DocKind {
  if (inv.scenario === 'OKCFIS') return 'fis'
  if (inv.scenario === NOTARY_SCENARIO) return 'noter'
  return 'fatura'
}

export function isNotary(inv: Pick<Invoice, 'scenario'>): boolean {
  return inv.scenario === NOTARY_SCENARIO
}
