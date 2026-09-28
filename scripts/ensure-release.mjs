// "npm run release" öncesi: GitHub sürümünü (v<version>) electron-builder'dan önce oluşturur.
// electron-builder nsis ve portable için iki yükleyiciyi aynı anda çalıştırır; sürüm yoksa ikisi birden
// oluşturmaya çalışır ve biri "422 Published releases must have a valid tag" ile düşer. Sürüm önceden
// varsa ikisi de yalnızca dosya ekler.
// Not: electron-builder 2 saatten eski yayımlanmış sürüme yüklemez; bu yüzden build'den sonra çalışır.
import { readFileSync } from 'node:fs'

const root = new URL('..', import.meta.url)
const { version } = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'))
const yml = readFileSync(new URL('electron-builder.yml', root), 'utf8')
const owner = /^\s+owner:\s*(\S+)/m.exec(yml)?.[1]
const repo = /^\s+repo:\s*(\S+)/m.exec(yml)?.[1]
const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN
const tag = `v${version}`

if (!owner || !repo) fail('electron-builder.yml içinde publish owner/repo bulunamadı')
if (!token) fail('GH_TOKEN tanımlı değil')

const api = `https://api.github.com/repos/${owner}/${repo}/releases`
const headers = {
  Authorization: `token ${token}`,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'aphos-release',
}

// electron-builder gibi listeden bakılır: taslaklar "tags/<tag>" ile bulunmaz
const list = await request(`${api}?per_page=100`)
const existing = list.find((r) => r.tag_name === tag || r.tag_name === version)
if (existing) {
  console.log(`GitHub sürümü zaten var: ${tag}${existing.draft ? ' (taslak)' : ''}`)
} else {
  await request(api, { method: 'POST', body: JSON.stringify({ tag_name: tag, name: version }) })
  console.log(`GitHub sürümü oluşturuldu: ${tag}`)
}

async function request(url, init = {}) {
  const res = await fetch(url, { ...init, headers })
  if (!res.ok) fail(`${init.method ?? 'GET'} ${url} → ${res.status} ${await res.text()}`)
  return res.json()
}

function fail(message) {
  console.error(`ensure-release: ${message}`)
  process.exit(1)
}
