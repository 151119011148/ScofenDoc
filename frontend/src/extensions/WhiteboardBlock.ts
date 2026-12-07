import { Node, mergeAttributes } from '@tiptap/core'
import { VueNodeViewRenderer } from '@tiptap/vue-3'
import { Plugin } from '@tiptap/pm/state'
import { Fragment, Slice, type Node as PMNode } from '@tiptap/pm/model'
import WhiteboardView from '../components/WhiteboardView.vue'
import { blankWhiteboard, whiteboardId, whiteboardPreview } from '../whiteboard'

export default Node.create({
  name: 'whiteboard', group: 'block', atom: true, selectable: true, draggable: true,
  addAttributes() {
    return Object.fromEntries(Object.entries({ id: '', title: '未命名画板', xml: blankWhiteboard, preview: '', revision: 0 }).map(([key, value]) => [key, {
      default: value,
      parseHTML: (element: HTMLElement) => key === 'revision' ? Number(element.getAttribute('data-revision') || 0) : element.getAttribute('data-' + key) || value,
      renderHTML: (attrs: Record<string, unknown>) => ({ ['data-' + key]: attrs[key] }),
    }]))
  },
  parseHTML() { return [{ tag: 'div[data-whiteboard]' }] },
  renderHTML({ node, HTMLAttributes }) {
    const preview = whiteboardPreview(node.attrs.preview)
    return ['div', mergeAttributes(HTMLAttributes, { 'data-whiteboard': '', class: 'whiteboard-block' }),
      preview ? ['img', { src: preview, alt: node.attrs.title || '画板' }] : ['p', {}, node.attrs.title || '空白画板']]
  },
  addNodeView() { return VueNodeViewRenderer(WhiteboardView) },
  addProseMirrorPlugins() {
    // Pasting a board creates an independent board. Document copies are already scoped by docId.
    return [new Plugin({ props: { transformPasted: slice => {
      const copy = (fragment: Fragment): Fragment => {
        const nodes: PMNode[] = []
        fragment.forEach(node => nodes.push(node.type.name === 'whiteboard'
          ? node.type.create({ ...node.attrs, id: whiteboardId(), revision: 0 }) : node.copy(copy(node.content))))
        return Fragment.fromArray(nodes)
      }
      return new Slice(copy(slice.content), slice.openStart, slice.openEnd)
    } } })]
  },
})
