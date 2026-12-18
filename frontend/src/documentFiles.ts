import type { Editor } from '@tiptap/core'
import DOMPurify from 'dompurify'
import { marked } from 'marked'
import { api } from './api'
import { imageRequest } from './documentMedia'
import { whiteboardId, whiteboardPreview } from './whiteboard'
import { localFileUrl } from './localFileLink'

const maxMarkdown = 8 * 1024 * 1024
const documentSanitizer = DOMPurify(window)
documentSanitizer.addHook('uponSanitizeAttribute', (node, data) => {
  if (node.nodeName === 'A' && data.attrName === 'href' && localFileUrl(data.attrValue)) {
    data.forceKeepAttr = true
  }
})

function htmlDocument(html: string) {
  return new DOMParser().parseFromString(html, 'text/html')
}

function clean(html: string) {
  return documentSanitizer.sanitize(html, {
    USE_PROFILES: { html: true }, ADD_TAGS: ['input'],
    FORBID_TAGS: ['style', 'iframe', 'form', 'button'],
  })
}

export async function importMarkdown(file: File, editor: Editor, docId: number, append = true) {
  if (file.size > maxMarkdown) throw new Error('Markdown 文件不能超过 8 MB')
  const source = await file.text()
  if (!source.trim()) throw new Error('Markdown 文件没有内容')
  const html = htmlDocument(clean(await marked.parse(source, { gfm: true })))
  for (const code of html.querySelectorAll('pre > code.language-drawio')) {
    const xml = code.textContent || ''
    const root = new DOMParser().parseFromString(xml, 'application/xml')
    if (xml.length > 1024 * 1024 || root.querySelector('parsererror') || !['mxfile', 'mxGraphModel'].includes(root.documentElement.tagName)) continue
    const block = html.createElement('div')
    block.setAttribute('data-whiteboard', '')
    block.setAttribute('data-id', whiteboardId())
    block.setAttribute('data-title', '导入的画板')
    block.setAttribute('data-xml', xml)
    const next = code.parentElement?.nextElementSibling
    const image = next?.querySelector('img')
    if (image && next?.childNodes.length === 1 && whiteboardPreview(image.getAttribute('src'))) {
      block.setAttribute('data-preview', image.getAttribute('src')!)
      next.remove()
    }
    code.parentElement?.replaceWith(block)
  }
  for (const list of html.querySelectorAll('ul')) {
    const items = Array.from(list.children)
    const checkboxes = items.map(item => item.querySelector<HTMLInputElement>(
      ':scope > input[type=checkbox], :scope > p:first-child > input[type=checkbox]'))
    if (!checkboxes.some(Boolean)) continue
    list.dataset.type = 'taskList'
    items.forEach((item, index) => {
      const checkbox = checkboxes[index]
      item.setAttribute('data-type', 'taskItem')
      item.setAttribute('data-checked', String(checkbox?.checked ?? false))
      checkbox?.remove()
      const content = html.createElement('div')
      content.append(...item.childNodes)
      item.append(content)
    })
  }
  for (const image of html.querySelectorAll('img')) {
    const src = image.getAttribute('src') || ''
    if (!/^data:image\/(?:png|jpeg|gif|webp|bmp);base64,/i.test(src)) continue
    const blob = await (await fetch(src)).blob()
    const { url } = await api.uploadImage(new File([blob], 'markdown-image', { type: blob.type }), docId)
    image.setAttribute('src', url)
  }
  if (editor.isDestroyed || !editor.isEditable) throw new Error('当前文档已关闭或不可编辑')
  const htmlText = html.body.innerHTML
  if (!append) {
    if (!editor.isEmpty) throw new Error('请重试导入到空白文档，或使用追加导入')
    if (!editor.commands.setContent(htmlText)) throw new Error('无法导入 Markdown')
  } else if (!editor.commands.insertContentAt(editor.state.doc.content.size, htmlText)) {
    throw new Error('无法导入 Markdown')
  }
}

async function localizeImages(html: Document, docId: number) {
  for (const image of html.querySelectorAll('img')) {
    const src = image.getAttribute('src') || ''
    const path = imageRequest(src, { docId })
    if (path === null) continue
    if (!path) { image.remove(); continue }
    const blob = await api.readDocumentImage(path)
    const url = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(new Error('无法嵌入图片'))
      reader.readAsDataURL(blob)
    })
    image.setAttribute('src', url)
  }
}

function escape(text: string) {
  return text.replace(/[\\`*_[\]<>~#]/g, '\\$&')
}

function linkUrl(value: string) {
  return value.replace(/[ ()<>]/g, char => '%' + char.charCodeAt(0).toString(16))
}

function fenced(code: string, language = '') {
  const ticks = String.fromCharCode(96)
  const count = Math.max(2, ...Array.from(code.matchAll(/`+/g), match => match[0].length)) + 1
  const fence = ticks.repeat(count)
  return '\n\n' + fence + language.replace(/[^a-z0-9_+-]/gi, '') + '\n' + code + '\n' + fence + '\n\n'
}

