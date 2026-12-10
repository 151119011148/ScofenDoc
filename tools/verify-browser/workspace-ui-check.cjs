/** Local UI regression with a real collaboration server and fixture APIs.
 * node tools/verify-browser/workspace-ui-check.cjs <production-dist> [output-directory] [content.json]
 * Does not sign into, modify or download content from production.
 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const http = require('node:http')
const puppeteer = require('puppeteer-core')
const root = path.resolve(__dirname, '../..')
const { Server } = require(path.join(root, 'collab/node_modules/@hocuspocus/server'))
const Y = require(path.join(root, 'collab/node_modules/yjs'))
const dist = path.resolve(process.argv[2] || path.join(root, 'frontend/dist'))
const output = path.resolve(process.argv[3] || fs.mkdtempSync(path.join(os.tmpdir(), 'scofendoc-workspace-')))
fs.mkdirSync(output, { recursive: true })
const origin = 'http://127.0.0.1:15185'
const text = value => ({ type: 'text', text: value })
const paragraph = value => ({ type: 'paragraph', content: [text(value)] })
const content = process.argv[4] ? JSON.parse(fs.readFileSync(process.argv[4], 'utf8')) : {
  type: 'doc', content: [
    { type: 'heading', attrs: { level: 1 }, content: [text('需求分析')] },
    paragraph('在统一工作区维护产品结构、设计资料与交付内容。'),
    { type: 'table', content: ['角色|主要场景|系统约束', '管理员|维护分类与结构|在当前空间内操作', '编辑者|维护文档与文件|校验源版本和权限'].map(line => ({
      type: 'tableRow', content: line.split('|').map(value => ({ type: 'tableCell', content: [paragraph(value)] })),
    })) },
    { type: 'image', attrs: { src: '/api/docs/687/images/' + 'a'.repeat(32), alt: '方案图' } },
    ...Array.from({ length: 18 }, (_, i) => [
      { type: 'heading', attrs: { level: 2 }, content: [text('系统设计 ' + (i + 1))] },
      ...Array.from({ length: 3 }, () => paragraph('通过明确的版本、权限和协作规则，保持产品结构与设计资料一致。')),
    ]).flat(),
  ],
}
let viewer = false
const savedDocuments = new Map()
const collaboration = Server.configure({
  address: '127.0.0.1', port: 19184, quiet: true,
  onAuthenticate({ connection }) { connection.readOnly = viewer; return {} },
  onChange({ document, documentName }) { savedDocuments.set(documentName, Y.encodeStateAsUpdate(document)) },
  onLoadDocument({ document, documentName }) {
    const update = savedDocuments.get(documentName)
    if (update) Y.applyUpdate(document, update)
  },
})
const staticServer = http.createServer((request, response) => {
  const url = new URL(request.url, origin)
  const name = url.pathname.startsWith('/scofendoc/assets/') ? url.pathname.slice('/scofendoc/assets/'.length) : 'index.html'
  if (!/^[\w.-]+\.(?:html|css|js)$/.test(name)) { response.writeHead(404).end(); return }
  const file = name === 'index.html' ? path.join(dist, name) : path.join(dist, 'assets', name)
  if (!fs.existsSync(file)) { response.writeHead(404).end(); return }
  response.setHeader('Content-Type', name.endsWith('.js') ? 'application/javascript' : name.endsWith('.css') ? 'text/css' : 'text/html')
  response.end(fs.readFileSync(file))
})
async function main() {
  await collaboration.listen()
  await new Promise(resolve => staticServer.listen(15185, '127.0.0.1', resolve))
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true, args: ['--no-sandbox', '--no-proxy-server'], defaultViewport: { width: 1680, height: 1050 },
  })
  let page
  const errors = []
  try {
    page = await browser.newPage()
    page.on('pageerror', error => { errors.push(error.message); console.error(error.stack) })
    await page.evaluateOnNewDocument(() => {
      localStorage.setItem('scofendoc.token', 'fixture-session')
      localStorage.setItem('scofendoc.user', JSON.stringify({ id: 1, username: 'fixture', displayName: '验收用户', color: '#3370ff', admin: true }))
      const NativeWebSocket = window.WebSocket
      window.WebSocket = class extends NativeWebSocket {
        constructor(url, protocols) { super(String(url).includes('/scofendoc/collab') ? 'ws://127.0.0.1:19184' : url, protocols) }
      }
    })
    const png = await page.evaluate(() => {
      const canvas = document.createElement('canvas'); canvas.width = 800; canvas.height = 240
      const context = canvas.getContext('2d'); context.fillStyle = '#edf2ff'; context.fillRect(0, 0, 800, 240)
      context.fillStyle = '#3370ff'; context.font = '28px sans-serif'; context.fillText('Product architecture', 40, 100)
      return canvas.toDataURL('image/png').split(',')[1]
    })
    await page.setRequestInterception(true)
    let importedDoc
    const fixtureRequest = request => {
      const url = new URL(request.url())
      if (url.origin !== origin || !url.pathname.startsWith('/scofendoc/api/')) return request.continue()
      const route = url.pathname.replace(/^\/scofendoc/, '')
      const json = data => request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(data) })
      if (route === '/api/docs' && request.method() === 'POST') {
        importedDoc = { id: 688, workspaceId: 1, parentId: null, title: JSON.parse(request.postData()).title, number: '2', collabKey: 'markdown-fixture', sortOrder: 1, updatedAt: '2026-12-10T09:00:00' }
        return json(importedDoc)
      }
      if (route === '/api/docs/688' && importedDoc) return json(importedDoc)
      if (route === '/api/docs/687/versions') return json([{ id: 'fixture-version', name: '验收快照', createdAt: '2026-12-10T09:00:00' }])
      if (route === '/api/docs/687/versions/fixture-version') return json({ text: '需求分析', truncated: false, state: Buffer.from(savedDocuments.get('workspace-fixture')).toString('base64') })
      if (route === '/api/auth/me') return json({ id: 1, username: 'fixture', displayName: '验收用户', color: '#3370ff', admin: true })
      if (route === '/api/workspaces') return json([{ id: 1, name: '数字样机', type: 'PERSONAL', kind: 'DOC', role: viewer ? 'VIEWER' : 'OWNER', memberCount: 1 }])
      if (route === '/api/workspaces/1/docs') return json([
        { id: 1, workspaceId: 1, parentId: null, title: '项目资料', number: '1', collabKey: 'parent-fixture', sortOrder: 0, updatedAt: '2026-12-04T09:00:00' },
        { id: 687, workspaceId: 1, parentId: 1, title: '数字样机设计文档', number: '1.1', collabKey: 'workspace-fixture', sortOrder: 0, attachmentCount: 1, updatedAt: '2026-12-04T09:00:00' },
        ...(importedDoc ? [importedDoc] : []),
      ])
      if (route.endsWith('/collab-token')) return json({ token: 'fixture-collab', canWrite: !viewer })
      if (route.endsWith('/permissions')) return json({ canWrite: !viewer, canManage: !viewer })
      if (route.endsWith('/favorite')) return json({ favorite: false })
      if (route.endsWith('/template')) return json({ enabled: false })
      if (route.endsWith('/sharing')) return json({ collaborators: [], links: [] })
      if (route.endsWith('/visit')) return request.respond({ status: 204 })
      if (route === '/api/images/raw') return json({ url: '/api/docs/688/images/' + 'b'.repeat(32) })
      if (route.includes('/images/')) return request.respond({ status: 200, contentType: 'image/png', body: Buffer.from(png, 'base64') })
      if (route.endsWith('/attachments')) return json({ canUpload: !viewer, files: [] })
      return json([])
    }
    page.on('request', fixtureRequest)
    const button = async (label, selector = '.document-menu-popup button') => {
      const handle = await page.evaluateHandle((selector, label) => [...document.querySelectorAll(selector)].find(element => element.textContent.trim().includes(label)), selector, label)
      assert.ok(handle.asElement(), 'Missing action: ' + label)
      return handle.asElement()
    }
    const menu = () => page.click('.doc-menu-trigger')
    const action = async label => { await menu(); await (await button(label)).click() }
    await page.goto(origin + '/scofendoc/?space=1&doc=687', { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('.tiptap')
    await page.evaluate(content => document.querySelector('.tiptap').editor.commands.setContent(content, true), content)
    await page.waitForFunction(() => document.querySelector('.connection-state')?.textContent.includes('协同已连接'))
    await page.waitForFunction(() => document.querySelector('.tiptap').getAttribute('contenteditable') === 'true')
    assert.equal(await page.$eval('.workspace-topbar', element => Math.round(element.getBoundingClientRect().top)), 0)
    assert.equal(await page.$eval('.collab', element => getComputedStyle(element).borderTopWidth), '0px')
    assert.equal(await page.$eval('.main', element => getComputedStyle(element).backgroundColor), 'rgb(255, 255, 255)')
    assert.ok(await page.$$eval('.nav-menu svg', icons => icons.length >= 5))
    await page.evaluate(() => {
      const title = document.querySelector('.title-input')
      window.fixtureTitle = title.value
      title.value = '数字样机设计文档与系统架构及产品结构历史版本访问技术方案'.repeat(3)
      title.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await page.waitForFunction(() => document.querySelector('.title-input').clientHeight > 80)
    await page.evaluate(() => {
      const title = document.querySelector('.title-input')
      title.value = window.fixtureTitle
      title.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await page.screenshot({ path: path.join(output, 'desktop.png') })

    assert.notEqual(await page.$eval('.bar', element => getComputedStyle(element).display), 'none', 'Formatting bar is visible by default without a saved preference')
    assert.equal(await page.$eval('.title-input', element => getComputedStyle(element).fontSize), '36px')
    assert.equal(await page.$eval('.tiptap', element => getComputedStyle(element).fontSize), '16px')
    const fixtureText = '在统一工作区维护产品结构、设计资料与交付内容。'
    const openBlock = async (value = fixtureText) => {
      await page.bringToFront()
      const point = await page.evaluate(async value => {
        const editor = document.querySelector('.tiptap').editor
        let position
        editor.state.doc.forEach((node, pos) => { if (position === undefined && node.textContent === value) position = pos })
        if (position === undefined) throw new Error('Missing fixture block')
        editor.chain().focus().setTextSelection(position + 1).scrollIntoView().run()
        // Contextual table buttons change toolbar height; measure after Vue and focus layout settle.
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        const rect = editor.view.nodeDOM(position).getBoundingClientRect()
        return { x: rect.left - 15, y: rect.top + 12 }
      }, value)
      await page.mouse.move(point.x + 60, point.y)
      await page.waitForSelector('.block-grip', { visible: true })
      await page.waitForFunction(point => {
        const box = document.querySelector('.block-grip')?.getBoundingClientRect()
        return box && Math.abs(box.top + box.height / 2 - point.y) < 20
      }, {}, point)
      await page.mouse.move(point.x, point.y)
      await page.click('.block-grip')
      await page.waitForSelector('.block-action-menu', { visible: true })
      assert.equal(await page.evaluate(() => document.querySelector('.tiptap').editor.state.selection.node?.type.name), 'paragraph')
      assert.equal(await page.$eval('.block-action-menu', element => {
        const r = element.getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight
      }), true, 'Block menu stays in the viewport')
    }
    const blockAction = async value => (await button(value, '.block-action-menu button')).click()
    const countBlocks = () => page.evaluate(() => document.querySelector('.tiptap').editor.state.doc.childCount)
    const originalCount = await countBlocks()
    await openBlock(); await blockAction('创建区块副本')
    assert.equal(await countBlocks(), originalCount + 1)
    await page.evaluate(() => document.querySelector('.tiptap').editor.commands.undo())
    assert.equal(await countBlocks(), originalCount)
    await openBlock(); await blockAction('删除')
    assert.equal(await countBlocks(), originalCount - 1)
    await page.evaluate(() => document.querySelector('.tiptap').editor.commands.undo())
    assert.equal(await countBlocks(), originalCount)
    // Refusing clipboard access must never delete a cut block.
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })
      window.originalExecCommand = document.execCommand
      document.execCommand = () => false
    })
    await openBlock(); await blockAction('剪切')
    assert.equal(await countBlocks(), originalCount)
    assert.ok(await page.$('.block-action-menu'))
    await page.keyboard.press('Escape')
    await page.evaluate(() => {
      document.execCommand = command => {
        if (command !== 'copy') return false
        const data = new DataTransfer()
        document.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data }))
        window.fixtureClipboard = { html: data.getData('text/html'), text: data.getData('text/plain') }
        return true
      }
    })
    await openBlock(); await blockAction('复制区块链接')
    const blockLink = await page.evaluate(() => window.fixtureClipboard.text)
    assert.match(blockLink, /[?&]block=[a-f0-9]{32}/)
    assert.equal(await page.$$eval('[data-block-id]', elements => elements.length), 1)
    await openBlock(); await blockAction('颜色'); await page.waitForSelector('.block-color-panel', { visible: true }); await page.click('.block-action-menu [aria-label="背景：浅红"]')
    assert.equal(await page.$eval('.tiptap mark[data-highlight]', element => element.dataset.highlight), '#fbbfbc')
    await openBlock(); await blockAction('缩进和对齐'); await blockAction('增加缩进')
    assert.equal(await page.$eval('.tiptap p[data-indent]', element => element.dataset.indent), '1')
    await openBlock(); await blockAction('缩进和对齐'); await blockAction('减少缩进')
    assert.equal(await page.$('.tiptap p[data-indent]'), null)
    await openBlock(); await blockAction('下移')
    assert.equal(await page.evaluate(value => document.querySelector('.tiptap').editor.state.doc.child(2).textContent === value, fixtureText), true)
    await page.evaluate(() => document.querySelector('.tiptap').editor.commands.undo())
    await openBlock()
    await page.screenshot({ path: path.join(output, 'block-menu.png') })
    await page.click('.doc-menu-trigger')
    assert.equal(await page.$('.block-action-menu'), null, 'Document and block menus never overlap')
    await (await button('隐藏格式工具栏')).click()
    assert.equal(await page.$eval('.bar', element => getComputedStyle(element).display), 'none')
    assert.equal(await page.evaluate(() => localStorage.getItem('scofendoc.formatToolbar.1')), 'false')
    await action('显示格式工具栏')
    assert.equal(await page.evaluate(() => localStorage.getItem('scofendoc.formatToolbar.1')), 'true')

    // The real collaboration server must carry marks and mapped block actions to a second editor.
    const secondary = await browser.newPage()
    await secondary.evaluateOnNewDocument(() => {
      const Native = WebSocket
      window.WebSocket = class extends Native { constructor(url, protocols) { super(String(url).includes('/scofendoc/collab') ? 'ws://127.0.0.1:19184' : url, protocols) } }
    })
    await secondary.setRequestInterception(true); secondary.on('request', fixtureRequest)
    await secondary.goto(origin + '/scofendoc/?space=1&doc=687', { waitUntil: 'domcontentloaded' })
    await secondary.waitForSelector('.tiptap mark[data-highlight]')
    assert.equal(await secondary.$eval('.tiptap mark[data-highlight]', element => element.dataset.highlight), '#fbbfbc')
    await openBlock()
    await secondary.evaluate(() => document.querySelector('.tiptap').editor.commands.insertContentAt(0, { type: 'paragraph', content: [{ type: 'text', text: '远端插入的区块' }] }))
    await page.waitForFunction(() => document.querySelector('.tiptap').editor.state.doc.firstChild.textContent === '远端插入的区块')
    if (!await page.$('.block-action-menu')) await openBlock()
    await blockAction('删除')
    assert.equal(await page.evaluate(value => {
      const doc = document.querySelector('.tiptap').editor.state.doc
      return doc.firstChild.textContent === '远端插入的区块' && !doc.textContent.includes(value)
    }, fixtureText), true, 'A remote insertion must not retarget delete to the wrong block')
    await page.evaluate(() => document.querySelector('.tiptap').editor.commands.undo())
    await page.waitForFunction(value => document.querySelector('.tiptap').editor.state.doc.textContent.includes(value), {}, fixtureText)
    await secondary.close()
    await action('历史记录')
    await page.waitForSelector('.governance-row')
    await (await button('预览', '.governance-row button')).click()
    await page.waitForSelector('.rich-history-preview mark[data-highlight]')
    assert.equal(await page.$eval('.rich-history-preview .tiptap', element => element.getAttribute('contenteditable')), 'false')
    await page.click('.modal-x')

    // Hovering an atom targets that exact image, without moving the text caret.
    await page.hover('.tiptap img')
    await page.waitForSelector('.block-grip', { visible: true })
    await page.click('.block-grip')
    assert.equal(await page.evaluate(() => document.querySelector('.tiptap').editor.state.selection.node?.type.name), 'image')
    assert.equal(await page.$eval('.block-format-grid button', element => element.disabled), true)
    await page.keyboard.press('Escape')
    await page.evaluate(value => {
      const editor = document.querySelector('.tiptap').editor
      let from
      editor.state.doc.forEach((node, pos) => { if (node.textContent === value) from = pos + 1 })
      editor.chain().focus().setTextSelection({ from, to: from + 3 }).scrollIntoView().run()
    }, fixtureText)
    await page.waitForSelector('.sel-bar', { visible: true })
    await page.click('.sel-bar .color-caret')
    await page.waitForSelector('.sel-panel.sel-colors')
    assert.equal(await page.$eval('.sel-panel.sel-colors', element => {
      const r = element.getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight
    }), true, 'Selection color panel fits the viewport')
    await page.screenshot({ path: path.join(output, 'selection-colors.png') })
    await page.click('.sel-panel [aria-label="背景：浅蓝"]')
    assert.ok(await page.$('.tiptap mark[data-highlight="#dbe6ff"]'))

    // Toolbar menus: readable hit areas, outside dismissal, mutual exclusion and selection safety.
    const paragraphMenu = () => page.click('.bar .para-dd .num-main')
    const numberMenu = () => page.click('.bar .num-dd:not(.para-dd) .num-caret')
    const outside = async () => {
      const point = await page.$eval('.main', element => { const box = element.getBoundingClientRect(); return { x: box.right - 12, y: box.top + 20 } })
      await page.mouse.click(point.x, point.y)
    }
    assert.equal(await page.$eval('.bar > button', element => parseFloat(getComputedStyle(element).fontSize) >= 16 && element.offsetHeight >= 32), true)
    const headingCount = await page.$$eval('.tiptap > h1, .tiptap > h2, .tiptap > h3, .tiptap > h4, .tiptap > h5, .tiptap > h6', headings => headings.length)
    await numberMenu()
    await page.screenshot({ path: path.join(output, 'numbering-menu.png') })
    await (await button('全文设为有序编号', '.num-dd-menu button')).click()
    assert.equal(await page.$$eval('.tiptap > [data-number-kind="ordered"]', headings => headings.length), headingCount, 'Full-document numbering reaches every heading')
    if (!process.argv[4]) assert.deepEqual(await page.$$eval('.tiptap > [data-number]', headings => headings.slice(0, 2).map(heading => heading.dataset.number)), ['1.', '1.1.'])
    await numberMenu(); await (await button('全文设为无序符号', '.num-dd-menu button')).click()
    assert.equal(await page.$$eval('.tiptap > [data-number-kind="unordered"]', headings => headings.length), headingCount)
    await numberMenu(); await (await button('全文关闭前缀', '.num-dd-menu button')).click()
    assert.equal(await page.$$eval('.tiptap > [data-number]', headings => headings.length), 0)
    await paragraphMenu()
    assert.equal(await page.$eval('.para-dd-menu button', element => parseFloat(getComputedStyle(element).fontSize) >= 14 && element.offsetHeight >= 34), true, 'Menu rows must not shrink in the scroll container')
    await page.click('.para-dd-menu .num-dd-group')
    assert.ok(await page.$('.para-dd-menu'), 'Inside click keeps menu open')
    await page.$eval('.para-dd-menu', element => { element.scrollTop = 200 })
    assert.ok(await page.$('.para-dd-menu'), 'Menu remains open while scrolling its items')
    await page.screenshot({ path: path.join(output, 'paragraph-menu.png') })
    await outside()
    assert.equal(await page.$('.para-dd-menu'), null, 'Blank page click dismisses paragraph menu')
    await paragraphMenu(); await numberMenu()
    assert.equal(await page.$('.para-dd-menu'), null)
    assert.ok(await page.$('.bar .num-dd-menu'))
    await paragraphMenu()
    assert.equal(await page.$$eval('.bar .num-dd-menu', elements => elements.length), 1, 'Only one toolbar dropdown opens at a time')
    await page.keyboard.press('Escape')
    assert.equal(await page.$('.bar .num-dd-menu'), null)
    await numberMenu(); await page.keyboard.press('Escape')
    assert.equal(await page.$('.bar .num-dd-menu'), null)
    await numberMenu(); await numberMenu()
    assert.equal(await page.$('.bar .num-dd-menu'), null, 'Trigger toggles its menu closed')
    await numberMenu(); await outside()
    assert.equal(await page.$('.bar .num-dd-menu'), null, 'Outside click dismisses numbering menu too')
    await paragraphMenu(); await page.focus('.bar > button')
    assert.equal(await page.$('.bar .num-dd-menu'), null, 'Moving keyboard focus outside dismisses menu')
    const selected = await page.evaluate(() => {
      const editor = document.querySelector('.tiptap').editor
      let range
      editor.state.doc.descendants((node, pos) => {
        if (!range && node.type.name === 'paragraph' && node.textContent.length > 3) range = { from: pos + 1, to: pos + 4 }
      })
      editor.chain().focus().setTextSelection(range).run()
      return range
    })
    await paragraphMenu()
    assert.deepEqual(await page.evaluate(() => { const { from, to } = document.querySelector('.tiptap').editor.state.selection; return { from, to } }), selected)
    await (await button('大 · 18px', '.para-dd-menu button')).click()
    assert.equal(await page.$('.para-dd-menu'), null, 'Choosing an item dismisses its menu')
    const applied = await page.evaluate(() => {
      const editor = document.querySelector('.tiptap').editor, { from, to, $from } = editor.state.selection
      const fontSize = $from.parent.attrs.fontSize
      editor.commands.unsetParagraphStyle()
      return { from, to, fontSize }
    })
    assert.deepEqual({ from: applied.from, to: applied.to }, selected, 'Formatting preserves the selected text')
    assert.equal(String(applied.fontSize), '18', 'Menu action applies to the original selection')
    await outside()

    // Keyboard submenus, width preference and native download entry.
    await page.focus('.doc-menu-trigger'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter')
    await page.waitForSelector('.document-workspace.page-wide')
    assert.equal(await page.evaluate(() => localStorage.getItem('scofendoc.pageWidth.1')), 'wide')
    await menu(); await (await button('页宽设置')).hover()
    await (await button('全宽', '.document-submenu button')).click()
    await page.waitForSelector('.document-workspace.page-full')
    await menu(); await (await button('页宽设置')).hover()
    await (await button('默认', '.document-submenu button')).click()
    await menu(); await (await button('下载为')).hover()
    await page.waitForSelector('.document-submenu')
    await page.screenshot({ path: path.join(output, 'download-menu.png') })
    const cdp = await page.createCDPSession()
    await cdp.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: output })
    const browserCdp = await browser.target().createCDPSession()
    await browserCdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: output, eventsEnabled: true })
    browserCdp.on('Browser.downloadProgress', event => { if (event.state === 'canceled') console.log('Download canceled', event) })
    await (await button('Word 文档', '.document-submenu button')).click()
    await page.waitForFunction(() => document.querySelector('.word-export-status')?.textContent.includes('Word 已生成'), { timeout: 30000 })
    for (let i = 0; i < 50 && !fs.readdirSync(output).some(file => file.endsWith('.docx')); i++) await new Promise(resolve => setTimeout(resolve, 100))
    assert.ok(fs.readdirSync(output).some(file => file.endsWith('.docx')), 'Word download')
    assert.equal(await page.$('.document-menu-popup'), null, 'Action closes menu')
    await menu(); await (await button('下载为')).hover(); await (await button('Markdown', '.document-submenu button')).click()
    for (let i = 0; i < 50 && !fs.readdirSync(output).some(file => file.endsWith('.md')); i++) await new Promise(resolve => setTimeout(resolve, 100))
    const markdownFile = path.join(output, fs.readdirSync(output).find(file => file.endsWith('.md')))
    assert.match(fs.readFileSync(markdownFile, 'utf8'), /<mark data-highlight="#fbbfbc">/)
    // Import through the actual app flow, then return to the original document.
    await page.click('.library-menu > summary')
    await (await button('导入 Markdown', '.library-menu-popup button')).click()
    await page.waitForSelector('.workflow-form input[type=file]')
    await (await page.$('.workflow-form input[type=file]')).uploadFile(markdownFile)
    await page.click('.workflow-form button[type=submit]')
    await page.waitForFunction(() => new URL(location.href).searchParams.get('doc') === '688')
    await page.waitForFunction(() => document.querySelector('.tiptap')?.editor?.extensionManager.extensions.find(e => e.name === 'collaborationCursor')?.options.provider.isSynced)
    await page.waitForSelector('.tiptap mark[data-highlight]')
    assert.ok(await page.$('.tiptap mark[data-highlight="#fbbfbc"]'))
    assert.ok(await page.$('.tiptap mark[data-highlight="#dbe6ff"]'))
    await page.goto(blockLink, { waitUntil: 'domcontentloaded' })
    const linkedId = new URL(blockLink).searchParams.get('block')
    await page.waitForSelector(`.tiptap [data-block-id="${linkedId}"]`)
    assert.equal(await page.$eval(`.tiptap [data-block-id="${linkedId}"]`, element => { const r = element.getBoundingClientRect(); return r.bottom > 68 && r.top < innerHeight }), true, 'Block link resolves to a visible paragraph after reload')
    assert.notEqual(await page.$eval('.bar', element => getComputedStyle(element).display), 'none', 'Toolbar preference survives reload')
    await page.evaluate(() => { document.querySelector('.main').scrollTop = 0 })

    await page.select('.document-mode select', 'true')
    await page.waitForFunction(() => document.querySelector('.tiptap').getAttribute('contenteditable') === 'false')
    assert.equal(await page.$eval('.collab .bar', element => getComputedStyle(element).display), 'none')
    assert.equal(await page.$('.block-grip'), null)
    assert.ok(await page.$('.tiptap mark[data-highlight]'), 'Highlight survives persistence and viewer rendering')
    assert.equal(await page.$eval('.title-input', element => element.disabled), true)
    await page.screenshot({ path: path.join(output, 'reading.png') })
    await page.select('.document-mode select', 'false')
    await page.waitForFunction(() => document.querySelector('.tiptap').getAttribute('contenteditable') === 'true')
    await action('专注模式')
    assert.equal(await page.$eval('.nav-rail', element => getComputedStyle(element).display), 'none')
    await page.keyboard.press('Escape')
    assert.notEqual(await page.$eval('.nav-rail', element => getComputedStyle(element).display), 'none')
    await page.click('.share-primary'); await page.waitForSelector('.modal-mask'); await page.click('.modal-x')
    await action('文档信息'); await page.waitForSelector('.document-info'); await page.click('.modal-x')
    await action('查找和替换'); await page.waitForSelector('.find-panel')
    assert.ok(await page.$eval('.find-panel', element => element.getBoundingClientRect().top >= 68))
    await menu(); assert.equal(await page.$('.find-panel'), null); await page.keyboard.press('Escape')
    await action('文档评论'); await page.waitForSelector('.comment-sidebar')
    assert.equal(await page.evaluate(() => document.querySelector('.comment-sidebar').getBoundingClientRect().top >= document.querySelector('.workspace-topbar').getBoundingClientRect().bottom), true)
    await menu()
    assert.equal(await page.$eval('.document-menu-popup', element => {
      const box = element.getBoundingClientRect()
      return element.contains(document.elementFromPoint(box.right - 20, box.top + 90))
    }), true, 'Open comments must not cover document menu')
    await page.keyboard.press('Escape'); await page.click('[aria-label="关闭评论"]')
    await page.evaluate(() => { document.querySelector('.main').scrollTop = 1400 })
    await page.waitForFunction(() => Math.abs(document.querySelector('.bar').getBoundingClientRect().top - document.querySelector('.main').getBoundingClientRect().top) < 2)
    await page.evaluate(() => { document.querySelector('.main').scrollTop = 0 })

    // A narrower desktop can still open its outline without changing layout width.
    await page.setViewport({ width: 1024, height: 800 })
    await action('展开文档大纲')
    await page.waitForSelector('.outline-col.outline-peek')
    await page.screenshot({ path: path.join(output, 'narrow.png') })
    await page.click('.outline-mask')
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
    await page.waitForFunction(() => document.querySelector('.tiptap')?.editor.state.doc.childCount > 3 && document.querySelector('.connection-state')?.textContent.includes('协同已连接'))
    await page.screenshot({ path: path.join(output, 'mobile.png') })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'No mobile horizontal overflow')
    await page.tap('.bar .para-dd .num-main')
    await page.waitForSelector('.para-dd-menu')
    await page.tap('.title-input')
    assert.equal(await page.$('.para-dd-menu'), null, 'Touch outside dismisses paragraph menu')
    await menu(); await (await button('下载为')).click(); await page.screenshot({ path: path.join(output, 'mobile-menu.png') })
    await page.keyboard.press('Escape')
    await action('文档评论'); await page.waitForSelector('.comment-sidebar')
    assert.equal(await page.evaluate(() => document.querySelector('.comment-sidebar').getBoundingClientRect().top >= document.querySelector('.workspace-topbar').getBoundingClientRect().bottom), true)
    await page.click('[aria-label="关闭评论"]')
    await page.click('.m-menu'); await page.waitForSelector('.nav-rail.drawer-open')
    await page.waitForFunction(() => Math.abs(document.querySelector('.nav-rail').getBoundingClientRect().left) < 1)
    await page.screenshot({ path: path.join(output, 'mobile-navigation.png') })
    await page.mouse.click(380, 500)

    // Explicitly hiding the toolbar is still remembered across reloads.
    await page.waitForFunction(() => document.querySelector('.nav-rail').getBoundingClientRect().right <= 0)
    await action('隐藏格式工具栏')
    await page.waitForFunction(() => localStorage.getItem('scofendoc.formatToolbar.1') === 'false' && getComputedStyle(document.querySelector('.bar')).display === 'none')
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => document.querySelector('.tiptap')?.getAttribute('contenteditable') === 'true')
    assert.equal(await page.$eval('.bar', element => getComputedStyle(element).display), 'none')
    await action('显示格式工具栏')
    assert.notEqual(await page.$eval('.bar', element => getComputedStyle(element).display), 'none')

    // A viewer receives the new shell without gaining edit controls.
    viewer = true
    await page.setViewport({ width: 1440, height: 900, isMobile: false, hasTouch: false })
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.waitForSelector('.tiptap')
    await page.waitForFunction(() => document.querySelector('.tiptap').getAttribute('contenteditable') === 'false')
    assert.equal(await page.$eval('.document-mode select', element => element.disabled), true)
    assert.equal(await page.$eval('.collab .bar', element => getComputedStyle(element).display), 'none')
    await menu()
    assert.equal(await page.$$eval('.document-menu-popup button', buttons => buttons.some(button => button.textContent.includes('新建子文档'))), false)
    await page.screenshot({ path: path.join(output, 'viewer.png') })
    await page.click('.nav-item[title="分享给我的文档"]')
    await page.waitForSelector('.modal-mask'); await page.click('.modal-x')
    await page.evaluate(() => [...document.querySelectorAll('.nav-item')].find(button => button.textContent.includes('主页')).click())
    await page.waitForSelector('.home')
    assert.equal(await page.$('.workspace-topbar'), null)
    assert.deepEqual(errors, [])
    console.log('PASS readable toolbar menus, mouse/touch/keyboard dismissal, selection-safe formatting, desktop/mobile layout, Word export and viewer permissions')
    console.log(output)
  } catch (error) {
    if (page) {
      await page.screenshot({ path: path.join(output, 'failure.png') })
      console.log(await page.evaluate(() => ({ url: location.href, text: document.body.innerText.slice(-1500), blocks: document.querySelector('.tiptap')?.editor.state.doc.childCount })))
    }
    console.log({ errors })
    throw error
  } finally { await browser.close() }
}
main().catch(error => { console.error(error); console.log(output); process.exitCode = 1 })
  .finally(async () => { await collaboration.destroy(); staticServer.close() })
