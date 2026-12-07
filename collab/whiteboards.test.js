import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import * as Y from 'yjs'
import { createCollabFiles } from './versions.js'
import { copyDocument } from './document-content.js'

const boardId = 'a'.repeat(32)
const preview = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg=='
function fixture() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'scofen-board-'))
  const document = new Y.Doc(), board = new Y.XmlElement('whiteboard')
  document.getXmlFragment('default').insert(0, [board])
  for (const [key, value] of Object.entries({ id: boardId, title: '原图', revision: 0, xml: '<mxfile/>', preview: '' })) board.setAttribute(key, value)
  const server = { documents: new Map([['room', document]]) }
  const files = createCollabFiles(folder, server)
  const payload = { room: 'room', docId: '1', actor: '1', boardId, revision: 0, title: '系统架构图', xml: '<mxfile><diagram>中文</diagram></mxfile>', preview }
  return { folder, document, board, server, files, payload, close() { document.destroy(); fs.rmSync(folder, { recursive: true, force: true }) } }
}
test('save persists source and preview before broadcasting; a stale editor cannot overwrite it', () => {
  const f = fixture()
  try {
    let broadcast = false
    f.document.on('update', () => { broadcast = fs.existsSync(path.join(f.folder, 'room.bin')) })
    assert.equal(f.files.handle('/internal/whiteboard-save', f.payload).status, 200)
    assert.ok(broadcast)
    assert.equal(f.board.getAttribute('revision'), 1)
    const bytes = Y.encodeStateAsUpdate(f.document)
    assert.equal(f.files.handle('/internal/whiteboard-save', { ...f.payload, xml: '<mxfile>stale</mxfile>' }).status, 409)
    assert.deepEqual(Y.encodeStateAsUpdate(f.document), bytes)
    const reopened = new Y.Doc()
    Y.applyUpdate(reopened, fs.readFileSync(path.join(f.folder, 'room.bin')))
    assert.equal(reopened.getXmlFragment('default').get(0).getAttribute('xml'), f.payload.xml)
    reopened.destroy()
  } finally { f.close() }
})
test('versions and document copies keep an independent editable board', () => {
  const f = fixture()
  try {
    const version = f.files.handle('/internal/snapshot', { ...f.payload, name: '修改前' }).result.id
    assert.equal(f.files.handle('/internal/whiteboard-save', f.payload).status, 200)
    const before = f.files.handle('/internal/version-preview', { ...f.payload, version }).result.state
    const historic = new Y.Doc(), copied = new Y.Doc()
    Y.applyUpdate(historic, Buffer.from(before, 'base64'))
    assert.equal(historic.getXmlFragment('default').get(0).getAttribute('xml'), '<mxfile/>')
    copyDocument(f.document, copied, { images: {}, attachments: {} })
    assert.equal(copied.getXmlFragment('default').get(0).getAttribute('xml'), f.payload.xml)
    assert.equal(copied.getXmlFragment('default').get(0).getAttribute('preview'), preview)
    copied.getXmlFragment('default').get(0).setAttribute('title', '副本')
    assert.equal(f.board.getAttribute('title'), f.payload.title)
    historic.destroy(); copied.destroy()
  } finally { f.close() }
})
test('missing, duplicated and oversized board payloads cannot mutate the document', () => {
  const f = fixture()
  try {
    assert.equal(f.files.handle('/internal/whiteboard-save', { ...f.payload, boardId: 'b'.repeat(32) }).status, 409)
    assert.equal(f.files.handle('/internal/whiteboard-save', { ...f.payload, xml: 'x'.repeat(1024 * 1024 + 1) }).status, 400)
    assert.equal(f.board.getAttribute('revision'), 0)
    const duplicate = new Y.XmlElement('whiteboard'); duplicate.setAttribute('id', boardId)
    f.document.getXmlFragment('default').insert(1, [duplicate])
    assert.equal(f.files.handle('/internal/whiteboard-save', f.payload).status, 409)
  } finally { f.close() }
})
