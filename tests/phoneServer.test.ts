import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { phoneInfo, startPhoneServer, stopPhoneServer } from '../src/main/phoneServer'

const dir = mkdtempSync(join(tmpdir(), 'fo-phone-'))

afterAll(async () => {
  await stopPhoneServer()
  rmSync(dir, { recursive: true, force: true })
})

describe('telefondan yükleme sunucusu', () => {
  it('sayfayı sunar, fotoğrafı kaydeder, yanlış anahtarı reddeder', async () => {
    const received: string[] = []
    const clientsSeen: (string | undefined)[] = []
    const info = await startPhoneServer(
      dir,
      (p, c) => {
        received.push(p)
        clientsSeen.push(c)
      },
      [{ id: 'mA', name: 'A Ltd. Şti.' }],
      'mA',
    )
    expect(info.running).toBe(true)
    const url = info.urls[0] ?? `http://127.0.0.1:${new URL('http://x:47800').port}`
    const local = url.replace(/^http:\/\/[^:/]+/, 'http://127.0.0.1')

    const page = await fetch(local)
    expect(page.status).toBe(200)
    const html = await page.text()
    expect(html).toContain('Fotoğraf çek')
    expect(html).toContain('capture="environment"')
    expect(html).toContain('A Ltd. Şti.')
    // Görsel kontrol için sayfanın bir kopyası
    mkdirSync(resolve(__dirname, '.output'), { recursive: true })
    writeFileSync(resolve(__dirname, '.output', 'phone-page.html'), html, 'utf8')

    const img = readFileSync(resolve(__dirname, '..', 'build', 'icon.png'))
    const up = await fetch(local + '/upload', { method: 'POST', body: img, headers: { 'X-File-Name': encodeURIComponent('fiş 1.jpg') } })
    expect(up.status).toBe(200)
    expect(received).toHaveLength(1)
    expect(existsSync(received[0])).toBe(true)
    expect(readFileSync(received[0]).length).toBe(img.length)
    expect(phoneInfo().received).toBe(1)
    expect(clientsSeen[0]).toBeUndefined()
    expect(received[0]).toContain('Atanmamış')

    // Telefonda seçilen mükellef: dosya mükellef klasörüne kaydedilir ve bildirilir
    const up2 = await fetch(local + '/upload', {
      method: 'POST',
      body: img,
      headers: { 'X-File-Name': encodeURIComponent('fiş 2.jpg'), 'X-Client-Id': 'mA' },
    })
    expect(up2.status).toBe(200)
    expect(clientsSeen[1]).toBe('mA')
    expect(received[1]).toContain('A Ltd. Şti')
    // Listede olmayan mükellef kabul edilmez (atanmamış sayılır)
    await fetch(local + '/upload', { method: 'POST', body: img, headers: { 'X-Client-Id': 'yok' } })
    expect(clientsSeen[2]).toBeUndefined()

    const bad = await fetch(local.replace(/\/t\/[0-9a-f]+/, '/t/yanlis'))
    expect(bad.status).toBe(404)
  })
})
