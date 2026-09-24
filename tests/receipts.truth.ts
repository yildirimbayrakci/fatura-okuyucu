// Örnek fiş fotoğraflarının elle okunmuş doğru değerleri (değerlendirme için).
// ids: kabul edilen VKN/TCKN'ler (fişte ikisi birden yazıyorsa ikisi de).

export interface TruthReceipt {
  ids: string[]
  date: string
  fisNo: string
  total: number
  vat: number
}

export const TRUTH: Record<string, TruthReceipt[]> = {
  'WhatsApp Image 2026-06-20 at 17.51.01 (2).jpeg': [
    { ids: ['0720162128', '22718205478'], date: '2026-05-07', fisNo: '14', total: 410, vat: 37.27 },
    { ids: ['13171024874', '9050167437'], date: '2026-05-01', fisNo: '5', total: 1200, vat: 200 },
    { ids: ['9930313329'], date: '2026-05-19', fisNo: '58', total: 1050, vat: 10.4 },
    { ids: ['0700909943'], date: '2026-05-20', fisNo: '160', total: 200, vat: 33.33 },
  ],
  'WhatsApp Image 2026-09-23 at 16.00.07.jpeg': [
    { ids: ['9290159557'], date: '2026-08-01', fisNo: '36', total: 500, vat: 83.33 },
    { ids: ['6312004692'], date: '2026-08-08', fisNo: '10', total: 1650, vat: 275 },
    { ids: ['6312004692'], date: '2026-08-14', fisNo: '22', total: 3000, vat: 500 },
    { ids: ['5900136395'], date: '2026-08-16', fisNo: '198', total: 959.93, vat: 159.99 },
    { ids: ['3881576614'], date: '2026-08-20', fisNo: '4', total: 1600, vat: 266.67 },
    { ids: ['9290159557'], date: '2026-08-31', fisNo: '2', total: 400, vat: 66.67 },
  ],
  'WhatsApp Image 2026-09-23 at 16.01.59.jpeg': [
    { ids: ['6830271778'], date: '2026-07-31', fisNo: '2', total: 900, vat: 150 },
    { ids: ['9050306791'], date: '2026-07-30', fisNo: '4', total: 7500, vat: 1250 },
    { ids: ['6130398713'], date: '2026-07-30', fisNo: '119', total: 797, vat: 72.45 },
    { ids: ['14354293124'], date: '2026-07-25', fisNo: '14', total: 800, vat: 72.73 },
    { ids: ['6830271778'], date: '2026-07-23', fisNo: '7', total: 640, vat: 106.67 },
    { ids: ['2111278658'], date: '2026-07-22', fisNo: '3', total: 5000, vat: 833.33 },
  ],
  'WhatsApp Image 2026-09-23 at 16.02.17.jpeg': [
    { ids: ['8591495286'], date: '2026-07-14', fisNo: '1', total: 650, vat: 59.09 },
    { ids: ['9050306791'], date: '2026-07-13', fisNo: '1', total: 7500, vat: 1250 },
    { ids: ['9050306791'], date: '2026-07-13', fisNo: '2', total: 7500, vat: 1250 },
    { ids: ['9050306791'], date: '2026-07-11', fisNo: '11', total: 7500, vat: 1250 },
    { ids: ['4571479575'], date: '2026-07-10', fisNo: '17', total: 1504.5, vat: 136.77 },
    { ids: ['27170451524'], date: '2026-07-09', fisNo: '8', total: 2700, vat: 450 },
  ],
}
