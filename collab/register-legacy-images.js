import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { createInterface } from 'node:readline'
import * as Y from 'yjs'
import { assetsOf, isLegacyImage } from './document-content.js'

const data = process.argv[2]
if (!data || !fs.statSync(data).isDirectory()) throw new Error('请指定已停止写入的协同数据目录')
const roomPattern = /^[a-zA-Z0-9-]{1,64}$/
const versionPattern = /^[0-9a-f-]{36}$/
let documents = 0
let images = 0

function collect(file, sources) {
  if (!fs.existsSync(file)) return
  const doc = new Y.Doc()
  try {
    Y.applyUpdate(doc, fs.readFileSync(file))
    for (const src of assetsOf(doc).images) if (isLegacyImage(src) && src.length <= 1024) sources.add(src)
  } finally { doc.destroy() }
}

// This table can be staged while the old application is offline, before Flyway applies V7.
console.log('CREATE TABLE IF NOT EXISTS doc_legacy_image (doc_id bigint NOT NULL, source_hash char(64) NOT NULL, PRIMARY KEY (doc_id,source_hash));')
console.log('START TRANSACTION;')
for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  if (!line.trim()) continue
  const [id, room, ...extra] = line.split('\t')
  if (!/^[1-9][0-9]*$/.test(id) || !roomPattern.test(room) || extra.length) throw new Error('输入必须为文档 ID 和协同房间名')
  const sources = new Set()
  collect(path.join(data, room + '.bin'), sources)
  const versionDir = path.join(data, 'versions', id)
  if (fs.existsSync(versionDir)) {
    for (const version of fs.readdirSync(versionDir).filter(value => versionPattern.test(value))) {
      collect(path.join(versionDir, version, 'state.bin'), sources)
    }
  }
  for (const src of sources) {
    const hash = createHash('sha256').update(src).digest('hex')
    console.log(`INSERT IGNORE INTO doc_legacy_image(doc_id,source_hash) VALUES (${id},'${hash}');`)
    images++
  }
  documents++
}
console.log('COMMIT;')
console.error(`已登记 ${documents} 篇文档的 ${images} 条历史图片引用`)
