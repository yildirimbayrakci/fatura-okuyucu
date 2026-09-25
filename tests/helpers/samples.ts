// Örnek belgelerin yeri: proje içindeki examples/ (depoya girmez), yoksa eski düzen (proje yıldoş/ içindeyken üst klasör).

import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

export const EXAMPLES = resolve(__dirname, '..', '..', 'examples')

/** examples/<sub> varsa o, yoksa proje klasörünün yanındaki <legacy> klasörü. */
export function sampleDir(sub: string, legacy: string): string {
  const inside = resolve(EXAMPLES, sub)
  return existsSync(inside) ? inside : resolve(__dirname, '..', '..', '..', legacy)
}
