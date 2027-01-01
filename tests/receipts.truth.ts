// Örnek fiş fotoğraflarının elle okunmuş doğru değerleri (değerlendirme için).
// ids: kabul edilen VKN/TCKN'ler (fişte ikisi birden yazıyorsa ikisi de).

import { withRealIds } from './helpers/samples'

export interface TruthReceipt {
  ids: string[]
  date: string
  fisNo: string
  total: number
  vat: number
}

export const TRUTH: Record<string, TruthReceipt[]> = withRealIds({
  'WhatsApp Image 2026-06-20 at 17.51.01 (2).jpeg': [
    { ids: ['0199001084', '20990013576'], date: '2026-05-07', fisNo: '14', total: 410, vat: 37.27 },
    { ids: ['10990012440', '9099001972'], date: '2026-05-01', fisNo: '5', total: 1200, vat: 200 },
    { ids: ['9099002020'], date: '2026-05-19', fisNo: '58', total: 1050, vat: 10.4 },
    { ids: ['0199001076'], date: '2026-05-20', fisNo: '160', total: 200, vat: 33.33 },
  ],
  'WhatsApp Image 2026-09-23 at 16.00.07.jpeg': [
    { ids: ['9099001999'], date: '2026-08-01', fisNo: '36', total: 500, vat: 83.33 },
    { ids: ['6099001824'], date: '2026-08-08', fisNo: '10', total: 1650, vat: 275 },
    { ids: ['6099001824'], date: '2026-08-14', fisNo: '22', total: 3000, vat: 500 },
    { ids: ['5099001724'], date: '2026-08-16', fisNo: '198', total: 959.93, vat: 159.99 },
    { ids: ['3099001538'], date: '2026-08-20', fisNo: '4', total: 1600, vat: 266.67 },
    { ids: ['9099001999'], date: '2026-08-31', fisNo: '2', total: 400, vat: 66.67 },
  ],
  'WhatsApp Image 2026-09-23 at 16.01.59.jpeg': [
    { ids: ['6099001849'], date: '2026-07-31', fisNo: '2', total: 900, vat: 150 },
    { ids: ['9099001980'], date: '2026-07-30', fisNo: '4', total: 7500, vat: 1250 },
    { ids: ['6099001774'], date: '2026-07-30', fisNo: '119', total: 797, vat: 72.45 },
    { ids: ['10990012754'], date: '2026-07-25', fisNo: '14', total: 800, vat: 72.73 },
    { ids: ['6099001849'], date: '2026-07-23', fisNo: '7', total: 640, vat: 106.67 },
    { ids: ['2099001343'], date: '2026-07-22', fisNo: '3', total: 5000, vat: 833.33 },
  ],
  'WhatsApp Image 2026-09-23 at 16.02.17.jpeg': [
    { ids: ['8099001955'], date: '2026-07-14', fisNo: '1', total: 650, vat: 59.09 },
    { ids: ['9099001980'], date: '2026-07-13', fisNo: '1', total: 7500, vat: 1250 },
    { ids: ['9099001980'], date: '2026-07-13', fisNo: '2', total: 7500, vat: 1250 },
    { ids: ['9099001980'], date: '2026-07-11', fisNo: '11', total: 7500, vat: 1250 },
    { ids: ['4099001601'], date: '2026-07-10', fisNo: '17', total: 1504.5, vat: 136.77 },
    { ids: ['20990013958'], date: '2026-07-09', fisNo: '8', total: 2700, vat: 450 },
  ],
})
