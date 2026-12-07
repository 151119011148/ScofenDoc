/** Integration test against isolated backend/collab/Vite and a real, local draw.io editor.
 * API_BASE=http://127.0.0.1:19281 UI_BASE=http://127.0.0.1:15193 node tools/verify-browser/whiteboard-check.cjs
 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const puppeteer = require('puppeteer-core')
const Y = require(path.resolve(__dirname, '../../collab/node_modules/yjs'))
const { unzipSync } = require(path.resolve(__dirname, '../../frontend/node_modules/fflate'))
const api = process.env.API_BASE || 'http://127.0.0.1:19281'
const ui = process.env.UI_BASE || 'http://127.0.0.1:15193'
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'scofendoc-whiteboard-check-'))
const json = (method, data) => ({ method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) })
async function request(url, session, init = {}, status = 200) {
  const response = await fetch(api + url, { ...init, headers: { ...init.headers, ...(session ? { authorization: 'Bearer ' + session.token } : {}) } })
  assert.equal(response.status, status, url + ': ' + await response.clone().text())
  return response.status === 204 ? null : response.json()
}
function graph(label) {
  return '<mxfile><diagram name="架构图"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>' +
    '<mxCell id="2" value="' + label + '" style="rounded=1;whiteSpace=wrap;html=1;fillColor=#dae8fc;strokeColor=#6c8ebf;" vertex="1" parent="1"><mxGeometry x="120" y="100" width="220" height="90" as="geometry"/></mxCell>' +
    '<mxCell id="3" value="数据服务" style="rounded=1;whiteSpace=wrap;html=1;fillColor=#d5e8d4;strokeColor=#82b366;" vertex="1" parent="1"><mxGeometry x="440" y="100" width="180" height="90" as="geometry"/></mxCell>' +
    '<mxCell id="4" edge="1" source="2" target="3" parent="1" style="edgeStyle=orthogonalEdgeStyle;endArrow=block;"><mxGeometry relative="1" as="geometry"/></mxCell></root></mxGraphModel></diagram></mxfile>'
}
function boardFromState(base64) {
  const doc = new Y.Doc()
  Y.applyUpdate(doc, Buffer.from(base64, 'base64'))
  const result = doc.getXmlFragment('default').toArray().find(node => node.nodeName === 'whiteboard')?.getAttributes()
  doc.destroy(); return result
}
async function main() {
  const suffix = String(Date.now()).slice(-8)
  const register = name => request('/api/auth/register', null, json('POST', { username: 'wb' + name + suffix, password: 'Board-test-89!', displayName: name + ' 画板验收' }))
  const owner = await register('owner'), reader = await register('reader'), outsider = await register('outside')
  const spaces = await request('/api/workspaces', owner)
  const workspaceId = spaces.find(space => space.role === 'OWNER').id
  const doc = await request('/api/docs', owner, json('POST', { workspaceId, title: '画板验收 ' + suffix, parentId: null }))
  await request(`/api/docs/${doc.id}/collaborators`, owner, json('POST', { username: reader.user.username, role: 'VIEWER' }), 204)
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true,
    args: ['--no-sandbox', '--no-proxy-server'], defaultViewport: { width: 1500, height: 1000 } })
  const page = await browser.newPage(), errors = []
  const networkErrors = []
  page.on('console', item => { if (item.type() === 'error') networkErrors.push(item.text().slice(0, 250)) })
  page.on('requestfailed', request => networkErrors.push(request.url().slice(0, 180) + ': ' + request.failure()?.errorText))
  page.on('pageerror', error => errors.push(error.message))
  const editorButton = async () => page.waitForFunction(() => !document.querySelector('.whiteboard-save')?.disabled, { timeout: 75000 })
  const loadGraph = async label => {
    await page.evaluate(xml => document.querySelector('.whiteboard-editor iframe').contentWindow.postMessage(JSON.stringify({ action: 'load', xml, autosave: 1 }), '*'), graph(label))
    await new Promise(resolve => setTimeout(resolve, 500))
  }
  try {
    await page.goto(ui)
    await page.evaluate(session => { localStorage.setItem('scofendoc.token', session.token); localStorage.setItem('scofendoc.user', JSON.stringify(session.user)) }, owner)
    await page.goto(ui + `/?space=${workspaceId}&doc=${doc.id}`, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => document.querySelector('.tiptap')?.getAttribute('contenteditable') === 'true')
    await page.click('.tiptap'); await page.keyboard.type('/huaban')
    await page.waitForSelector('.slash-list')
    const insert = await page.evaluateHandle(() => [...document.querySelectorAll('.slash-list button')].find(button => button.textContent.includes('画板')))
    await insert.asElement().click()
    await page.waitForSelector('.whiteboard-wrap')
    const boardId = await page.$eval('.whiteboard-wrap', element => element.dataset.boardId)
    assert.match(boardId, /^[a-f0-9]{32}$/)
    await page.click('.whiteboard-empty'); await editorButton()
    await loadGraph('业务系统 A')
    await page.screenshot({ path: path.join(output, 'editor.png') })
    await page.click('.whiteboard-save')
    await page.waitForFunction(() => !document.querySelector('.whiteboard-editor') || !!document.querySelector('.whiteboard-editor-error'), { timeout: 50000 })
    assert.equal(await page.$('.whiteboard-editor-error'), null, await page.$eval('body', element => element.innerText.slice(-500)))
    await page.waitForSelector('.whiteboard-canvas img')
    await page.waitForFunction(() => document.querySelector('.whiteboard-canvas img')?.naturalWidth > 0)
    const attributes = () => page.evaluate(() => {
      let result
      document.querySelector('.tiptap').editor.state.doc.descendants(node => { if (node.type.name === 'whiteboard') result = node.attrs })
      return result
    })
    const savedA = { ...await attributes(), room: doc.collabKey }
    assert.equal(savedA.revision, 1)
    assert.ok(savedA.preview.startsWith('data:image/png;base64,'))
    const version = await request(`/api/docs/${doc.id}/versions`, owner, json('POST', { name: '画板 A' }))
    await page.screenshot({ path: path.join(output, 'document.png') })
    // A second editor, a stale save, a viewer and an outsider all use the real permission boundary.
    const url = `/api/docs/${doc.id}/whiteboards/${boardId}`
    await request(url, owner, json('PUT', { ...savedA, revision: 0 }), 409)
    await request(url, owner, json('PUT', { ...savedA, room: 'outdated-document-room' }), 409)
    await request(url, reader, json('PUT', savedA), 403)
    await request(url, outsider, json('PUT', savedA), 403)
    await request(url, owner, json('PUT', { ...savedA, xml: '<!DOCTYPE x [<!ENTITY a SYSTEM "file:///etc/passwd">]><mxfile>&a;</mxfile>' }), 400)
    await request(url, owner, json('PUT', { ...savedA, preview: 'data:text/html;base64,PHNjcmlwdD4=' }), 400)
    await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForSelector('.whiteboard-canvas img')
    assert.equal((await attributes()).revision, 1)
    await page.click('.whiteboard-tools button'); await editorButton(); await loadGraph('业务系统 B')
    await page.click('.whiteboard-save'); await page.waitForSelector('.whiteboard-editor', { hidden: true, timeout: 50000 })
    await page.waitForFunction(() => {
      let revision = 0; document.querySelector('.tiptap').editor.state.doc.descendants(node => { if (node.type.name === 'whiteboard') revision = node.attrs.revision }); return revision === 2
    })
    const savedB = { ...await attributes(), room: doc.collabKey }
    assert.notEqual(savedB.xml, savedA.xml)
    const historic = await request(`/api/docs/${doc.id}/versions/${version.id}`, owner)
    assert.equal(boardFromState(historic.state).xml, savedA.xml)
    const copy = await request(`/api/docs/${doc.id}/copy`, owner, json('POST', { workspaceId, parentId: null, title: '画板副本' }))
    const copyVersion = await request(`/api/docs/${copy.id}/versions`, owner, json('POST', { name: '副本验收' }))
    const copyPreview = await request(`/api/docs/${copy.id}/versions/${copyVersion.id}`, owner)
    assert.equal(boardFromState(copyPreview.state).xml, savedB.xml)
    const largeXml = graph('中文'.repeat(160000))
    await request(`/api/docs/${copy.id}/whiteboards/${boardId}`, owner, json('PUT', { ...savedB, room: copy.collabKey, xml: largeXml }))
    const largeVersion = await request(`/api/docs/${copy.id}/versions`, owner, json('POST', { name: '大画板 Unicode' }))
    assert.equal(boardFromState((await request(`/api/docs/${copy.id}/versions/${largeVersion.id}`, owner)).state).xml, largeXml)
    const restored = await request(`/api/docs/${copy.id}/versions/${copyVersion.id}/restore`, owner, { method: 'POST' })
    assert.notEqual(restored.collabKey, copy.collabKey)
    await request(`/api/docs/${copy.id}/whiteboards/${boardId}`, owner, json('PUT', { ...savedB, room: copy.collabKey, revision: savedB.revision + 1 }), 409)
    const restoredVersion = await request(`/api/docs/${copy.id}/versions`, owner, json('POST', { name: '恢复验收' }))
    const restoredBoard = boardFromState((await request(`/api/docs/${copy.id}/versions/${restoredVersion.id}`, owner)).state)
    assert.equal(restoredBoard.xml, savedB.xml)
    await request(`/api/docs/${copy.id}/whiteboards/${boardId}`, owner, json('PUT', { ...savedB, room: restored.collabKey }))
    // A live concurrent save keeps the editor open with a downloadable local draft.
    await page.click('.whiteboard-tools button'); await editorButton(); await loadGraph('冲突草稿')
    await request(url, owner, json('PUT', savedB))
    await page.click('.whiteboard-save')
    await page.waitForSelector('.whiteboard-editor-error')
    assert.match(await page.$eval('.whiteboard-editor-error', element => element.textContent), /其他人修改/)
    page.once('dialog', dialog => dialog.accept())
    await page.click('[aria-label="关闭画板"]')
    await page.waitForSelector('.whiteboard-editor', { hidden: true })
    // Word exports contain the saved preview, and the source remains downloadable.
    const cdp = await page.createCDPSession()
    await cdp.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: output })
    await page.click('.doc-menu-trigger')
    await page.evaluate(() => [...document.querySelectorAll('.document-menu-popup button')].find(button => button.textContent.includes('下载为')).click())
    await page.evaluate(() => [...document.querySelectorAll('.document-submenu button')].find(button => button.textContent.includes('Word 文档')).click())
    await page.waitForFunction(() => document.querySelector('.word-export-status')?.textContent.includes('Word 已生成'), { timeout: 30000 })
    for (let i = 0; i < 60 && !fs.readdirSync(output).some(name => name.endsWith('.docx')); i++) await new Promise(resolve => setTimeout(resolve, 100))
    const word = fs.readdirSync(output).find(name => name.endsWith('.docx')); assert.ok(word)
    const parts = unzipSync(fs.readFileSync(path.join(output, word)))
    assert.ok(Object.keys(parts).some(name => name.startsWith('word/media/') && name.endsWith('.png')))
    await page.evaluate(() => [...document.querySelectorAll('.whiteboard-tools button')].find(button => button.textContent === '源图').click())
    for (let i = 0; i < 60 && !fs.readdirSync(output).some(name => name.endsWith('.drawio')); i++) await new Promise(resolve => setTimeout(resolve, 100))
    const drawing = fs.readdirSync(output).find(name => name.endsWith('.drawio')); assert.ok(drawing)
    assert.equal(fs.readFileSync(path.join(output, drawing), 'utf8'), savedB.xml)
    // Export and re-import the actual Markdown artifact, including the editable source and preview.
    await page.evaluate(async docId => {
      const { exportMarkdown } = await import('/src/documentFiles.ts')
      await exportMarkdown(document.querySelector('.tiptap').editor, docId, '画板往返验收')
    }, doc.id)
    for (let i = 0; i < 60 && !fs.readdirSync(output).some(name => name.endsWith('.md')); i++) await new Promise(resolve => setTimeout(resolve, 100))
    const markdown = fs.readFileSync(path.join(output, fs.readdirSync(output).find(name => name.endsWith('.md'))), 'utf8')
    const imported = await page.evaluate(async ({ markdown, docId }) => {
      const { importMarkdown } = await import('/src/documentFiles.ts')
      const editor = document.querySelector('.tiptap').editor
      await importMarkdown(new File([markdown], 'board.md', { type: 'text/markdown' }), editor, docId)
      const nodes = []; editor.state.doc.descendants(node => { if (node.type.name === 'whiteboard') nodes.push(node.attrs) })
      return nodes
    }, { markdown, docId: doc.id })
    assert.equal(imported.length, 2)
    assert.equal(imported[1].xml, savedB.xml)
    assert.equal(imported[1].preview, savedB.preview)
    assert.notEqual(imported[0].id, imported[1].id)
    await page.evaluate(session => { localStorage.setItem('scofendoc.token', session.token); localStorage.setItem('scofendoc.user', JSON.stringify(session.user)) }, reader)
    await page.goto(ui + `/?shared=${doc.id}`)
    await page.waitForSelector('.whiteboard-wrap')
    assert.equal(await page.$$eval('.whiteboard-tools button', buttons => buttons.some(button => button.textContent.includes('编辑'))), false)
    assert.ok(await page.$('.whiteboard-canvas img'))
    assert.deepEqual(errors, [])
    console.log('PASS real editor insert/save/reopen, live conflict/draft protection, permissions, large Unicode payload, history/restore, copy, viewer, Word, native source and Markdown roundtrip')
    console.log(output)
  } catch (error) {
    await page.screenshot({ path: path.join(output, 'failure.png') })
    console.log({ errors, networkErrors: networkErrors.slice(-15), page: await page.$eval('body', element => element.innerText.slice(-700)) })
    for (const frame of page.frames().filter(frame => frame.url().includes('/drawio/'))) console.log('Editor:', await frame.evaluate(() => document.body.innerText.slice(0, 800)).catch(() => 'unavailable'))
    throw error
  } finally { await browser.close() }
}
main().catch(error => { console.error(error); console.log(output); process.exitCode = 1 })
