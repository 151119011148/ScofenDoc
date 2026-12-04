import DOMPurify from 'dompurify'
import { api } from './api'
import { imageRequest } from './documentMedia'

export type WordImage = { data: Uint8Array; width: number; height: number }

/** Native SVG labels allow diagrams to be rasterized for Word. */
export function wordDiagramSvg(source: SVGSVGElement): string {
  const copy = source.cloneNode(true) as SVGSVGElement
  const originals = [source, ...source.querySelectorAll('*')]
  const copies = [copy, ...copy.querySelectorAll('*')]
  originals.forEach((element, index) => {
    const style = getComputedStyle(element)
    for (const key of ['fill', 'stroke', 'stroke-width', 'font-family', 'font-size', 'font-weight', 'color']) {
      copies[index].setAttribute(key, style.getPropertyValue(key))
    }
  })
  for (const foreign of copy.querySelectorAll('foreignObject')) {
    const text = document.createElementNS('http://www.w3.org/2000/svg', 'text')
    const lines = (foreign.textContent || '').trim().split(/\n+/)
    const x = Number(foreign.getAttribute('x') || 0) + Number(foreign.getAttribute('width') || 100) / 2
    const y = Number(foreign.getAttribute('y') || 0) + Number(foreign.getAttribute('height') || 24) / 2
    text.setAttribute('text-anchor', 'middle')
    text.setAttribute('fill', '#1f2329')
    text.setAttribute('font-size', '14')
    lines.forEach((line, index) => {
      const span = document.createElementNS('http://www.w3.org/2000/svg', 'tspan')
      span.setAttribute('x', String(x))
      span.setAttribute('y', String(y + (index - (lines.length - 1) / 2) * 18 + 5))
      span.textContent = line
      text.append(span)
    })
    foreign.replaceWith(text)
  }
  const box = source.viewBox.baseVal
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  copy.setAttribute('width', String(box.width || source.getBoundingClientRect().width || 600))
  copy.setAttribute('height', String(box.height || source.getBoundingClientRect().height || 400))
  copy.removeAttribute('style')
  return DOMPurify.sanitize(new XMLSerializer().serializeToString(copy), {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ['script', 'foreignObject', 'image', 'a'],
  })
}

function withTimeout<T>(operation: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error('图片处理超时')), 20000)
    operation.then(resolve, reject).finally(() => window.clearTimeout(timer))
  })
}

async function canvasImage(image: HTMLImageElement): Promise<WordImage> {
  if (!image.naturalWidth || !image.naturalHeight) throw new Error('图片尺寸无效')
  const scale = Math.min(1, 4096 / Math.max(image.naturalWidth, image.naturalHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('浏览器无法处理导出图片')
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  const png = await withTimeout(new Promise<Blob>((resolve, reject) => canvas.toBlob(
    result => result ? resolve(result) : reject(new Error('无法转换导出图片')), 'image/png',
  )))
  return { data: new Uint8Array(await png.arrayBuffer()), width: canvas.width, height: canvas.height }
}

async function pngImage(blob: Blob): Promise<WordImage> {
  const url = URL.createObjectURL(blob)
  try {
    const image = new Image()
    image.src = url
    await withTimeout(image.decode())
    return await canvasImage(image)
  } finally { URL.revokeObjectURL(url) }
}

export async function wordImage(source: string, docId: number, loaded?: HTMLImageElement): Promise<WordImage> {
  const protectedPath = imageRequest(source, { docId })
  if (protectedPath === '') throw new Error('无权导出此文档引用的图片')
  // The editor has already authenticated and decoded these pixels. Avoid downloading them again.
  if (loaded?.complete && loaded.naturalWidth) {
    try { return await canvasImage(loaded) } catch { /* Retry through the authenticated image API. */ }
  }
  const signal = AbortSignal.timeout(20000)
  let blob: Blob
  if (protectedPath) blob = await api.readDocumentImage(protectedPath, signal)
  else {
    const url = new URL(source, location.href)
    if (!['http:', 'https:', 'data:', 'blob:'].includes(url.protocol)) throw new Error('图片地址无法导出')
    const response = await fetch(url.href, { signal, credentials: 'omit' })
    if (!response.ok) throw new Error('图片读取失败')
    blob = await response.blob()
  }
  if (!blob.type.startsWith('image/')) throw new Error('图片格式无法识别')
  return pngImage(blob)
}

export function wordDiagram(svg: string): Promise<WordImage> {
  return pngImage(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }))
}
