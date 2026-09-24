import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { prepareZXingModule as prepareReader, readBarcodes } from 'zxing-wasm/reader'
import { prepareZXingModule as prepareWriter, writeBarcode } from 'zxing-wasm/writer'
import { scalableSvg } from '../src/renderer/src/qrSvg'

const require = createRequire(import.meta.url)
const wasm = (p: string) => {
  const b = readFileSync(require.resolve(p))
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
}

describe('telefon karekodu', () => {
  it('küçültülmüş boyutta da (ekrandaki gibi) okunur', async () => {
    await prepareWriter({ overrides: { wasmBinary: wasm('zxing-wasm/writer/zxing_writer.wasm') }, fireImmediately: true })
    await prepareReader({ overrides: { wasmBinary: wasm('zxing-wasm/reader/zxing_reader.wasm') }, fireImmediately: true })
    const url = 'http://192.168.1.101:47800/t/0123456789abcdef01234567'
    const raw = (await writeBarcode(url, { format: 'QRCode', scale: 4, ecLevel: 'M' })).svg
    expect(raw).not.toContain('viewBox') // sorunun kaynağı: sabit boyut, viewBox yok

    const svg = scalableSvg(raw)
    expect(svg).toMatch(/viewBox="0 0 \d+ \d+"/)
    expect(svg).not.toMatch(/<svg[^>]*\swidth=/)

    // Ekrandaki gibi 244 px'lik kutuya sığdırılmış hali
    const sized = svg.replace('<svg', '<svg width="244" height="244"')
    const { data, info } = await sharp(Buffer.from(sized)).flatten({ background: '#fff' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    expect(info.width).toBe(244)
    const found = await readBarcodes(
      { data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), width: info.width, height: info.height, colorSpace: 'srgb' } as ImageData,
      { formats: ['QRCode'] },
    )
    expect(found.map((f) => f.text)).toEqual([url])
  })
})
