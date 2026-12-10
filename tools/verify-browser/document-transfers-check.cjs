/** Real MySQL/backend/collab/browser integration, using only disposable local data.
 * node tools/verify-browser/document-transfers-check.cjs <isolated-release-directory>
 */
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path'), os = require('node:os')
const http = require('node:http'), net = require('node:net')
const { spawn, execFileSync } = require('node:child_process')
const puppeteer = require('puppeteer-core')
const root = path.resolve(__dirname, '../..')
const Y = require(path.join(root, 'collab/node_modules/yjs'))
const release = path.resolve(process.argv[2])
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'scofendoc-transfers-'))
const api = 'http://127.0.0.1:18881', ui = 'http://127.0.0.1:15189'
const mysql = path.join(os.tmpdir(), 'scofendoc-build-tools/mysql-8.4.7-winx64/bin')
const children = [], logs = []
const secret = 'isolated-transfer-' + require('node:crypto').randomBytes(24).toString('hex')
let browser, site, currentPage, mysqlStarted = false
fs.writeFileSync(path.join(release, 'transfer-check-output.txt'), output)
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
function start(name, executable, args, env = {}, cwd = release) {
  const file = fs.openSync(path.join(output, name + '.log'), 'w'); logs.push(file)
  const child = spawn(executable, args, { cwd, windowsHide: true, env: { ...process.env, ...env }, stdio: ['ignore', file, file] })
  children.push(child); fs.writeFileSync(path.join(output, 'pids.json'), JSON.stringify(children.map(p => p.pid))); return child
}
function sql(query) { return execFileSync(path.join(mysql, 'mysql.exe'), ['--no-defaults', '-h127.0.0.1', '-P19806', '-uroot', '-N', '-B', 'transfers', '-e', query], { windowsHide: true, encoding: 'utf8', timeout: 5000 }).trim() }
async function request(url, session, method = 'GET', body, status = 200, headers = {}) {
  const response = await fetch(api + url, { method, headers: { ...(session ? { authorization: 'Bearer ' + session.token } : {}), ...(body && !(body instanceof FormData) && !(body instanceof Buffer) ? { 'content-type': 'application/json' } : {}), ...headers }, body: body === undefined ? undefined : body instanceof FormData || body instanceof Buffer ? body : JSON.stringify(body) })
  assert.equal(response.status, status, method + ' ' + url + ': ' + (status !== response.status ? await response.text() : ''))
  if (response.status === 204) return null
  return response.headers.get('content-type')?.includes('application/json') ? response.json() : Buffer.from(await response.arrayBuffer())
}
const create = (session, space, title, parentId = null) => request('/api/docs', session, 'POST', { workspaceId: space, parentId, title })
const list = (session, space) => request('/api/workspaces/' + space + '/docs', session)
const move = (session, doc, space, parentId = null, status = 200) => request(`/api/docs/${doc.id}/move`, session, 'POST', { workspaceId: space, parentId }, status)
const copy = (session, doc, space, children = false, parentId = null, status = 200) => request(`/api/docs/${doc.id}/copy`, session, 'POST', { workspaceId: space, parentId, title: doc.title + ' 副本', includeChildren: children, origin: ui }, status)
function element(name, attrs = {}, children = []) { const node = new Y.XmlElement(name); Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, value)); node.insert(0, children); return node }
function text(value, marks) { const node = new Y.XmlText(); node.insert(0, value, marks); return node }
const paragraph = value => element('paragraph', {}, [text(value)])
function seed(doc, nodes, comments = false) {
  const state = new Y.Doc()
  try { state.getXmlFragment('default').insert(0, nodes); if (comments) state.getMap('comments').set('original-thread', { body: '原文评论' }); fs.writeFileSync(path.join(output, 'rooms', doc.collabKey + '.bin'), Y.encodeStateAsUpdate(state)) }
  finally { state.destroy() }
}
async function content(doc, session) {
  const version = await request(`/api/docs/${doc.id}/versions`, session, 'POST', { name: '复制移动验收快照' })
  const preview = await request(`/api/docs/${doc.id}/versions/${version.id}`, session)
  const state = new Y.Doc(); Y.applyUpdate(state, Buffer.from(preview.state, 'base64')); return state
}
async function upload(session, doc, value, name) {
  const form = new FormData(); form.append('file', new Blob([value]), name); form.append('docId', String(doc.id))
  return request('/api/attachments', session, 'POST', form)
}
function fileCount(directory) { return fs.existsSync(directory) ? fs.readdirSync(directory, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).length : 0 }
async function setup() {
  // Refuse an occupied test port before connecting to or creating any database.
  await new Promise((resolve, reject) => {
    const probe = net.createServer(); probe.once('error', reject)
    probe.listen(19806, '127.0.0.1', () => probe.close(resolve))
  })
  fs.mkdirSync(path.join(output, 'rooms')); fs.mkdirSync(path.join(output, 'legacy'))
  execFileSync(path.join(mysql, 'mysqld.exe'), ['--no-defaults', '--initialize-insecure', '--datadir=' + path.join(output, 'mysql')], { windowsHide: true, timeout: 60000, stdio: 'ignore' })
  start('mysql', path.join(mysql, 'mysqld.exe'), ['--no-defaults', '--datadir=' + path.join(output, 'mysql'), '--port=19806', '--bind-address=127.0.0.1', '--mysqlx=OFF', '--log-error=' + path.join(output, 'mysql.err')])
  mysqlStarted = true
  for (let attempt = 0; ; attempt++) {
    try { execFileSync(path.join(mysql, 'mysql.exe'), ['--no-defaults', '-h127.0.0.1', '-P19806', '-uroot', '-e', 'CREATE DATABASE transfers'], { windowsHide: true, stdio: 'ignore' }); break }
    catch (error) { if (attempt > 60) throw error; await sleep(300) }
  }
  start('collab', process.execPath, ['server.js'], { JWT_SECRET: secret, COLLAB_HOST: '127.0.0.1', COLLAB_PORT: '19194', COLLAB_SEARCH_PORT: '19195', COLLAB_ACCESS_URL: api + '/internal/collab-access', COLLAB_DATA_DIR: path.join(output, 'rooms') }, path.join(release, 'collab'))
  start('backend', 'java', ['-jar', path.join(release, 'backend/target/scofen-doc-backend-0.1.0.jar')], {
    JWT_SECRET: secret, SERVER_PORT: '18881', SERVER_ADDRESS: '127.0.0.1', REGISTRATION_MODE: 'open',
    DB_URL: 'jdbc:mysql://127.0.0.1:19806/transfers?useSSL=false&allowPublicKeyRetrieval=true', DB_USER: 'root', DB_PASSWORD: '',
    COLLAB_SEARCH_URL: 'http://127.0.0.1:19195/internal/search', SCOFENDOC_ATTACHMENTS_DIR: path.join(output, 'attachments'), SCOFENDOC_FILES_DIR: path.join(output, 'legacy'), LOG_FILE: path.join(output, 'backend-app.log'),
  })
  for (let attempt = 0; ; attempt++) {
    try { if ((await fetch(api + '/api/health', { signal: AbortSignal.timeout(500) })).ok) break } catch {}
    if (attempt > 120 || children.some(child => child.exitCode !== null)) throw Error('Isolated services did not start: ' + output)
    await sleep(500)
  }
  site = http.createServer((req, res) => {
    const url = new URL(req.url, ui)
    if (url.pathname.startsWith('/scofendoc/api/')) {
      const upstream = http.request(api + url.pathname.slice('/scofendoc'.length) + url.search, { method: req.method, headers: req.headers }, result => { res.writeHead(result.statusCode, result.headers); result.pipe(res) })
      upstream.on('error', error => { if (!res.headersSent) res.writeHead(502).end(error.message); else res.destroy() }); req.pipe(upstream); return
    }
    const relative = url.pathname.startsWith('/scofendoc/assets/') ? 'assets/' + path.basename(url.pathname) : 'index.html'
    const file = path.join(release, 'frontend/dist', relative)
    if (!fs.existsSync(file)) return res.writeHead(404).end()
    res.setHeader('Content-Type', file.endsWith('.js') ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html'); res.end(fs.readFileSync(file))
  })
  site.on('upgrade', (req, socket, head) => {
    const upstream = net.connect(19194, '127.0.0.1', () => {
      upstream.write('GET / HTTP/1.1\r\n' + Object.entries(req.headers).map(([key, value]) => key + ': ' + value).join('\r\n') + '\r\n\r\n')
      if (head.length) upstream.write(head)
      socket.pipe(upstream); upstream.pipe(socket)
    })
    socket.on('error', () => upstream.destroy()); upstream.on('error', () => socket.destroy()); socket.on('close', () => upstream.destroy())
  })
  await new Promise(resolve => site.listen(15189, '127.0.0.1', resolve))
}
async function main() {
  await setup()
  const register = username => request('/api/auth/register', null, 'POST', { username, password: 'Transfer-check-123', displayName: username })
  const owner = await register('transfer_owner'), reader = await register('transfer_reader'), editor = await register('transfer_editor'), outsider = await register('transfer_outsider')
  const space = (session, name, type) => request('/api/workspaces', session, 'POST', { name, type, kind: 'DOC' })
  const personal = await space(owner, '个人资料', 'PERSONAL'), team = await space(owner, '团队资料', 'TEAM'), privateTarget = await space(reader, '阅读者的个人空间', 'PERSONAL')
  await request(`/api/workspaces/${team.id}/members`, owner, 'POST', { username: reader.user.username, role: 'VIEWER' })
  await request(`/api/workspaces/${team.id}/members`, owner, 'POST', { username: editor.user.username, role: 'EDITOR' })
  const parent = await create(owner, team.id, '团队目标目录'), other = await create(owner, personal.id, '个人目标目录')
  const source = await create(owner, personal.id, '源文档'), child = await create(owner, personal.id, '一级子文档', source.id), grandchild = await create(owner, personal.id, '二级子文档', child.id)
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j1ioAAAAASUVORK5CYII=', 'base64')
  const image = await request('/api/images/raw?docId=' + source.id, owner, 'POST', png, 200, { 'content-type': 'image/png' })
  const attachment = await upload(owner, source, '<html>prototype</html>', '原型.html')
  seed(source, [element('heading', { level: 1, numbered: true }, [text('正文标题', { bold: {}, highlight: { color: '#fff1b8' } })]),
    element('paragraph', { textAlign: 'center', lineHeight: '1.8' }, [text('格式完整正文', { underline: {}, comment: { id: 'original-thread' } })]),
    element('image', { src: image.url, alt: '私有图片' }), element('attachment', { id: attachment.id, name: attachment.name, size: attachment.size }),
    element('whiteboard', { id: 'a'.repeat(32), title: '可编辑画板', xml: '<mxfile/>', revision: 0, preview: '' }),
    element('paragraph', {}, [text('子文档链接', { link: { href: `${ui}/scofendoc/?space=${personal.id}&doc=${child.id}` } })]),
    element('table', {}, [element('tableRow', {}, [element('tableCell', {}, [paragraph('表格原文')])])]),
  ], true)
  seed(child, [paragraph('子文档正文'), element('paragraph', {}, [text('返回父文档', { link: { href: `?space=${personal.id}&doc=${source.id}` } })])])
  seed(grandchild, [paragraph('孙文档正文')])
  assert.deepEqual(await request(`/api/docs/${source.id}/transfer-info`, owner), { descendants: 2, canCopyChildren: true, canMove: true, canMoveAcrossSpaces: true })
  browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox', '--no-proxy-server'], defaultViewport: { width: 1440, height: 1000 } })
  const page = currentPage = await browser.newPage(), errors = []
  page.on('pageerror', error => errors.push(error.message))
  async function login(page, session, doc, workspace) {
    await page.goto(ui + '/scofendoc/', { waitUntil: 'domcontentloaded' })
    await page.evaluate(session => { localStorage.setItem('scofendoc.token', session.token); localStorage.setItem('scofendoc.user', JSON.stringify(session.user)) }, session)
    await page.goto(ui + `/scofendoc/?space=${workspace}&doc=${doc.id}`, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => document.querySelector('.connection-state')?.textContent.includes('协同已连接'))
  }
  async function button(selector, label) {
    const handle = await page.evaluateHandle((selector, label) => [...document.querySelectorAll(selector)].find(button => button.textContent.trim() === label), selector, label)
    assert.ok(handle.asElement(), 'Missing button ' + label); return handle.asElement()
  }
  await login(page, owner, source, personal.id)
  await page.hover(`[data-doc-id="${source.id}"]`); await page.click(`[data-doc-id="${source.id}"] .more`)
  await (await button('.ctx-menu button', '复制文档')).click()
  await page.waitForSelector('.transfer-checkbox input:checked')
  await page.select('[aria-label="目标空间"]', String(team.id))
  await page.waitForSelector('.transfer-folder[title="团队目标目录"]')
  await page.click('.transfer-folder[title="团队目标目录"]')
  await page.$eval('[aria-label="副本名称"]', input => { input.value = '递归复制副本'; input.dispatchEvent(new Event('input', { bubbles: true })) })
  await page.screenshot({ path: path.join(output, 'recursive-copy-dialog.png') })
  await page.click('.transfer-footer button[type=submit]')
  await page.waitForSelector('.transfer-form', { hidden: true })
  const targetDocs = await list(owner, team.id)
  const copied = targetDocs.find(doc => doc.title === '递归复制副本'), copiedChild = targetDocs.find(doc => doc.parentId === copied?.id), copiedGrandchild = targetDocs.find(doc => doc.parentId === copiedChild?.id)
  assert.ok(copied && copiedChild && copiedGrandchild)
  assert.equal(copied.parentId, parent.id); assert.notEqual(copied.collabKey, source.collabKey)
  const copiedState = await content(copied, owner)
  try {
    const nodes = copiedState.getXmlFragment('default').toArray()
    assert.equal(nodes.length, 7); assert.equal(nodes[0].getAttribute('numbered'), true)
    assert.deepEqual(nodes[0].get(0).toDelta()[0].attributes.highlight, { color: '#fff1b8' })
    assert.equal(nodes[1].getAttribute('textAlign'), 'center'); assert.equal(nodes[1].get(0).toDelta()[0].attributes.comment, undefined)
    assert.equal(copiedState.getMap('comments').size, 0)
    assert.equal(nodes[2].getAttribute('src'), image.url.replace('/' + source.id + '/', '/' + copied.id + '/'))
    assert.notEqual(nodes[3].getAttribute('id'), attachment.id)
    assert.equal(nodes[4].getAttribute('xml'), '<mxfile/>')
    const link = new URL(nodes[5].get(0).toDelta()[0].attributes.link.href)
    assert.equal(link.searchParams.get('doc'), String(copiedChild.id)); assert.equal(link.searchParams.get('space'), String(team.id))
  } finally { copiedState.destroy() }
  const childState = await content(copiedChild, owner)
  assert.equal(new URL(childState.getXmlFragment('default').get(1).get(0).toDelta()[0].attributes.link.href, ui).searchParams.get('doc'), String(copied.id)); childState.destroy()
  const copiedFiles = (await request(`/api/docs/${copied.id}/attachments`, owner)).files
  assert.equal(copiedFiles.length, 1); assert.equal(copiedFiles[0].name, '原型.html')
  assert.deepEqual(await request(`/api/attachments/${copiedFiles[0].id}/download`, reader), Buffer.from('<html>prototype</html>'))
  await request(image.url, reader, 'GET', undefined, 403)
  assert.ok((await request(image.url.replace('/' + source.id + '/', '/' + copied.id + '/'), reader)).length > 0)
  const single = await copy(reader, copied, privateTarget.id)
  assert.equal((await list(reader, privateTarget.id)).filter(doc => doc.parentId === single.id).length, 0)
  await copy(outsider, source, privateTarget.id, true, null, 403)
  await copy(reader, source, privateTarget.id, true, null, 403)
  const editorPrivate = await space(editor, '编辑者个人空间', 'PERSONAL')
  await move(editor, copied, editorPrivate.id, null, 403)
  await move(owner, copied, team.id, copiedGrandchild.id, 400)
  await move(owner, copied, personal.id, parent.id, 400)
  const snapshot = await request(`/api/docs/${copied.id}/versions`, owner, 'POST', { name: '移动前历史' })
  const trashed = await create(owner, team.id, '回收站子文档', copied.id)
  await request('/api/docs/' + trashed.id, owner, 'DELETE')
  // A second browser context keeps a real viewer connection open during the move.
  const context = await browser.createBrowserContext(), readerPage = await context.newPage()
  await login(readerPage, reader, copied, team.id)
  await readerPage.evaluate(() => document.querySelector('.tiptap').editor.extensionManager.extensions.find(extension => extension.name === 'collaborationCursor').options.provider.on('close', ({ event }) => { window.closedForMove = event.code }))
  await page.goto(ui + `/scofendoc/?space=${team.id}&doc=${copied.id}`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => document.querySelector('.tiptap')?.getAttribute('contenteditable') === 'true')
  await page.click('.doc-menu-trigger'); await (await button('.document-menu-popup button', '移动到')).click()
  await page.waitForFunction(() => !!document.querySelector('.transfer-footer button[type=submit]'))
  await page.select('[aria-label="目标空间"]', String(personal.id))
  await page.waitForSelector('.transfer-folder[title="个人目标目录"]'); await page.click('.transfer-folder[title="个人目标目录"]')
  await page.screenshot({ path: path.join(output, 'cross-space-move-dialog.png') })
  await page.waitForFunction(() => !document.querySelector('.transfer-footer button[type=submit]').disabled)
  await page.click('.transfer-footer button[type=submit]'); await page.waitForSelector('.transfer-form', { hidden: true })
  await readerPage.waitForFunction(() => window.closedForMove === 4403)
  await page.waitForFunction(space => new URL(location.href).searchParams.get('space') === String(space), {}, personal.id)
  await page.waitForSelector('.doc-menu-trigger')
  const moved = await request('/api/docs/' + copied.id, owner)
  assert.equal(moved.workspaceId, personal.id); assert.equal(moved.parentId, other.id); assert.equal(moved.collabKey, copied.collabKey)
  const movedDocs = await list(owner, personal.id)
  assert.equal(movedDocs.find(doc => doc.id === copiedChild.id).parentId, copied.id)
  assert.equal(movedDocs.find(doc => doc.id === copiedGrandchild.id).parentId, copiedChild.id)
  assert.equal((await list(owner, team.id)).some(doc => [copied.id, copiedChild.id, copiedGrandchild.id].includes(doc.id)), false)
  await request('/api/docs/' + copied.id, reader, 'GET', undefined, 403)
  await request(`/api/attachments/${copiedFiles[0].id}/download`, reader, 'GET', undefined, 403)
  assert.deepEqual(await request(`/api/attachments/${copiedFiles[0].id}/download`, owner), Buffer.from('<html>prototype</html>'))
  assert.ok((await request(`/api/docs/${copied.id}/versions/${snapshot.id}`, owner)).state)
  await request(`/api/docs/${trashed.id}/restore`, owner, 'POST')
  const restored = await request('/api/docs/' + trashed.id, owner)
  assert.equal(restored.workspaceId, team.id); assert.equal(restored.parentId, null)
  await context.close()
  // A partial copy failure rolls back every document, media link, attachment file and prepared room.
  const failureRoot = await create(owner, personal.id, '回滚根'), failureChild = await create(owner, personal.id, '回滚子', failureRoot.id)
  seed(failureRoot, [paragraph('不会留下半份副本')]); seed(failureChild, [paragraph('子文档附件')])
  const broken = await upload(owner, failureChild, 'test attachment', 'broken.txt')
  const stored = sql('SELECT stored_name FROM attachment WHERE id=' + Number(broken.id))
  const physical = path.resolve(output, 'attachments', stored)
  assert.ok(physical.startsWith(path.resolve(output, 'attachments') + path.sep))
  fs.renameSync(physical, physical + '.hold')
  const beforeDocs = (await list(owner, team.id)).length, beforeFiles = fileCount(path.join(output, 'attachments')), beforeRooms = fs.readdirSync(path.join(output, 'rooms')).filter(file => file.endsWith('.bin')).length
  await copy(owner, failureRoot, team.id, true, null, 500)
  assert.equal((await list(owner, team.id)).length, beforeDocs)
  assert.equal(fileCount(path.join(output, 'attachments')), beforeFiles)
  assert.equal(fs.readdirSync(path.join(output, 'rooms')).filter(file => file.endsWith('.bin')).length, beforeRooms)
  fs.renameSync(physical + '.hold', physical)
  const recovered = await copy(owner, failureRoot, team.id, true)
  assert.ok((await list(owner, team.id)).some(doc => doc.parentId === recovered.id))
  const [a, b] = await Promise.all([copy(owner, source, team.id), copy(owner, recovered, personal.id)])
  assert.ok(a.id && b.id)
  // Shared single documents do not expose or recursively copy the private source tree.
  await request(`/api/docs/${source.id}/collaborators`, owner, 'POST', { username: outsider.user.username, role: 'VIEWER' }, 204)
  const sharedInfo = await request(`/api/docs/${source.id}/transfer-info`, outsider)
  assert.equal(sharedInfo.descendants, 0); assert.equal(sharedInfo.canCopyChildren, false)
  const outsiderSpace = await space(outsider, '外部个人空间', 'PERSONAL')
  await copy(outsider, source, outsiderSpace.id, true, null, 403)
  assert.ok((await copy(outsider, source, outsiderSpace.id)).id)
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
  await page.waitForSelector('.doc-menu-trigger')
  await page.click('.doc-menu-trigger'); await (await button('.document-menu-popup button', '创建副本')).click()
  await page.waitForSelector('.transfer-form'); await page.screenshot({ path: path.join(output, 'mobile-transfer-dialog.png') })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  assert.equal(await page.evaluate(() => {
    const title = document.querySelector('.document-transfer-modal .modal-head h3'), rect = title.getBoundingClientRect()
    return document.elementFromPoint(rect.left + 2, rect.top + 2)?.closest('.document-transfer-modal') !== null
  }), true, 'Mobile modal title must remain above the navigation bar')
  assert.deepEqual(errors, [])
  console.log('PASS recursive/single copies, rich content and media isolation, cross-space subtree moves, live permission revocation, cycles, rollback, concurrent transfers, desktop/mobile destination UI')
  console.log(output)
}
main().catch(async error => { if (currentPage) { await currentPage.screenshot({ path: path.join(output, 'failure.png') }); console.log(await currentPage.evaluate(() => ({ url: location.href, text: document.body.innerText.slice(0, 2400) }))) }; console.error(error); console.log('Logs and screenshots: ' + output); process.exitCode = 1 })
  .finally(async () => { try { if (browser) await browser.close(); if (site) { site.closeAllConnections(); site.close() } } finally {
    // Windows mysqld may spawn a child; stop the server through its own isolated port.
    if (mysqlStarted) try { execFileSync(path.join(mysql, 'mysql.exe'), ['--no-defaults', '-h127.0.0.1', '-P19806', '-uroot', '-e', 'SHUTDOWN'], { windowsHide: true, timeout: 10000, stdio: 'ignore' }) } catch {}
    for (const child of children.reverse()) if (child.exitCode === null) child.kill(); logs.forEach(file => fs.closeSync(file))
  } })
