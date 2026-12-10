import type { Editor } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { TableMap } from '@tiptap/pm/tables'
import {
  AlignmentType, BorderStyle, Document, ExternalHyperlink, HeadingLevel, ImageRun, LevelFormat,
  Packer, Paragraph, ShadingType, Table, TableCell, TableLayoutType, TableRow, TextRun, WidthType,
  type IParagraphOptions, type IRunOptions, type NumberingDefinition, type ParagraphChild,
} from 'docx'
import { wordDiagram, wordDiagramSvg, wordImage, type WordImage } from './wordImages'

type Block = Paragraph | Table
type Context = { width: number; indent?: number; align?: string; bold?: boolean }
type Mutable<T> = { -readonly [Key in keyof T]: T[Key] }
const pageWidth = 9638
const border = { style: BorderStyle.SINGLE, size: 4, color: 'D9DEE7' }

function color(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value) return
  const context = document.createElement('canvas').getContext('2d')
  if (!context || !CSS.supports('color', value)) return
  context.fillStyle = value
  return /^#[a-f0-9]{6}$/i.test(context.fillStyle) ? context.fillStyle.slice(1) : undefined
}

function alignment(value: unknown) {
  switch (value) {
    case 'center': return AlignmentType.CENTER
    case 'right': return AlignmentType.RIGHT
    case 'justify': return AlignmentType.JUSTIFIED
    default: return AlignmentType.LEFT
  }
}

function link(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value) return
  try {
    const url = new URL(value, location.href)
    if (['http:', 'https:', 'mailto:', 'tel:'].includes(url.protocol)) return url.href
  } catch { /* Preserve a link's text when its address cannot be exported. */ }
}

