// Fiş bölgelerinin ikinci okuması (OCR sürecinde çalışır): önce büyük boyutta düz okuma; fiş hâlâ kontrollerden
// geçmiyorsa soluk baskı iyileştirmesiyle bir okuma daha. İyi okunan fiş için ek süre harcanmaz.

import { parseReceiptsFromOcr } from '../core/receipt'
import { needsRefine, selectInRegion } from '../core/receipt/refine'
import type { Img3 } from './image'
import type { CropRect, OcrResult, PaddleOcr } from './paddle'

export async function ocrRegions(engine: PaddleOcr, full: Img3, regions: CropRect[], opts: { enhance?: boolean } = {}): Promise<OcrResult[][]> {
  const out: OcrResult[][] = []
  for (const region of regions) {
    const plain = await engine.recognizeCrop(full, region)
    const variants = [plain]
    if (opts.enhance !== false) {
      const p = selectInRegion(parseReceiptsFromOcr(plain.lines), region)
      if (!p || needsRefine(p)) variants.push(await engine.recognizeCrop(full, region, { enhance: true }))
    }
    out.push(variants)
  }
  return out
}
