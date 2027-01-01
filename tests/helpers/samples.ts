// Örnek belgelerin yeri: proje içindeki examples/ (depoya girmez), yoksa eski düzen (proje yıldoş/ içindeyken üst klasör).

import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export const EXAMPLES = resolve(__dirname, '..', '..', 'examples')

/** examples/<sub> varsa o, yoksa proje klasörünün yanındaki <legacy> klasörü. */
export function sampleDir(sub: string, legacy: string): string {
  const inside = resolve(EXAMPLES, sub)
  return existsSync(inside) ? inside : resolve(__dirname, '..', '..', '..', legacy)
}

/**
 * Testlerdeki VKN/TCKN'ler uydurmadır (kontrol haneleri geçerli). Gerçek belgelerle karşılaştıran testler için gerçek karşılıkları
 * depoya girmeyen examples/gercek-degerler.json dosyasındadır: { "<test değeri>": "<gerçek değer>" }.
 */
const REAL_FILE = resolve(EXAMPLES, 'gercek-degerler.json')
const REAL: Record<string, string> = existsSync(REAL_FILE) ? JSON.parse(readFileSync(REAL_FILE, 'utf8')) : {}
if (existsSync(EXAMPLES) && !existsSync(REAL_FILE)) {
  console.warn('examples/gercek-degerler.json yok: örnek belgelerdeki VKN/TCKN karşılaştırmaları tutmaz')
}

/** Test değerinin örnek belgelerdeki gerçek karşılığı (dosya yoksa kendisi). */
export const realValue = (testValue: string): string => REAL[testValue] ?? testValue

/** Doğru değer tablosunun (fotoğraf -> belgeler) kimlik numaralarını gerçek karşılıklarına çevirir. */
export function withRealIds<T extends { ids?: string[]; sellerId?: string }>(truth: Record<string, T[]>): Record<string, T[]> {
  return Object.fromEntries(
    Object.entries(truth).map(([file, docs]) => [
      file,
      docs.map((d) => ({
        ...d,
        ...(d.ids && { ids: d.ids.map(realValue) }),
        ...(d.sellerId && { sellerId: realValue(d.sellerId) }),
      })),
    ]),
  )
}
