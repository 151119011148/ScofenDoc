import Image from '@tiptap/extension-image'
import { VueNodeViewRenderer } from '@tiptap/vue-3'
import DocumentImageView from '../components/DocumentImageView.vue'

export const DocumentImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      displayWidth: {
        default: null,
        parseHTML: element => {
          const width = Number(element.getAttribute('data-display-width'))
          return Number.isSafeInteger(width) && width > 0 ? width : null
        },
        renderHTML: ({ displayWidth }) => Number.isSafeInteger(displayWidth) && displayWidth > 0
          ? { 'data-display-width': displayWidth, style: `width: ${displayWidth}px; height: auto` }
          : {},
      },
    }
  },
  addNodeView() { return VueNodeViewRenderer(DocumentImageView) },
})