/** Export an immutable snapshot, including content under collapsed headings. */
export async function exportWord(editor: Editor, docId: number, title: string, progress: (message: string) => void = () => {}) {
  if (editor.isDestroyed) throw new Error('文档已关闭，请重新打开后导出')
  const snapshot = editor.state.doc
  const diagrams = new Map<ProseMirrorNode, string>()
  const prefixes = new Map<ProseMirrorNode, string>()
  const loadedImages = new Map<string, HTMLImageElement>()
  const sources = new Set<string>()
  const warnings = new Set<string>()
  snapshot.descendants((node, pos) => {
    if (node.type.name === 'image') sources.add(String(node.attrs.src || ''))
    if (node.type.name === 'whiteboard' && node.attrs.preview) sources.add(String(node.attrs.preview))
    if (!['heading', 'image', 'mermaid', 'plantuml', 'codeBlock'].includes(node.type.name)) return
    const element = editor.view.nodeDOM(pos)
    if (!(element instanceof HTMLElement)) return
    if (node.type.name === 'image') {
      const image = element.querySelector('img')
      if (image?.complete && image.naturalWidth) loadedImages.set(String(node.attrs.src || ''), image)
    }
    if (node.type.name === 'heading') prefixes.set(node, element.getAttribute('data-number') || '')
    if (['mermaid', 'plantuml', 'codeBlock'].includes(node.type.name)) {
      const svg = element.querySelector<SVGSVGElement>('svg')
      if (svg) {
        try { diagrams.set(node, wordDiagramSvg(svg)) }
        catch { warnings.add('部分图表已保留为源码') }
      }
    }
  })
  const numbering: NumberingDefinition[] = []
  // Limit decoding concurrency, and settle failures immediately to avoid unhandled rejections.
  const images = new Map<string, Promise<WordImage | null>>()
  const tasks = [...sources, ...new Set(diagrams.values())]
  const svgSources = new Set(diagrams.values())
  let nextImage = 0
  let completedImages = 0
  progress(tasks.length ? `正在处理图片 0/${tasks.length}…` : '正在整理文档…')
  await new Promise(resolve => window.setTimeout(resolve, 0))
  await Promise.all(Array.from({ length: Math.min(3, tasks.length) }, async () => {
    while (nextImage < tasks.length) {
      const source = tasks[nextImage++]
      const promise = (svgSources.has(source) ? wordDiagram(source) : wordImage(source, docId, loadedImages.get(source)))
        .catch(() => null)
      images.set(source, promise)
      await promise
      progress(`正在处理图片 ${++completedImages}/${tasks.length}…`)
    }
  }))
  progress('正在整理文档…')

  function runs(node: ProseMirrorNode, bold?: boolean, size?: number): ParagraphChild[] {
    const children: ParagraphChild[] = []
    node.forEach(part => {
      if (part.type.name === 'hardBreak') { children.push(new TextRun({ break: 1 })); return }
      if (!part.isText) { children.push(...runs(part, bold, size)); return }
      const options: Mutable<IRunOptions> = { text: part.text || '', bold, size }
      let href: string | undefined
      for (const mark of part.marks) {
        switch (mark.type.name) {
          case 'bold': options.bold = true; break
          case 'italic': options.italics = true; break
          case 'strike': options.strike = true; break
          case 'underline': options.underline = {}; break
          case 'code': options.font = 'Consolas'; options.shading = { fill: 'F1F3F6' }; break
          case 'highlight': options.shading = { fill: color(mark.attrs.color) || 'FFF1B8' }; break
          case 'textStyle': options.color = color(mark.attrs.color); break
          case 'link': href = link(mark.attrs.href); break
        }
      }
      if (href) children.push(new ExternalHyperlink({ link: href, children: [new TextRun({
        ...options, color: options.color || '3370FF', underline: options.underline || {},
      })] }))
      else children.push(new TextRun(options))
    })
    return children
  }

  function paragraph(node: ProseMirrorNode, ctx: Context, options: IParagraphOptions = {}) {
    const size = Number.parseFloat(node.attrs.fontSize)
    const line = Number.parseFloat(node.attrs.lineHeight)
    const heading = node.type.name === 'heading'
    const level = Math.min(6, Math.max(1, Number(node.attrs.level) || 1))
    const prefix = prefixes.get(node)
    return new Paragraph({
      alignment: alignment(node.attrs.textAlign || ctx.align),
      indent: ctx.indent || node.attrs.indent ? { left: (ctx.indent || 0) + Math.min(8, Math.max(0, Number(node.attrs.indent) || 0)) * 360 } : undefined,
      run: Number.isFinite(size) ? { size: Math.round(size * 1.5) } : undefined,
      spacing: { before: heading ? 220 : 0, after: 100, line: Number.isFinite(line) ? Math.round(line * 240) : 276 },
      heading: heading ? HeadingLevel[('HEADING_' + level) as keyof typeof HeadingLevel] : undefined,
      keepNext: heading,
      children: [...(prefix ? [new TextRun(prefix + ' ')] : []),
        ...runs(node, ctx.bold, Number.isFinite(size) ? Math.round(size * 1.5) : undefined)],
      ...options,
    })
  }

  async function image(node: ProseMirrorNode, ctx: Context): Promise<Paragraph> {
    const svg = diagrams.get(node)
    const key = svg || String(node.attrs.preview || node.attrs.src || '')
    try {
      const media = await images.get(key)
      if (!media) throw new Error('图片无法读取')
      const requestedWidth = svg ? media.width : Number(node.attrs.displayWidth) || media.width
      const scale = Math.min(ctx.width / 15 / media.width, requestedWidth / media.width, 850 / media.height, 1)
      return new Paragraph({
        alignment: alignment(ctx.align), spacing: { after: 140 },
        children: [new ImageRun({
          type: 'png', data: media.data,
          transformation: { width: Math.round(media.width * scale), height: Math.round(media.height * scale) },
          altText: { name: String(node.attrs.alt || '文档图片'), description: String(node.attrs.alt || ''), title: '' },
        })],
      })
    } catch {
      warnings.add(svg ? '部分图表已保留为源码' : '部分图片无法读取，已保留图片说明')
      const text = svg ? String(node.attrs.code || node.textContent) : String(node.attrs.alt || node.attrs.src || '图片')
      return new Paragraph({ children: [new TextRun({ text, color: '646A73' })] })
    }
  }

  async function list(node: ProseMirrorNode, ctx: Context, depth: number): Promise<Block[]> {
    const ordered = node.type.name === 'orderedList'
    const task = node.type.name === 'taskList'
    const level = Math.min(depth, 8)
    const reference = 'list-' + numbering.length
    if (!task) numbering.push({
      reference,
      levels: Array.from({ length: 9 }, (_, index) => ({
        level: index, format: ordered ? LevelFormat.DECIMAL : LevelFormat.BULLET,
        text: ordered ? '%' + (index + 1) + '.' : '•',
        start: Math.max(1, Number(node.attrs.start) || 1),
        style: { paragraph: { indent: { left: (index + 1) * 360, hanging: 240 } } },
      })),
    })
    const result: Block[] = []
    for (const item of node.content.content) {
      let first = true
      for (const child of item.content.content) {
        if (child.isTextblock && child.type.name !== 'codeBlock') {
          const options: Mutable<IParagraphOptions> = {}
          if (first && !task) options.numbering = { reference, level }
          else options.indent = { left: (level + 1) * 360 }
          if (first && task) options.children = [
            new TextRun(item.attrs.checked ? '☑ ' : '☐ '), ...runs(child, ctx.bold),
          ]
          result.push(paragraph(child, ctx, options))
          first = false
        } else result.push(...await block(child, ctx, depth + 1))
      }
    }
    return result
  }

  async function table(node: ProseMirrorNode, ctx: Context): Promise<Table> {
    const map = TableMap.get(node)
    const widths = Array<number>(map.width).fill(100)
    const positions = new Set<number>()
    for (let row = 0; row < map.height; row++) {
      for (let column = 0; column < map.width; column++) {
        const offset = map.map[row * map.width + column]
        if (positions.has(offset)) continue
        positions.add(offset)
        const cell = node.nodeAt(offset)!
        const specified = cell.attrs.colwidth as number[] | null
        specified?.forEach((width, index) => { if (width > 0) widths[column + index] = width })
      }
    }
    const total = widths.reduce((sum, width) => sum + width, 0)
    const columnWidths = widths.map(width => Math.round(ctx.width * width / total))
    const rows: TableRow[] = []
    positions.clear()
    for (let row = 0; row < map.height; row++) {
      const cells: TableCell[] = []
      let header = true
      for (let column = 0; column < map.width;) {
        const offset = map.map[row * map.width + column]
        const cell = node.nodeAt(offset)!
        const span = Number(cell.attrs.colspan) || 1
        // docx creates continuation cells for rowSpan automatically.
        if (!positions.has(offset)) {
          positions.add(offset)
          header = header && cell.type.name === 'tableHeader'
          const width = columnWidths.slice(column, column + span).reduce((sum, value) => sum + value, 0)
          const children = await blocks(cell, {
            width: width - 180, bold: cell.type.name === 'tableHeader', align: cell.attrs.align,
          })
          if (!(children[children.length - 1] instanceof Paragraph)) children.push(new Paragraph(''))
          cells.push(new TableCell({
            children, columnSpan: span, rowSpan: Number(cell.attrs.rowspan) || 1,
            width: { size: width, type: WidthType.DXA },
            shading: { type: ShadingType.CLEAR, fill: color(cell.attrs.background) || (cell.type.name === 'tableHeader' ? 'EDF0F5' : 'FFFFFF') },
            margins: { top: 80, bottom: 80, left: 90, right: 90 },
          }))
        }
        column += span
      }
      rows.push(new TableRow({ children: cells, tableHeader: header && row === 0 }))
    }
    return new Table({
      rows, columnWidths, width: { size: ctx.width, type: WidthType.DXA }, layout: TableLayoutType.FIXED,
      borders: { top: border, bottom: border, left: border, right: border, insideHorizontal: border, insideVertical: border },
    })
  }

  async function block(node: ProseMirrorNode, ctx: Context, depth = 0): Promise<Block[]> {
    switch (node.type.name) {
      case 'paragraph': case 'heading': return [paragraph(node, ctx)]
      case 'orderedList': case 'bulletList': case 'taskList': return list(node, ctx, depth)
      case 'table': return [await table(node, ctx)]
      case 'image': return [await image(node, ctx)]
      case 'whiteboard': return node.attrs.preview ? [await image(node, ctx)] : [new Paragraph('画板：' + (node.attrs.title || '空白画板'))]
      case 'mermaid': case 'plantuml': case 'codeBlock':
        if (diagrams.has(node)) return [await image(node, ctx)]
        if (node.type.name !== 'codeBlock' || /^(mermaid|plantuml|puml|uml)$/i.test(String(node.attrs.language))) {
          warnings.add('部分图表已保留为源码')
        }
        return [new Paragraph({
          spacing: { after: 140 }, shading: { fill: 'F1F3F6' },
          children: String(node.attrs.code || node.textContent).split('\n').map((line, index) =>
            new TextRun({ text: line, break: index ? 1 : undefined, font: 'Consolas', size: 19 })),
        })]
      case 'blockquote': return blocks(node, { ...ctx, indent: (ctx.indent || 0) + 360 }, depth)
      case 'horizontalRule': return [new Paragraph({ border: { bottom: border } })]
      case 'attachment':
        return [new Paragraph({ children: [new ExternalHyperlink({
          link: new URL(location.pathname + '?shared=' + docId, location.origin).href,
          children: [new TextRun({ text: '附件 ' + (node.attrs.name || '文件'), color: '3370FF' })],
        })] })]
      default:
        if (node.childCount) return blocks(node, ctx, depth)
        return node.textContent ? [new Paragraph(node.textContent)] : []
    }
  }

  async function blocks(node: ProseMirrorNode, ctx: Context, depth = 0): Promise<Block[]> {
    const result: Block[] = []
    for (const child of node.content.content) result.push(...await block(child, ctx, depth))
    return result
  }

  const children: Block[] = [
    new Paragraph({ text: title, heading: HeadingLevel.TITLE, spacing: { after: 280 }, keepNext: true }),
    ...await blocks(snapshot, { width: pageWidth }),
  ]
  const document = new Document({
    title, creator: 'ScofenDoc',
    styles: { default: {
      document: { run: { font: { ascii: 'Arial', eastAsia: 'Microsoft YaHei' }, size: 23, color: '1F2329' },
        paragraph: { spacing: { after: 100, line: 276 } } },
      title: { run: { size: 36, bold: true, color: '1F2329' } },
      heading1: { run: { size: 32, bold: true, color: '1F2329' } },
      heading2: { run: { size: 28, bold: true, color: '1F2329' } },
      heading3: { run: { size: 25, bold: true, color: '1F2329' } },
      heading4: { run: { size: 23, bold: true, color: '1F2329' } },
      heading5: { run: { size: 22, bold: true, color: '1F2329' } },
      heading6: { run: { size: 21, bold: true, color: '1F2329' } },
    } },
    numbering: { config: numbering },
    sections: [{ properties: { page: { size: { width: 11906, height: 16838 },
      margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 } } }, children }],
  })
  progress('正在生成 Word 文件…')
  await new Promise(resolve => window.setTimeout(resolve, 0))
  return { blob: await Packer.toBlob(document), warning: Array.from(warnings).join('，') }
}
