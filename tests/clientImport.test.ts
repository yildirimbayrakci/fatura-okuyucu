import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { planClientImport } from '../src/core/clientImport'
import { isValidTckn, isValidVkn } from '../src/core/ids'
import type { Client } from '../src/core/types'
import { readSheetRows, writeSheetRows } from '../src/main/excel'

// Kontrol hanesi hesaplanmış geçerli numaralar
function vkn(first9: string): string {
  for (let d = 0; d < 10; d++) if (isValidVkn(first9 + d)) return first9 + d
  throw new Error('vkn')
}
function tckn(first9: string): string {
  for (let i = 0; i < 100; i++) {
    const t = first9 + String(i).padStart(2, '0')
    if (isValidTckn(t)) return t
  }
  throw new Error('tckn')
}
const bad = (id: string) => id.slice(0, -1) + ((+id.slice(-1) + 1) % 10)

const V1 = vkn('127070530')
const V2 = vkn('335043212')
const V0 = vkn('069004321') // baştaki sıfır Excel'de kaybolur
const T1 = tckn('100000001')
const T2 = tckn('234567891')

let n = 0
const ids = () => `m${++n}`

const A: Client = { id: 'mA', name: 'A Ltd', taxIds: [V1], note: 'not', closed: { '2026-06': '2026-07-20T00:00:00.000Z' } }
const P: Client = { id: 'mP', name: 'Ahmet Kaya', taxIds: [T1] }

describe('Excel\'den mükellef yükleme', () => {
  it('Türkçe başlıkları tanır, bulunamayanları yeni mükellef yapar', () => {
    const plan = planClientImport([], [['Ünvan', 'T.C. Kimlik No', 'Vergi Kimlik No'], ['Yeni İnşaat', '', V2], ['Ayşe Yılmaz', T2, '']], ids)
    expect(plan.counts).toEqual({ create: 2, update: 0, same: 0, skip: 0 })
    expect(plan.clients.map((c) => [c.name, c.taxIds])).toEqual([
      ['Yeni İnşaat', [V2]],
      ['Ayşe Yılmaz', [T2]],
    ])
    expect(plan.items.map((i) => i.line)).toEqual([2, 3])
  })

  it('TCKN ile bulunan mükellefe VKN eklenir, unvan güncellenir; mevcut numara ve diğer alanlar korunur', () => {
    const plan = planClientImport([A, P], [['Unvan', 'TCKN', 'VKN'], ['AHMET KAYA', T1, V2]], ids)
    expect(plan.counts.update).toBe(1)
    const p = plan.clients.find((c) => c.id === 'mP')!
    expect(p).toEqual({ id: 'mP', name: 'AHMET KAYA', taxIds: [T1, V2] })
    expect(plan.items[0]).toMatchObject({ kind: 'update', oldName: 'Ahmet Kaya', addedIds: [V2] })
    expect(plan.clients.find((c) => c.id === 'mA')).toEqual(A)
    // Girdi değiştirilmez
    expect(P.taxIds).toEqual([T1])
  })

  it('VKN ile bulunur; değişiklik yoksa "aynı", unvan boşsa eski unvan kalır', () => {
    const plan = planClientImport([A], [['Unvan', 'TCKN', 'VKN'], ['A Ltd', '', V1], ['', '', V1]], ids)
    expect(plan.items.map((i) => i.kind)).toEqual(['same', 'same'])
    expect(plan.clients).toEqual([A])
  })

  it('numara başka bir mükellefte kayıtlıysa satır atlanır', () => {
    const plan = planClientImport([A, P], [['Unvan', 'TCKN', 'VKN'], ['Karışık', T1, V1]], ids)
    expect(plan.items[0].kind).toBe('skip')
    // Sütun sırasıyla: TCKN'nin sahibi, VKN'nin sahibi
    expect(plan.items[0].notes[0]).toMatch(/farklı mükelleflerde.*Ahmet Kaya, A Ltd/)
    expect(plan.clients).toEqual([A, P])
  })

  it('geçersiz numara atlanır; satırda geçerli numara varsa uyarıyla işlenir', () => {
    const plan = planClientImport([], [['Unvan', 'TCKN', 'VKN'], ['Hatalı', '', bad(V2)], ['Yarım', bad(T2), V2], ['Kısa', '', '12345']], ids)
    expect(plan.items.map((i) => i.kind)).toEqual(['skip', 'create', 'skip'])
    expect(plan.items[0].notes[0]).toMatch(/VKN kontrol hanesi geçersiz/)
    expect(plan.items[1].notes[0]).toMatch(/TCKN kontrol hanesi geçersiz/)
    expect(plan.items[2].notes[0]).toMatch(/10, TCKN 11/)
    expect(plan.clients.map((c) => c.taxIds)).toEqual([[V2]])
  })

  it('yeni mükellef için unvan gerekir; numarasız satır atlanır, boş satırlar yok sayılır', () => {
    const plan = planClientImport([], [['Unvan', 'TCKN', 'VKN'], ['', '', V2], [], ['', '', ''], ['Numarasız', '', '']], ids)
    expect(plan.items.map((i) => [i.line, i.kind, i.notes[0]])).toEqual([
      [2, 'skip', 'Unvan boş (yeni mükellef için gerekli)'],
      [5, 'skip', 'VKN veya TCKN yok'],
    ])
  })

  it('başlıksız dosya: sıra Unvan, TCKN, VKN; sütunlar karışsa da tür hane sayısından anlaşılır', () => {
    const plan = planClientImport([], [['Bir', V1, ''], ['İki', '', T2]], ids)
    expect(plan.clients.map((c) => [c.name, c.taxIds])).toEqual([
      ['Bir', [V1]],
      ['İki', [T2]],
    ])
  })

  it('Excel\'in sildiği baştaki sıfır geri eklenir; boşluklu/noktalı yazım kabul edilir', () => {
    const spaced = `${T2.slice(0, 3)} ${T2.slice(3, 6)} ${T2.slice(6)}`
    const plan = planClientImport([], [['Unvan', 'TCKN', 'VKN'], ['Sıfırlı', spaced, V0.slice(1)]], ids)
    expect(V0.startsWith('0')).toBe(true)
    expect(plan.clients[0].taxIds).toEqual([T2, V0])
  })

  it('dosyada iki kez geçen mükellef: ikinci satır ilkinin sonucunu günceller', () => {
    const plan = planClientImport([], [['Unvan', 'TCKN', 'VKN'], ['Kaya Ticaret', T2, ''], ['Kaya Tic. Ltd.', T2, V2]], ids)
    expect(plan.items.map((i) => i.kind)).toEqual(['create', 'update'])
    expect(plan.clients.map((c) => [c.name, c.taxIds])).toEqual([['Kaya Tic. Ltd.', [T2, V2]]])
  })

  it('başlık sırası farklı olabilir; "Vergi Dairesi" gibi sütunlar yok sayılır', () => {
    const plan = planClientImport([], [['VKN', 'Vergi Dairesi', 'Mükellef Adı', 'TCKN'], [V2, 'Ostim', 'Sıralı A.Ş.', '']], ids)
    expect(plan.clients.map((c) => [c.name, c.taxIds])).toEqual([['Sıralı A.Ş.', [V2]]])
  })
})

