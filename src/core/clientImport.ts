// Mükellef listesini Excel'den yükleme: Unvan / TCKN / VKN sütunları.
// Mükellef TCKN ya da VKN'siyle bulunur: unvanı dosyadakiyle güncellenir, eksik numarası eklenir
// (var olan numaralar silinmez, eski faturalar eşleşmeye devam eder). Bulunamayan satırlar yeni mükellef olur.

import { newId } from './db'
import { isValidTckn, isValidVkn } from './ids'
import { collapseSpaces, foldTr } from './text'
import type { Client } from './types'

export type ClientImportKind = 'create' | 'update' | 'same' | 'skip'

export interface ClientImportItem {
  /** Excel satır numarası (1'den başlar). */
  line: number
  kind: ClientImportKind
  /** Sonuçtaki unvan (atlananlarda dosyadaki). */
  name: string
  /** Satırdaki geçerli VKN/TCKN'ler. */
  ids: string[]
  /** Güncellemede unvan değiştiyse eski unvan. */
  oldName?: string
  /** Güncellemede mükellefe eklenen numaralar. */
  addedIds?: string[]
  /** Atlananlarda neden; diğerlerinde uyarılar (ör. geçersiz ikinci numara). */
  notes: string[]
}

export interface ClientImportPlan {
  items: ClientImportItem[]
  /** Uygulandıktan sonraki mükellef listesi. */
  clients: Client[]
  counts: Record<ClientImportKind, number>
}

type Col = 'name' | 'tckn' | 'vkn'

function headerCol(cell: string): Col | undefined {
  const f = foldTr(cell)
  if (!f) return undefined
  if (/\bvergi\b/.test(f)) return /daire/.test(f) ? undefined : 'vkn'
  if (/\bvkn\b/.test(f)) return 'vkn'
  if (/\btckn\b|\bt ?c\b|\bkimlik\b/.test(f)) return 'tckn'
  if (/unvan|\bad\b|\badi\b|soyad|isim|firma|mukellef|sirket|musteri|title|name/.test(f)) return 'name'
  return undefined
}

const hasTaxNumber = (row: string[]) => row.some((c) => /^\d{9,11}$/.test((c ?? '').replace(/[\s.\-]/g, '')))

/** Başlık satırı varsa sütunları adından bulur; yoksa sıra: Unvan, TCKN, VKN. */
function detectColumns(sheet: string[][]): { name?: number; ids: number[]; start: number } {
  const first = sheet.findIndex((row) => row?.some((c) => c?.trim()))
  if (first < 0) return { ids: [], start: sheet.length }
  const head = sheet[first]
  const cols: Partial<Record<Col, number>> = {}
  if (!hasTaxNumber(head)) {
    head.forEach((c, i) => {
      const k = headerCol(c ?? '')
      if (k && cols[k] === undefined) cols[k] = i
    })
  }
  // Tanınmayan başlık da atlanır (numara içermeyen ilk satır)
  if (cols.name === undefined && cols.tckn === undefined && cols.vkn === undefined) return { name: 0, ids: [1, 2], start: hasTaxNumber(head) ? first : first + 1 }
  const ids = [cols.tckn, cols.vkn].filter((i): i is number => i !== undefined)
  const used = new Set(ids)
  const name = cols.name ?? head.findIndex((_, i) => !used.has(i))
  // Numara sütunu adından bulunamadıysa unvan dışındaki bütün sütunlara bakılır
  const idCols = ids.length ? ids : head.map((_, i) => i).filter((i) => i !== name)
  return { name: name < 0 ? undefined : name, ids: idCols, start: first + 1 }
}

/** Hücredeki VKN/TCKN; tür hane sayısından anlaşılır (sütunlar karışık girilse de doğru eşleşir). */
function taxNumber(raw: string): { id?: string; error?: string } {
  const s = (raw ?? '').trim()
  if (!s) return {}
  let d = s.replace(/[\s.\-]/g, '')
  if (!/^\d+$/.test(d)) return { error: `"${s}" numara değil` }
  // Sayı biçimli hücrede Excel baştaki sıfırı siler (0199001050 -> 199001050)
  if (d.length === 9 && isValidVkn('0' + d)) d = '0' + d
  if (d.length === 10) return isValidVkn(d) ? { id: d } : { error: `VKN kontrol hanesi geçersiz: ${d}` }
  if (d.length === 11) return isValidTckn(d) ? { id: d } : { error: `TCKN kontrol hanesi geçersiz: ${d}` }
  return { error: `${d}: VKN 10, TCKN 11 haneli olmalı` }
}

/**
 * Satırlar sırayla uygulanır: aynı mükellef dosyada iki kez geçerse ikinci satır ilkinin sonucunu günceller.
 * Saf fonksiyon: önizlemede ve kaydederken (güncel listeyle) yeniden çağrılır.
 */
export function planClientImport(existing: Client[], sheet: string[][], makeId: () => string = () => newId('m')): ClientImportPlan {
  const clients = existing.map((c) => ({ ...c, taxIds: [...c.taxIds] }))
  // Numara -> mükellef (binlerce satır × binlerce mükellefte her satır için listeyi taramamak için)
  const byTaxId = new Map<string, Client>()
  for (const c of clients) for (const t of c.taxIds) if (!byTaxId.has(t)) byTaxId.set(t, c)
  const items: ClientImportItem[] = []
  const cols = detectColumns(sheet)
  for (let r = cols.start; r < sheet.length; r++) {
    const row = sheet[r] ?? []
    if (!row.some((c) => c?.trim())) continue
    const line = r + 1
    const name = collapseSpaces(cols.name === undefined ? '' : (row[cols.name] ?? ''))
    const ids: string[] = []
    const notes: string[] = []
    for (const i of cols.ids) {
      const t = taxNumber(row[i] ?? '')
      if (t.error) notes.push(t.error)
      else if (t.id && !ids.includes(t.id)) ids.push(t.id)
    }
    const skip = (reason: string) => items.push({ line, kind: 'skip', name, ids, notes: [reason, ...notes.filter((n) => n !== reason)] })
    if (!ids.length) {
      skip(notes[0] ?? 'VKN veya TCKN yok')
      continue
    }
    const matches = [...new Set(ids.map((t) => byTaxId.get(t)).filter((c): c is Client => !!c))]
    if (matches.length > 1) {
      skip(`Numaralar farklı mükelleflerde kayıtlı: ${matches.map((m) => m.name).join(', ')}`)
      continue
    }
    const m = matches[0]
    if (!m) {
      if (!name) {
        skip('Unvan boş (yeni mükellef için gerekli)')
        continue
      }
      const c = { id: makeId(), name, taxIds: ids }
      clients.push(c)
      for (const t of ids) byTaxId.set(t, c)
      items.push({ line, kind: 'create', name, ids, notes })
      continue
    }
    const addedIds = ids.filter((t) => !m.taxIds.includes(t))
    const oldName = name && name !== m.name ? m.name : undefined
    if (!addedIds.length && !oldName) {
      items.push({ line, kind: 'same', name: m.name, ids, notes })
      continue
    }
    if (oldName) m.name = name
    m.taxIds.push(...addedIds)
    for (const t of addedIds) byTaxId.set(t, m)
    items.push({ line, kind: 'update', name: m.name, ids, oldName, addedIds, notes })
  }
  const counts: Record<ClientImportKind, number> = { create: 0, update: 0, same: 0, skip: 0 }
  for (const it of items) counts[it.kind]++
  return { items, clients, counts }
}
