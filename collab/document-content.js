import * as Y from 'yjs'

export function isLegacyImage(src) {
  try {
    const url = new URL(src, 'https://scofendoc.invalid')
    return /^https?:$/.test(url.protocol) && /^\/(?:scofendoc\/)?files\//.test(url.pathname)
      && /\.(?:jpeg|jpg|png|gif|webp|bmp|svg)$/i.test(url.pathname)
  } catch { return false }
}

export function assetsOf(doc) {
  const images = new Set()
  const attachments = new Set()
  function read(fragment) {
    for (const node of fragment.toArray()) {
      if (!(node instanceof Y.XmlElement)) continue
      if (node.nodeName === 'image' && typeof node.getAttribute('src') === 'string') {
        images.add(node.getAttribute('src'))
      }
      if (node.nodeName === 'attachment' && /^[1-9][0-9]*$/.test(String(node.getAttribute('id')))) {
        attachments.add(String(node.getAttribute('id')))
      }
      read(node)
    }
  }
  read(doc.getXmlFragment('default'))
  return { images: [...images], attachments: [...attachments] }
}

// Copy visible content into a fresh CRDT so old edits, tombstones and comments stay with the source.
export function copyDocument(source, target, assetMap) {
  function copy(fragment) {
    const nodes = []
    for (const node of fragment.toArray()) {
      if (node instanceof Y.XmlText) {
        const text = new Y.XmlText()
        text.applyDelta(node.toDelta().map(({ insert, attributes }) => ({
          insert,
          attributes: attributes && Object.fromEntries(Object.entries(attributes)
            .filter(([name]) => name !== 'comment' && !name.startsWith('comment--'))),
        })))
        nodes.push(text)
      } else if (node instanceof Y.XmlElement) {
        const attrs = node.getAttributes()
        if (node.nodeName === 'attachment') {
          const id = assetMap.attachments[String(attrs.id)]
          if (!id) continue
          attrs.id = id
        }
        if (node.nodeName === 'image') {
          const src = attrs.src
          if (typeof src === 'string' && (src.startsWith('/api/docs/') || isLegacyImage(src))) {
            const mapped = assetMap.images[src]
            if (!mapped) continue
            attrs.src = mapped
          }
        }
        const element = new Y.XmlElement(node.nodeName)
        for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value)
        element.insert(0, copy(node))
        nodes.push(element)
      }
    }
    return nodes
  }
  target.getXmlFragment('default').insert(0, copy(source.getXmlFragment('default')))
}
