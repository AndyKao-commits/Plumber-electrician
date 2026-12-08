// Download only public font assets at build time; never send quote data.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
const root = 'https://raw.githubusercontent.com/google/fonts/3be1884c48c3e45b52ecc725676a08f87776373e/ofl/notosanstc/'
const dir = new URL('../public/fonts/', import.meta.url)
await mkdir(dir, { recursive: true })
for (const [source, target, sha] of [
  ['NotoSansTC%5Bwght%5D.ttf', 'NotoSansTC.ttf', '82943579ad39c281212df8f14ac999824694a6ab'],
  ['OFL.txt', 'NotoSansTC-OFL.txt', '1c9f43281b8f216c5461fe9ac729afbade7724e4'],
]) {
  const path = new URL(target, dir)
  const hash = bytes => createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex')
  let bytes = await readFile(path).catch(() => null)
  if (!bytes || hash(bytes) !== sha) {
    const response = await fetch(root + source)
    if (!response.ok) throw new Error('Font download failed: ' + response.status)
    bytes = Buffer.from(await response.arrayBuffer())
    if (hash(bytes) !== sha) throw new Error('Font asset integrity check failed: ' + target)
    await writeFile(path, bytes)
  }
}
