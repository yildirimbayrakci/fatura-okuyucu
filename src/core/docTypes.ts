// Belge türleri: fatura (e-Fatura / e-Arşiv), yazar kasa fişi, noter makbuzu, e-Serbest Meslek Makbuzu (e-SMM).

import type { Invoice } from './types'

export const NOTARY_SCENARIO = 'NOTERMAKBUZ'
export const NOTARY_TYPE = 'MAKBUZ'
export const SMM_SCENARIO = 'ESMM'
export const SMM_TYPE = 'SMM'

export type DocKind = 'fatura' | 'fis' | 'noter' | 'smm'

export const DOC_KIND_LABEL: Record<DocKind, string> = { fatura: 'Fatura', fis: 'Fiş', noter: 'Noter makbuzu', smm: 'e-SMM' }

export function docKind(inv: Pick<Invoice, 'scenario'>): DocKind {
  if (inv.scenario === 'OKCFIS') return 'fis'
  if (inv.scenario === NOTARY_SCENARIO) return 'noter'
  if (inv.scenario === SMM_SCENARIO) return 'smm'
  return 'fatura'
}

export function isNotary(inv: Pick<Invoice, 'scenario'>): boolean {
  return inv.scenario === NOTARY_SCENARIO
}

export function isSmm(inv: Pick<Invoice, 'scenario'>): boolean {
  return inv.scenario === SMM_SCENARIO
}
