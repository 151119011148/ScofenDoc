import { type InjectionKey } from 'vue'

export type DocumentMediaContext = { docId: number; version?: string; room?: string }
export const documentMediaKey: InjectionKey<DocumentMediaContext> = Symbol('document media')

export const privateImage = /^\/api\/docs\/([1-9][0-9]*)\/images\/([a-f0-9]{32})$/

export function isLegacyImage(src: string) {
  try {
    const url = new URL(src, location.origin)
    return /^https?:$/.test(url.protocol) && /^\/(?:scofendoc\/)?files\//.test(url.pathname)
      && /\.(?:jpeg|jpg|png|gif|webp|bmp|svg)$/i.test(url.pathname)
  } catch { return false }
}

/** A legacy src is an identifier. Only the protected API reads its bytes. */
export function imageRequest(src: string, context: DocumentMediaContext): string | null {
  const image = privateImage.exec(src)
  if (image) return Number(image[1]) === context.docId ? src.slice(4) : ''
  if (!isLegacyImage(src)) return null
  if (context.docId <= 0) return ''
  const query = new URLSearchParams({ source: src })
  if (context.version) query.set('version', context.version)
  return `/docs/${context.docId}/images/legacy?${query}`
}
