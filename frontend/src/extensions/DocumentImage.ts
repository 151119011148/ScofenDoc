import Image from '@tiptap/extension-image'
import { VueNodeViewRenderer } from '@tiptap/vue-3'
import DocumentImageView from '../components/DocumentImageView.vue'

export const DocumentImage = Image.extend({
  addNodeView() { return VueNodeViewRenderer(DocumentImageView) },
})
