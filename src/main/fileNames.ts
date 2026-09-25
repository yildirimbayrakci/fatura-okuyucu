// Gelen dosyalar için güvenli klasör / dosya adları (telefon ve portal indirmeleri).

import { existsSync } from 'node:fs'
import { extname, join } from 'node:path'

/** Klasör adı olarak güvenli metin (mükellef adı). */
export function safeDir(name: string): string {
  // Windows'ta klasör adında kullanılamayan karakterler ve denetim karakterleri
  return name.replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, 60) || 'Mükellef'
}

/** Bugünün yerel tarihi (YYYY-AA-GG): gece yarısından sonra UTC ile bir önceki güne düşmesin. */
export function localDay(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Klasörde olmayan, uzantısı korunmuş güvenli dosya adı. */
export function uniqueFileName(dir: string, raw: string, fallback = 'belge'): string {
  const ext = extname(raw).toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 8)
  const base = raw.slice(0, raw.length - extname(raw).length).replace(/[^\p{L}\p{N}._-]+/gu, '_').slice(0, 80) || fallback
  let name = base + ext
  for (let i = 2; existsSync(join(dir, name)); i++) name = `${base}_${i}${ext}`
  return name
}
