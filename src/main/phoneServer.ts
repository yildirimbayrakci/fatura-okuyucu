// Telefondan fotoğraf yükleme: aynı Wi-Fi ağındaki telefon, bilgisayarın gösterdiği karekodu okutup
// tarayıcıda açılan sayfadan fotoğraf çeker ve gönderir. Uygulama mağazası gerekmez (Android ve iOS).
// Adres rastgele bir anahtar içerir; sunucu yalnızca kullanıcı açtığında çalışır.

import { randomBytes } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import type { PhoneClient } from '../shared/api'
import { mobilePageHtml } from './phonePage'

export interface PhoneServerInfo {
  running: boolean
  urls: string[]
  folder: string
  received: number
}

const PORT = 47800
const MAX_BYTES = 25 * 1024 * 1024
const IDLE_MS = 60 * 60 * 1000

let server: Server | undefined
let token = ''
let port = PORT
let received = 0
let idleTimer: NodeJS.Timeout | undefined
let folder = ''
let onFile: ((path: string, clientId?: string) => void) | undefined
let clients: PhoneClient[] = []
let defaultClient: string | undefined
/** Telefonda fotoğrafın küçültüleceği en uzun kenar (ikinci okuma açıksa daha büyük gönderilir). */
let maxSide = 2600

const VIRTUAL_ADAPTER = /vEthernet|Hyper-V|VirtualBox|VMware|WSL|Docker|Bluetooth|VPN|Tailscale|ZeroTier|TAP-|Npcap|Teredo|Loopback/i

/** Telefonun erişebileceği adresler: gerçek Wi-Fi/Ethernet önce, sanal bağdaştırıcılar (Hyper-V, WSL, VPN) sonra. */
function lanAddresses(): string[] {
  const out: { ip: string; rank: number }[] = []
  for (const [name, list] of Object.entries(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family !== 'IPv4' || a.internal || a.address.startsWith('169.254.')) continue
      const rank = (VIRTUAL_ADAPTER.test(name) ? 10 : 0) + (/^192\.168\./.test(a.address) ? 0 : /^10\./.test(a.address) ? 1 : 2)
      out.push({ ip: a.address, rank })
    }
  }
  return out.sort((a, b) => a.rank - b.rank).map((x) => x.ip)
}

export function phoneInfo(): PhoneServerInfo {
  return {
    running: !!server,
    urls: server ? lanAddresses().map((ip) => `http://${ip}:${port}/t/${token}`) : [],
    folder,
    received,
  }
}

function touch() {
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = setTimeout(() => void stopPhoneServer(), IDLE_MS)
}

/** Klasör adı olarak güvenli metin (mükellef adı). */
function safeDir(name: string): string {
  // Windows'ta klasör adında kullanılamayan karakterler ve denetim karakterleri
  return name.replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, 60) || 'Mükellef'
}

function safeName(name: string): string {
  const base = name.replace(/[^\p{L}\p{N}._-]+/gu, '_').slice(-80) || 'foto.jpg'
  return /\.(jpe?g|png|webp|heic|heif)$/i.test(base) ? base : base + '.jpg'
}

async function handleUpload(req: IncomingMessage, res: ServerResponse) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > MAX_BYTES) {
      res.writeHead(413).end('Dosya çok büyük')
      req.destroy()
      return
    }
    chunks.push(chunk as Buffer)
  }
  if (!size) {
    res.writeHead(400).end('Boş dosya')
    return
  }
  const now = new Date()
  const day = now.toISOString().slice(0, 10)
  const requested = decodeURIComponent(String(req.headers['x-client-id'] ?? ''))
  const client = clients.find((c) => c.id === requested)
  const dir = join(folder, client ? safeDir(client.name) : 'Atanmamış', day)
  await mkdir(dir, { recursive: true })
  const stamp = now.toTimeString().slice(0, 8).replace(/:/g, '')
  const original = decodeURIComponent(String(req.headers['x-file-name'] ?? 'foto.jpg'))
  const path = join(dir, `${stamp}-${randomBytes(2).toString('hex')}-${safeName(original)}`)
  await writeFile(path, Buffer.concat(chunks))
  received++
  touch()
  onFile?.(path, client?.id)
  res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true }))
}

export async function startPhoneServer(
  targetFolder: string,
  fileCallback: (path: string, clientId?: string) => void,
  clientList: PhoneClient[] = [],
  defaultClientId?: string,
  opts: { maxSide?: number } = {},
): Promise<PhoneServerInfo> {
  maxSide = Math.min(6000, Math.max(1600, Math.round(opts.maxSide ?? 2600)))
  folder = targetFolder
  onFile = fileCallback
  clients = clientList.filter((c) => c && typeof c.id === 'string').map((c) => ({ id: c.id, name: String(c.name ?? c.id) }))
  defaultClient = clients.some((c) => c.id === defaultClientId) ? defaultClientId : undefined
  if (server) return phoneInfo()
  token = randomBytes(12).toString('hex')
  received = 0
  const s = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x')
    const parts = url.pathname.split('/').filter(Boolean)
    if (parts[0] !== 't' || parts[1] !== token) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Bulunamadı. Bilgisayardaki karekodu yeniden okutun.')
      return
    }
    touch()
    if (req.method === 'GET' && parts.length === 2) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }).end(mobilePageHtml(`/t/${token}/upload`, clients, defaultClient, maxSide))
      return
    }
    if (req.method === 'POST' && parts[2] === 'upload') {
      handleUpload(req, res).catch((err: Error) => {
        if (!res.headersSent) res.writeHead(500).end(err.message)
      })
      return
    }
    res.writeHead(405).end()
  })
  await new Promise<void>((resolve, reject) => {
    const tryListen = (p: number, attempts: number) => {
      s.once('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'EADDRINUSE' && attempts > 0) tryListen(p + 1, attempts - 1)
        else reject(err)
      })
      // APHOS_PHONE_HOST: otomatik testte yalnız yerel dinlemek için (güvenlik duvarı sorusu çıkmasın)
      s.listen(p, process.env.APHOS_PHONE_HOST || '0.0.0.0', () => {
        port = p
        resolve()
      })
    }
    tryListen(PORT, 10)
  })
  server = s
  touch()
  return phoneInfo()
}

export async function stopPhoneServer(): Promise<PhoneServerInfo> {
  if (idleTimer) clearTimeout(idleTimer)
  const s = server
  server = undefined
  if (s) await new Promise<void>((r) => s.close(() => r()))
  return phoneInfo()
}
