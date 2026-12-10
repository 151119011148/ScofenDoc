import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as Y from 'yjs'
import { createCollabFiles } from './versions.js'
import { copyDocument } from './document-content.js'

function element(type, attrs = {}, children = []) {
  const value = new Y.XmlElement(type)
  for (const [key, entry] of Object.entries(attrs)) value.setAttribute(key, entry)
  value.insert(0, children)
  return value
}
function text(value, marks) { const result = new Y.XmlText(); result.insert(0, value, marks); return result }

test('recursive copies preserve formatting, remap internal links and create independent content', () => {
  const source = new Y.Doc(), target = new Y.Doc()
  try {
    source.getXmlFragment('default').insert(0, [element('heading', { level: 2, numbered: true }, [
      text('子文档', { bold: {}, highlight: { color: '#fff1b8' }, comment: { id: 'old-thread' }, link: { href: '?space=1&doc=2&block=abc' } }),
      text('自身', { link: { href: 'https://example.test/scofendoc/?doc=1' } }),
      text('外部', { link: { href: 'https://other.test/?doc=2' } }),
    ]), element('whiteboard', { id: 'board-1', xml: '<mxfile/>', preview: '' })])
    source.getMap('comments').set('old-thread', { body: '原评论' })
    copyDocument(source, target, { images: {}, attachments: {}, documents: { '1': { id: 11, workspace: 7 }, '2': { id: 22, workspace: 7 } }, origin: 'https://example.test' })
    const heading = target.getXmlFragment('default').get(0)
    assert.equal(heading.getAttribute('numbered'), true)
    const runs = heading.get(0).toDelta()
    const first = runs[0].attributes
    assert.deepEqual(first.highlight, { color: '#fff1b8' })
    assert.deepEqual(first.bold, {})
    assert.equal(first.comment, undefined)
    const url = new URL(first.link.href, 'https://example.test')
    assert.equal(url.searchParams.get('doc'), '22')
    assert.equal(url.searchParams.get('space'), '7')
    assert.equal(url.searchParams.get('block'), 'abc')
    assert.equal(heading.get(1).toDelta()[0].attributes.link.href, 'https://example.test/scofendoc/?doc=11&space=7')
    assert.equal(heading.get(2).toDelta()[0].attributes.link.href, 'https://other.test/?doc=2')
    assert.equal(target.getMap('comments').size, 0)
    assert.equal(target.getXmlFragment('default').get(1).getAttribute('xml'), '<mxfile/>')
    heading.get(0).insert(0, '副本修改')
    assert.equal(source.getXmlFragment('default').get(0).get(0).toDelta()[0].insert, '子文档')
  } finally { source.destroy(); target.destroy() }
})

test('asset manifest and final copy come from the same immutable snapshot', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'scofendoc-copy-snapshot-'))
  const source = new Y.Doc()
  try {
    const image = '/api/docs/1/images/' + 'a'.repeat(32)
    source.getXmlFragment('default').insert(0, [element('image', { src: image }), element('attachment', { id: 12 })])
    const files = createCollabFiles(directory, { documents: new Map([['source', source]]) })
    const assets = files.handle('/internal/prepare-copy', { room: 'source', newRoom: 'copied' })
    assert.deepEqual(assets.result, { images: [image], attachments: ['12'] })
    source.getXmlFragment('default').insert(2, [element('image', { src: '/api/docs/1/images/' + 'b'.repeat(32) })])
    files.handle('/internal/copy-content', { room: 'source', newRoom: 'copied', prepared: true,
      assetMap: { images: { [image]: '/api/docs/9/images/' + 'a'.repeat(32) }, attachments: { '12': 99 } } })
    const target = new Y.Doc()
    try {
      Y.applyUpdate(target, fs.readFileSync(path.join(directory, 'copied.bin')))
      assert.equal(target.getXmlFragment('default').length, 2)
      assert.equal(target.getXmlFragment('default').get(0).getAttribute('src'), '/api/docs/9/images/' + 'a'.repeat(32))
      assert.equal(target.getXmlFragment('default').get(1).getAttribute('id'), 99)
    } finally { target.destroy() }
    files.handle('/internal/discard-copy', { newRoom: 'copied' })
    assert.equal(fs.existsSync(path.join(directory, 'copied.bin')), false)
  } finally { source.destroy(); fs.rmSync(directory, { recursive: true, force: true }) }
})