function renderMarkdown(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return escape(node.textContent || '')
  if (!(node instanceof HTMLElement)) return ''
  const children = () => Array.from(node.childNodes, renderMarkdown).join('')
  const block = (value: string) => '\n\n' + value + '\n\n'
  if (/^H[1-6]$/.test(node.tagName)) return block('#'.repeat(Number(node.tagName.slice(1))) + ' ' + children())
  switch (node.tagName) {
    case 'MARK': return node.hasAttribute('data-highlight') ? `<mark data-highlight="${node.dataset.highlight}">${children()}</mark>` : children()
    case 'P': return block(children())
    case 'DIV':
      if (node.hasAttribute('data-whiteboard')) return fenced(node.dataset.xml || '', 'drawio') + children()
      if (node.classList.contains('mermaid-block')) return fenced(node.dataset.code || '', 'mermaid')
      if (node.classList.contains('plantuml-block')) return fenced(node.dataset.code || '', 'plantuml')
      if (node.hasAttribute('data-attachment')) {
        return block('[' + escape(node.dataset.name || '附件') + '](' +
          linkUrl(new URL(location.pathname + '?shared=' + node.closest('[data-export-doc]')?.getAttribute('data-export-doc'), location.origin).href) + ')')
      }
      return children()
    case 'IMG': return block('![' + escape(node.getAttribute('alt') || '') + '](' + linkUrl(node.getAttribute('src') || '') + ')')
    case 'A': return '[' + children() + '](' + linkUrl(node.getAttribute('href') || '') + ')'
    case 'STRONG': case 'B': return '**' + children() + '**'
    case 'EM': case 'I': return '*' + children() + '*'
    case 'S': case 'DEL': return '~~' + children() + '~~'
    case 'BR': return '  \n'
    case 'HR': return block('---')
    case 'CODE': {
      const body = node.textContent || ''
      const tick = String.fromCharCode(96)
      const fence = tick.repeat(Math.max(1, ...Array.from(body.matchAll(/`+/g), match => match[0].length + 1)))
      const value = body.startsWith(tick) || body.endsWith(tick) ? ' ' + body + ' ' : body
      return fence + value + fence
    }
    case 'PRE': {
      const code = node.querySelector('code')
      return fenced(code?.textContent || node.textContent || '',
        code?.className.match(/language-([\w+-]+)/)?.[1] || '')
    }
    case 'BLOCKQUOTE':
      return block(children().trim().split('\n').map(line => '> ' + line).join('\n'))
    case 'UL': case 'OL':
      return block(Array.from(node.children).filter(item => item.tagName === 'LI').map((item, index) => {
        const n = Number(node.getAttribute('start') || '1') + index
        const prefix = node.tagName === 'OL' ? n + '. ' : '- '
        const task = item.getAttribute('data-type') === 'taskItem'
        const checkbox = task ? (item.getAttribute('data-checked') === 'true' ? '[x] ' : '[ ] ') : ''
        const content = renderMarkdown(item).trim().split('\n')
        return prefix + checkbox + (content[0] || '') + content.slice(1).map(line => '\n' + ' '.repeat(prefix.length) + line).join('')
      }).join('\n'))
    case 'TABLE': {
      const table = node as HTMLTableElement
      const rows = Array.from(table.rows)
      if (!rows.length) return ''
      const width = rows[0].cells.length
      if (rows.some(row => row.cells.length !== width || Array.from(row.cells).some(cell => cell.colSpan > 1 || cell.rowSpan > 1))) {
        return block(table.outerHTML)
      }
      const lines = rows.map(row => '| ' + Array.from(row.cells, cell =>
        Array.from(cell.childNodes, renderMarkdown).join('').trim().replace(/\s*\n+\s*/g, '<br>').replace(/\|/g, '\\|')).join(' | ') + ' |')
      lines.splice(1, 0, '| ' + Array(width).fill('---').join(' | ') + ' |')
      return block(lines.join('\n'))
    }
    case 'INPUT': case 'LABEL': return ''
    default: return children()
  }
}

export async function exportMarkdown(editor: Editor, docId: number, title: string) {
  const html = htmlDocument(editor.getHTML())
  html.body.setAttribute('data-export-doc', String(docId))
  await localizeImages(html, docId)
  const markdown = Array.from(html.body.childNodes, renderMarkdown).join('').trim()
  downloadDocument(new Blob([markdown + '\n'], { type: 'text/markdown;charset=utf-8' }), title, 'md')
}

export function downloadDocument(blob: Blob, title: string, extension: 'md' | 'docx') {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = (title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 140).trim() || '文档') + '.' + extension
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

export async function printDocument(editor: Editor, docId: number, title: string) {
  const html = htmlDocument(clean(editor.getHTML()))
  await localizeImages(html, docId)
  for (const diagram of html.querySelectorAll<HTMLElement>('.mermaid-block,.plantuml-block')) {
    const code = html.createElement('pre')
    code.textContent = diagram.dataset.code || ''
    diagram.replaceWith(code)
  }
  for (const attachment of html.querySelectorAll<HTMLElement>('[data-attachment]')) {
    attachment.textContent = '附件：' + (attachment.dataset.name || '')
  }
  const heading = html.createElement('h1')
  heading.textContent = title
  html.body.prepend(heading)
  const css = html.createElement('style')
  css.textContent = 'body{font:16px/1.75 system-ui,sans-serif;color:#171a22}img{max-width:100%}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccd1db;padding:.35em}pre{white-space:pre-wrap;background:#f1f3f6;padding:10px}blockquote{border-left:3px solid #ccd1db;padding-left:14px} mark[data-highlight]{print-color-adjust:exact;-webkit-print-color-adjust:exact} h1{font-size:26px}h2{font-size:22px}h3{font-size:20px} @page{margin:16mm}'
  html.head.append(css)
  const frame = document.createElement('iframe')
  frame.style.cssText = 'position:fixed;left:-10000px;width:1024px;height:768px;border:0'
  frame.sandbox.add('allow-modals', 'allow-same-origin')
  frame.addEventListener('load', () => {
    const win = frame.contentWindow
    win?.addEventListener('afterprint', () => frame.remove(), { once: true })
    win?.focus()
    win?.print()
    setTimeout(() => frame.remove(), 120_000)
  }, { once: true })
  frame.srcdoc = '<!doctype html>' + html.documentElement.outerHTML
  document.body.append(frame)
}
