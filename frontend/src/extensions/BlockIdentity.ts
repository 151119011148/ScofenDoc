import { Extension } from '@tiptap/core'
import { Plugin } from '@tiptap/pm/state'
import { Fragment, Slice, type Node as PMNode } from '@tiptap/pm/model'

export const validBlockId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value)
export const newBlockId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('')

/** IDs are assigned on demand when a block link is created, without rewriting old documents. */
export const BlockIdentity = Extension.create({
  name: 'blockIdentity',
  addGlobalAttributes() {
    return [{ types: ['paragraph', 'heading', 'bulletList', 'orderedList', 'taskList', 'blockquote', 'codeBlock', 'table', 'image', 'whiteboard', 'mermaid', 'plantuml', 'attachment'], attributes: {
      blockId: {
        default: null,
        keepOnSplit: false,
        parseHTML: el => validBlockId(el.getAttribute('data-block-id')) ? el.getAttribute('data-block-id') : null,
        renderHTML: attrs => validBlockId(attrs.blockId) ? { 'data-block-id': attrs.blockId } : {},
      },
    } }]
  },
  addProseMirrorPlugins() {
    return [new Plugin({ props: { transformPasted(slice) {
      const reset = (fragment: Fragment): Fragment => {
        const nodes: PMNode[] = []
        fragment.forEach(node => nodes.push(node.isText ? node : node.type.create(
          'blockId' in node.attrs ? { ...node.attrs, blockId: null } : node.attrs,
          reset(node.content), node.marks,
        )))
        return Fragment.fromArray(nodes)
      }
      return new Slice(reset(slice.content), slice.openStart, slice.openEnd)
    } } })]
  },
})