describe('binlerce mükellef', () => {
  const many = (n: number, offset = 0) => Array.from({ length: n }, (_, i) => [`Mükellef ${i + offset}`, '', vkn(String(300000000 + (i + offset) * 13))])

  it('5000 satır, 5000 kayıtlı mükellefe karşı hızlı (numara dizini)', () => {
    const first = planClientImport([], [['Unvan', 'TCKN', 'VKN'], ...many(5000)], ids)
    expect(first.counts.create).toBe(5000)
    const t0 = performance.now()
    const again = planClientImport(first.clients, [['Unvan', 'TCKN', 'VKN'], ...many(5000, 2500)], ids)
    expect(performance.now() - t0).toBeLessThan(1000)
    expect(again.counts).toEqual({ create: 2500, update: 0, same: 2500, skip: 0 })
    expect(again.clients).toHaveLength(7500)
  })
})

describe('Excel dosyası okuma', () => {
  const dir = mkdtempSync(join(tmpdir(), 'aphos-mukellef-'))

  it('.xlsx dosyasını okur (sayı hücresi, boş hücre, Türkçe karakter)', async () => {
    const path = join(dir, 'liste.xlsx')
    await writeSheetRows(path, [
      ['Unvan', 'TCKN', 'VKN'],
      ['Örnek İnşaat Ltd. Şti.', '', Number(V0)],
      ['Ayşe Yılmaz', Number(T2), ''],
    ])
    const rows = await readSheetRows(path)
    expect(rows[0]).toEqual(['Unvan', 'TCKN', 'VKN'])
    const plan = planClientImport([], rows, ids)
    expect(plan.clients.map((c) => [c.name, c.taxIds])).toEqual([
      ['Örnek İnşaat Ltd. Şti.', [V0]],
      ['Ayşe Yılmaz', [T2]],
    ])
  })

  it('.xlsx olmayan dosyada anlaşılır hata verir', async () => {
    const path = join(dir, 'eski.xls')
    writeFileSync(path, 'bu bir excel değil')
    await expect(readSheetRows(path)).rejects.toThrow(/Yalnız .xlsx desteklenir/)
  })
})
