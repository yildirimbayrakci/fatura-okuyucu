import type { RasterImage } from '../../../core/pdfium'
import type { OcrLineIn } from '../../../core/receipt/layout'
import type { PhotoOcr } from '../../../core/receipt/photo'
import type { RefineInput } from '../../../core/receipt/refine'
import type { Invoice } from '../../../core/types'

export type WorkerRequest =
  | { type: 'process'; id: number; path: string; fileName: string; bytes: Uint8Array; importedAt: string }
  | { type: 'render'; id: number; bytes: Uint8Array; page: number; width: number }
  | {
      type: 'photo'
      id: number
      path: string
      fileName: string
      bytes: Uint8Array
      importedAt: string
      ocr: PhotoOcr
      refine?: RefineInput[]
      /** Araç satış sözleşmesi: belge no damgasının mavi mürekkep okuması */
      stamp?: OcrLineIn[]
    }
  /** Görüntüleyici: PDF'i bir kez açıp sayfaları istek üzerine çizmek için (ZIP içindeki PDF de olabilir). */
  | { type: 'openDoc'; id: number; bytes: Uint8Array; entry?: string }
  | { type: 'renderDocPage'; id: number; docId: number; page: number; width: number }
  | { type: 'closeDoc'; id: number; docId: number }

export type WorkerResponse =
  | { type: 'progress'; id: number; page: number; total: number; entry?: string }
  | { type: 'processed'; id: number; invoices: Invoice[]; problems: string[]; error?: string }
  | { type: 'rendered'; id: number; image?: RasterImage; pageCount?: number; error?: string }
  | { type: 'docOpened'; id: number; docId?: number; pages?: { width: number; height: number }[]; error?: string }
  | { type: 'docClosed'; id: number }
