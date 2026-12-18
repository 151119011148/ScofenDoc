import { BackgroundHighlight } from './extensions/BackgroundHighlight'
import { BlockIdentity } from './extensions/BlockIdentity'
import StarterKit from '@tiptap/starter-kit'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import Table from './extensions/ResizableTable'
import TableRow from '@tiptap/extension-table-row'
import { StyledTableCell, StyledTableHeader } from './extensions/TableCellStyle'
import Link from '@tiptap/extension-link'
import Underline from '@tiptap/extension-underline'
import TextStyle from '@tiptap/extension-text-style'
import Color from '@tiptap/extension-color'
import MermaidBlock from './extensions/MermaidBlock'
import AttachmentBlock from './extensions/AttachmentBlock'
import PlantUMLBlock from './extensions/PlantUMLBlock'
import DiagramCodeBlock from './extensions/DiagramCodeBlock'
import HeadingFold from './extensions/HeadingFold'
import HeadingNumber from './extensions/HeadingNumber'
import ListItemHeading from './extensions/ListItemHeading'
import { ParagraphStyle } from './extensions/ParagraphStyle'
import { CommentMark } from './extensions/CommentMark'
import { DocumentImage } from './extensions/DocumentImage'
import WhiteboardBlock from './extensions/WhiteboardBlock'
import { markPasteRule } from '@tiptap/core'
import { localFileUrl } from './localFileLink'

const DocumentLink = Link.extend({
  addPasteRules() {
    return [
      ...(this.parent?.() ?? []),
      markPasteRule({
        find: /file:\/\/[^\s<>"'`]+/gi,
        type: this.type,
        getAttributes: match => {
          const url = localFileUrl(match[0])
          return url ? { href: url.href } : false
        },
      }),
    ]
  },
})

/** The live editor, file import and history preview must understand the same nodes and marks. */
export function documentExtensions(editable: boolean) {
  return [
    StarterKit.configure({ history: false, codeBlock: false, listItem: false }),
    ListItemHeading, DiagramCodeBlock, TaskList, TaskItem.configure({ nested: true }),
    Table.configure({ resizable: editable, lastColumnResizable: true, allowTableNodeSelection: true, handleWidth: 6 }),
    TableRow, StyledTableHeader, StyledTableCell,
    DocumentLink.configure({
      openOnClick: false,
      autolink: true,
      linkOnPaste: true,
      isAllowedUri: (href, { defaultValidate }) => !!localFileUrl(href ?? '') || defaultValidate(href),
      HTMLAttributes: { rel: 'noopener noreferrer' },
    }),
    Underline, TextStyle, Color, BackgroundHighlight, ParagraphStyle, BlockIdentity, CommentMark,
    DocumentImage.configure({ inline: false, allowBase64: false }),
    MermaidBlock, AttachmentBlock, PlantUMLBlock, WhiteboardBlock, HeadingFold, HeadingNumber,
  ]
}
