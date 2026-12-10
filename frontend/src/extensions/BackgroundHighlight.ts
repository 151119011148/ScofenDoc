import { Mark, mergeAttributes } from '@tiptap/core'
import { highlightColor } from '../editorColors'

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    highlight: {
      setHighlight: (color: string) => ReturnType
      unsetHighlight: () => ReturnType
    }
  }
}

/** A real mark: shared by live editing, history, import and export. */
export const BackgroundHighlight = Mark.create({
  name: 'highlight',
  addAttributes() {
    return { color: { default: '#fff1b8', parseHTML: el => highlightColor(el.getAttribute('data-highlight') || el.style.backgroundColor) || '#fff1b8' } }
  },
  parseHTML() {
    return [
      { tag: 'mark:not([data-comment-id])' },
      { tag: 'span[style]', getAttrs: el => highlightColor((el as HTMLElement).style.backgroundColor) ? {} : false },
    ]
  },
  renderHTML({ HTMLAttributes }) {
    const color = highlightColor(HTMLAttributes.color) || '#fff1b8'
    return ['mark', mergeAttributes({ 'data-highlight': color, style: `background-color:${color};color:inherit` }), 0]
  },
  addCommands() {
    return {
      setHighlight: color => ({ commands }) => !!highlightColor(color) && commands.setMark(this.name, { color: highlightColor(color) }),
      unsetHighlight: () => ({ commands }) => commands.unsetMark(this.name),
    }
  },
})
