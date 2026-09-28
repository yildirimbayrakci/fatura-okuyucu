// Belgeler sayfasının özet kartları: her zaman dört kart; hangi dördünün görüneceğini kullanıcı seçer (kalem düğmesi).
// Seçim bu bilgisayarda localStorage'da tutulur (tema ve sekmeler gibi). Saf: DOM yok, testte denenir.

export type SummaryCardId = 'sales' | 'purchases' | 'vatDiff' | 'progress' | 'withholding' | 'stopaj' | 'babs' | 'questions'

export const SUMMARY_CARDS: { id: SummaryCardId; label: string; hint: string }[] = [
  { id: 'sales', label: 'Satışlar', hint: 'matrah, KDV' },
  { id: 'purchases', label: 'Alışlar', hint: 'matrah, indirilecek KDV' },
  { id: 'vatDiff', label: 'KDV farkı', hint: 'kontrol amaçlı' },
  { id: 'progress', label: 'İlerleme', hint: 'işlendi / soru / bekleyen' },
  { id: 'withholding', label: 'Tevkifat', hint: 'KDV tevkifatı, satış ve alış' },
  { id: 'stopaj', label: 'Stopaj', hint: 'G.V. stopajı (e-SMM)' },
  { id: 'babs', label: 'Ba / Bs', hint: 'sınırı aşan karşı taraf' },
  { id: 'questions', label: 'Açık sorular', hint: 'sorulacak belgeler' },
]

export const SUMMARY_COUNT = 4
export const DEFAULT_SUMMARY: SummaryCardId[] = ['sales', 'purchases', 'vatDiff', 'progress']

const KEY = 'aphos.sumCards'
const KNOWN = new Set<string>(SUMMARY_CARDS.map((c) => c.id))

/** Kayıtlı seçimi temizler: bilinmeyen / tekrarlanan kimlikler atılır, eksikler varsayılanlardan tamamlanır, fazlası kesilir. */
export function normalizeSummary(value: unknown): SummaryCardId[] {
  const out: SummaryCardId[] = []
  if (Array.isArray(value))
    for (const v of value) if (typeof v === 'string' && KNOWN.has(v) && !out.includes(v as SummaryCardId)) out.push(v as SummaryCardId)
  for (const d of DEFAULT_SUMMARY) if (out.length < SUMMARY_COUNT && !out.includes(d)) out.push(d)
  for (const c of SUMMARY_CARDS) if (out.length < SUMMARY_COUNT && !out.includes(c.id)) out.push(c.id)
  return out.slice(0, SUMMARY_COUNT)
}

/**
 * Kalem menüsünde bir karta tıklanınca (taslak üzerinde): seçiliyse çıkarılır (taslak eksik kalabilir, dört olunca kaydedilir);
 * seçili değilse sona eklenir, dördü doluysa en son eklenenin yerine geçer.
 */
export function toggleSummary(current: SummaryCardId[], id: SummaryCardId): SummaryCardId[] {
  if (current.includes(id)) return current.filter((x) => x !== id)
  if (current.length < SUMMARY_COUNT) return [...current, id]
  return [...current.slice(0, SUMMARY_COUNT - 1), id]
}

export function loadSummary(): SummaryCardId[] {
  try {
    return normalizeSummary(JSON.parse(localStorage.getItem(KEY) ?? 'null'))
  } catch {
    return [...DEFAULT_SUMMARY]
  }
}

export function saveSummary(ids: SummaryCardId[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(normalizeSummary(ids)))
  } catch {
    // kaydedilemezse bu oturumda geçerli kalır
  }
}
