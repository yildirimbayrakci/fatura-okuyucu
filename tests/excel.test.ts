import ExcelJS from 'exceljs'
import { describe, expect, it } from 'vitest'
import { finalizeInvoice } from '../src/core/build'
import { emptyDb } from '../src/core/db'
import { buildExportPayload } from '../src/core/exportPayload'
import { buildRows } from '../src/core/report'
import type { Invoice } from '../src/core/types'
import { buildWorkbook } from '../src/main/excel'

const OWN = '10000000146'

function inv(key: string, p: Partial<Invoice>): Invoice {
  return finalizeInvoice({
    key,
    no: 'ABC2026' + key.padStart(9, '0'),
    date: '2026-07-15',
    currency: 'TRY',
    seller: { id: '1270705309', name: 'ÖRNEK LOJİSTİK' },
    buyer: { id: OWN },
    lineTotal: 1000,
    vat: [{ rate: 20, base: 1000, amount: 200 }],
    taxInclusive: 1200,
    payable: 1200,
    source: { kind: 'qr', file: 'C:/x.pdf', fileName: 'x.pdf', importedAt: '' },
    issues: [],
    ...p,
  })
}

describe('Excel raporu', () => {
  it('sayfaları, oran sütunlarını ve toplam formüllerini üretir', async () => {
    const db = emptyDb()
    db.settings.clients = [{ id: 'm1', name: 'BİZ', taxIds: [OWN] }]
    db.invoices = [
      inv('1', { itemsText: 'nakliye' }),
      inv('2', { seller: { id: '0690043212', name: 'ÖRNEK TİCARET' }, vat: [{ rate: 10, base: 500, amount: 50 }, { rate: 1, base: 500, amount: 5 }], taxInclusive: 1055, payable: 1055 }),
    ]
    const payload = buildExportPayload(buildRows(db), db, 'Test', new Date('2026-09-23T10:00:00Z'))
    const buf = await buildWorkbook(payload).xlsx.writeBuffer()
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(buf as ArrayBuffer)
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Faturalar', 'Kategori Özeti', 'KDV Özeti'])
    const ws = wb.getWorksheet('Faturalar')!
    const headers = (ws.getRow(1).values as unknown[]).slice(1)
    expect(headers).toContain('KDV Matrahı %20')
    expect(headers).toContain('KDV %1')
    // Belgelerde geçmese de %20 / %10 / %1 / %0 sütunları hep açılır (boş)
    expect(headers.filter((h) => /^KDV Matrahı %/.test(String(h)))).toEqual(['KDV Matrahı %20', 'KDV Matrahı %10', 'KDV Matrahı %1', 'KDV Matrahı %0'])
    const col10 = headers.indexOf('KDV %10') + 1
    expect(ws.getRow(2).getCell(col10).value).toBeNull()
    expect(headers.slice(0, 4)).toEqual(['Yön', 'Mükellef', 'Dönem', 'Durum'])
    expect(ws.getRow(2).getCell(2).value).toBe('BİZ')
    expect(ws.getRow(2).getCell(3).value).toBe('2026-07')
    expect(ws.getRow(2).getCell(4).value).toBe('Yeni')
    expect(ws.getRow(2).getCell(6).value).toBeInstanceOf(Date)
    const total = ws.getRow(4)
    expect(total.getCell(1).value).toBe('TOPLAM')
    expect(JSON.stringify(total.getCell(14).value)).toContain('SUBTOTAL(109,N2:N3)')
    const cat = wb.getWorksheet('Kategori Özeti')!
    const names: string[] = []
    cat.eachRow((r) => names.push(String(r.getCell(1).value ?? '')))
    expect(names).toContain('Nakliye / Taşıma')
    expect(names).toContain('Kategorisiz')
  })
})
