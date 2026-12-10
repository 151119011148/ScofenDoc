<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { Editor } from '@tiptap/vue-3'
import type { Transaction } from '@tiptap/pm/state'
import { NodeSelection, TextSelection } from '@tiptap/pm/state'
import { DOMSerializer, type Node as PMNode } from '@tiptap/pm/model'
import AppIcon from './AppIcon.vue'
import { announceMenu, listenForOtherMenus } from '../editorMenus'
import { TEXT_COLORS, BACKGROUND_COLORS } from '../editorColors'
import { ALIGN_OPTIONS } from '../extensions/ParagraphStyle'
import { newBlockId } from '../extensions/BlockIdentity'
import { whiteboardId } from '../whiteboard'

const props = defineProps<{ editor: Editor; position: number; x: number; y: number; visible: boolean; editable: boolean }>()
const emit = defineEmits<{ (event: 'insert', position: number): void; (event: 'comment'): void; (event: 'open', value: boolean): void }>()
const owner = {}
const open = ref(false)
const placed = ref(false)
const submenu = ref('')
const target = ref(0)
const tick = ref(0)
const message = ref('')
const popup = ref<HTMLElement>()
const trigger = ref<HTMLButtonElement>()
const left = ref(0), top = ref(0)
let stopMenus = () => {}
let messageTimer = 0
const node = computed(() => { void tick.value; return props.editor.state.doc.nodeAt(target.value) })
const textBlock = computed(() => !!node.value?.isTextblock && node.value.type.name !== 'codeBlock')
const canText = computed(() => !!node.value?.textContent && !node.value.isAtom)
const formats = [
  { label: '正文', icon: 'T', kind: 'paragraph' },
  ...[1, 2, 3, 4].map(level => ({ label: `${level} 级标题`, icon: `H${level}`, kind: `heading${level}` })),
  { label: '无序列表', icon: '•', kind: 'bulletList' }, { label: '有序列表', icon: '1.', kind: 'orderedList' },
  { label: '任务列表', icon: '☑', kind: 'taskList' }, { label: '引用', icon: '❝', kind: 'blockquote' },
  { label: '代码块', icon: '{}', kind: 'codeBlock' },
]
function close(restore = false) {
  open.value = false; submenu.value = ''
  if (restore) trigger.value?.focus()
}
async function place() {
  await nextTick()
  if (!popup.value) return
  const rect = popup.value.getBoundingClientRect()
  left.value = Math.max(8, Math.min(props.x + 48, innerWidth - rect.width - 8))
  top.value = Math.max(8, Math.min(props.y, innerHeight - rect.height - 8))
  placed.value = true
}
async function toggle() {
  if (open.value) { close(); return }
  if (!props.editable || !props.editor.isEditable) return
  target.value = props.position
  const block = props.editor.state.doc.nodeAt(target.value)
  if (!block) return
  announceMenu(owner)
  props.editor.view.dispatch(props.editor.state.tr.setSelection(NodeSelection.create(props.editor.state.doc, target.value)))
  placed.value = false
  open.value = true
  await place()
  popup.value?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })
}
function usable() { return props.editable && props.editor.isEditable && !props.editor.isDestroyed && !!node.value }
function selectText() {
  if (!usable() || !node.value || node.value.isAtom) return false
  const doc = props.editor.state.doc
  const start = TextSelection.findFrom(doc.resolve(target.value + 1), 1, true)
  const end = TextSelection.findFrom(doc.resolve(target.value + node.value.nodeSize - 1), -1, true)
  if (!start || !end || start.from > end.to) return false
  props.editor.view.dispatch(props.editor.state.tr.setSelection(TextSelection.create(doc, start.from, end.to)))
  return true
}
function format(kind: string) {
  if (!selectText()) return
  const chain = props.editor.chain().focus()
  if (kind === 'paragraph') chain.setParagraph().run()
  else if (kind.startsWith('heading')) chain.setHeading({ level: Number(kind.slice(-1)) as 1 | 2 | 3 | 4 }).run()
  else if (kind === 'bulletList') chain.toggleBulletList().run()
  else if (kind === 'orderedList') chain.toggleOrderedList().run()
  else if (kind === 'taskList') chain.toggleTaskList().run()
  else if (kind === 'blockquote') chain.toggleBlockquote().run()
  else if (kind === 'codeBlock') chain.toggleCodeBlock().run()
  close()
}
function align(value: string) {
  if (selectText()) props.editor.chain().focus().setParagraphStyle({ textAlign: value }).run()
  close()
}
function indent(delta: number) {
  if (!selectText()) return
  const editor = props.editor, tr = editor.state.tr
  editor.state.doc.nodesBetween(editor.state.selection.from, editor.state.selection.to, (block, pos) => {
    if (!block.isTextblock || !('indent' in block.attrs)) return
    const value = Math.max(0, Math.min(8, (Number(block.attrs.indent) || 0) + delta))
    tr.setNodeMarkup(pos, undefined, { ...block.attrs, indent: value ? String(value) : null })
  })
  editor.view.dispatch(tr); editor.commands.focus(); close()
}
function color(value: string, background = false) {
  if (selectText()) {
    const chain = props.editor.chain().focus()
    if (background) { if (value) chain.setHighlight(value).run(); else chain.unsetHighlight().run() }
    else { if (value) chain.setColor(value).run(); else chain.unsetColor().run() }
  }
  close()
}
function insertBelow() { const position = open.value ? target.value : props.position; close(); emit('insert', position) }
function comment() { if (selectText()) { close(); emit('comment') } }
function notify(value: string) {
  message.value = value; clearTimeout(messageTimer)
  messageTimer = window.setTimeout(() => { message.value = '' }, 4000)
}
async function writeClipboard(html: string, text: string) {
  if (navigator.clipboard?.write && window.ClipboardItem) {
    try { await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]); return }
    catch { /* Plain HTTP and browser policies can require the synchronous copy event. */ }
  }
  let copied = false
  const copy = (event: ClipboardEvent) => {
    if (!event.clipboardData) return
    event.preventDefault(); event.clipboardData.setData('text/plain', text); event.clipboardData.setData('text/html', html); copied = true
  }
  document.addEventListener('copy', copy)
  try { document.execCommand('copy') } finally { document.removeEventListener('copy', copy) }
  if (!copied) throw new Error('浏览器未允许复制，请使用 Ctrl+C')
}
async function copyBlock(cut = false) {
  if (!usable()) return
  const original = node.value!
  const container = document.createElement('div')
  container.append(DOMSerializer.fromSchema(props.editor.schema).serializeNode(original))
  container.querySelectorAll('[data-block-id]').forEach(el => el.removeAttribute('data-block-id'))
  try {
    await writeClipboard(container.innerHTML, original.textContent || container.textContent || '')
    if (cut) {
      if (!open.value || !usable() || !node.value?.eq(original)) throw new Error('区块已被更新，已复制，请重新确认后剪切')
      remove()
    } else close()
    notify(cut ? '已剪切区块' : '已复制区块')
  } catch (error) { notify((error as Error).message) }
}
function duplicate() {
  if (!usable()) return
  const original = node.value!
  const json = original.toJSON()
  const reset = (value: typeof json) => {
    if (value.attrs) {
      value.attrs.blockId = null
      if (value.type === 'whiteboard') { value.attrs.id = whiteboardId(); value.attrs.revision = 0 }
    }
    value.content?.forEach(reset)
  }
  reset(json)
  props.editor.chain().focus().insertContentAt(target.value + original.nodeSize, json).run()
  close()
}
function remove() {
  if (!usable()) return
  props.editor.chain().focus().deleteRange({ from: target.value, to: target.value + node.value!.nodeSize }).run()
  close()
}
function move(delta: number) {
  if (!usable()) return
  const editor = props.editor, block = node.value!, from = target.value, end = from + block.nodeSize
  const resolved = editor.state.doc.resolve(from)
  const index = resolved.index(0)
  if (delta < 0 && !index || delta > 0 && index + 1 >= editor.state.doc.childCount) return
  const tr = editor.state.tr.delete(from, end)
  const destination = delta < 0 ? from - editor.state.doc.child(index - 1).nodeSize : from + editor.state.doc.child(index + 1).nodeSize
  tr.insert(destination, block).setSelection(NodeSelection.create(tr.doc, destination)).scrollIntoView()
  editor.view.dispatch(tr); editor.commands.focus(); close()
}
async function copyLink() {
  if (!usable() || !('blockId' in node.value!.attrs)) return
  const editor = props.editor, block = node.value!
  const id = block.attrs.blockId || newBlockId()
  if (!block.attrs.blockId) editor.view.dispatch(editor.state.tr.setNodeMarkup(target.value, undefined, { ...block.attrs, blockId: id }))
  const url = new URL(location.href); url.searchParams.set('block', id)
  try { await writeClipboard(url.toString(), url.toString()); close(); notify('已复制区块链接') }
  catch (error) { notify((error as Error).message) }
}
function onTransaction({ transaction }: { transaction: Transaction }) {
  tick.value++
  if (!open.value || !transaction.docChanged) return
  // Yjs can replace a large document range in one transaction. Prefer a stable block
  // identity where available; a deleted map position alone is not proof of deletion.
  const id = transaction.before.nodeAt(target.value)?.attrs.blockId
  if (id) {
    let position: number | undefined
    transaction.doc.forEach((block, pos) => { if (block.attrs.blockId === id) position = pos })
    if (position === undefined) close()
    else target.value = position
    return
  }
  const result = transaction.mapping.mapResult(target.value, 1)
  if (result.deleted || !transaction.doc.nodeAt(result.pos)) close()
  else target.value = result.pos
}
function outside(event: Event) {
  const element = event.target as HTMLElement | null
  if (!element?.closest('.block-action-menu, .block-gutter')) close()
}
function keydown(event: KeyboardEvent) {
  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return }
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  const buttons = Array.from(popup.value?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') || [])
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
  buttons[event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length]?.focus()
}
function onResize() { close() }
function scroll(event: Event) { if (!popup.value?.contains(event.target as Node)) close() }
onMounted(() => {
  stopMenus = listenForOtherMenus(owner, close)
  props.editor.on('transaction', onTransaction)
  document.addEventListener('pointerdown', outside, true)
  document.addEventListener('focusin', outside)
  document.addEventListener('scroll', scroll, true)
  window.addEventListener('resize', onResize)
})
onBeforeUnmount(() => {
  stopMenus(); clearTimeout(messageTimer)
  props.editor.off('transaction', onTransaction)
  document.removeEventListener('pointerdown', outside, true)
  document.removeEventListener('focusin', outside)
  document.removeEventListener('scroll', scroll, true)
  window.removeEventListener('resize', onResize)
})
watch(() => props.editable, value => { if (!value) close() })
watch(submenu, place)
watch(open, value => emit('open', value))
</script>

<template>
  <Teleport to="body">
    <div v-if="editable && (visible || open)" class="block-gutter" :style="{ left: Math.max(2, x - 24) + 'px', top: y + 'px' }">
      <button type="button" class="block-insert" aria-label="插入区块" title="插入区块" @mousedown.prevent @click="insertBelow()"><AppIcon name="plus" :size="18" /></button>
      <button ref="trigger" type="button" class="block-grip" aria-label="区块操作" title="区块操作" aria-haspopup="menu" :aria-expanded="open" @mousedown.prevent @click="toggle" @keydown.down.prevent="toggle">⠿</button>
    </div>
    <div v-if="open" ref="popup" class="block-action-menu" role="menu" aria-label="区块操作" :style="{ left: left + 'px', top: top + 'px', visibility: placed ? 'visible' : 'hidden' }" @keydown="keydown" @mousedown.prevent>
      <div class="block-format-grid" role="group" aria-label="转换区块类型">
        <button v-for="item in formats" :key="item.kind" type="button" :disabled="!textBlock" :title="item.label" :aria-label="item.label" :class="{ active: editor.isActive(item.kind.startsWith('heading') ? 'heading' : item.kind, item.kind.startsWith('heading') ? { level: Number(item.kind.slice(-1)) } : undefined) }" @click="format(item.kind)">{{ item.icon }}</button>
      </div>
      <div class="block-menu-group">
        <button type="button" role="menuitem" :disabled="!canText" :aria-expanded="submenu === 'align'" @click="submenu = submenu === 'align' ? '' : 'align'"><AppIcon name="width" /><span>缩进和对齐</span><span>›</span></button>
        <div v-if="submenu === 'align'" class="block-inline-panel" role="group" aria-label="缩进和对齐">
          <button v-for="item in ALIGN_OPTIONS" :key="item.value" type="button" @click="align(item.value)">{{ item.label }}</button>
          <button type="button" @click="indent(1)">增加缩进</button><button type="button" @click="indent(-1)">减少缩进</button>
        </div>
        <button type="button" role="menuitem" :disabled="!canText" :aria-expanded="submenu === 'color'" @click="submenu = submenu === 'color' ? '' : 'color'"><span class="block-menu-icon">A</span><span>颜色</span><span>›</span></button>
        <div v-if="submenu === 'color'" class="block-color-panel" role="group" aria-label="区块颜色">
          <div class="menu-section-label">字体颜色</div>
          <div class="menu-swatches"><button v-for="c in TEXT_COLORS" :key="c.value" type="button" :title="'文字：' + c.name" :aria-label="'文字：' + c.name" :style="{ color: c.value }" @click="color(c.value)">A</button></div>
          <div class="menu-section-label">背景颜色</div>
          <div class="menu-swatches"><button v-for="c in BACKGROUND_COLORS" :key="c.value" type="button" :title="'背景：' + c.name" :aria-label="'背景：' + c.name" :style="{ background: c.value }" @click="color(c.value, true)" /></div>
          <button type="button" @click="color('')">恢复默认文字颜色</button><button type="button" @click="color('', true)">清除背景颜色</button>
        </div>
      </div>
      <div class="block-menu-group">
        <button type="button" role="menuitem" :disabled="!canText" @click="comment"><AppIcon name="comment" /><span>评论</span></button>
        <button type="button" role="menuitem" @click="copyBlock(true)"><span class="block-menu-icon">✂</span><span>剪切</span><kbd>Ctrl X</kbd></button>
        <button type="button" role="menuitem" @click="copyBlock()"><AppIcon name="copy" /><span>复制</span><kbd>Ctrl C</kbd></button>
        <button type="button" role="menuitem" @click="duplicate"><AppIcon name="copy" /><span>创建区块副本</span></button>
        <button type="button" role="menuitem" class="danger" @click="remove"><AppIcon name="trash" /><span>删除</span></button>
      </div>
      <div class="block-menu-group">
        <button type="button" role="menuitem" :disabled="!node || !('blockId' in node.attrs)" @click="copyLink"><AppIcon name="link" /><span>复制区块链接</span></button>
        <button type="button" role="menuitem" :disabled="target === 0" @click="move(-1)"><span class="block-menu-icon">↑</span><span>上移</span></button>
        <button type="button" role="menuitem" :disabled="!node || target + node.nodeSize >= editor.state.doc.content.size" @click="move(1)"><span class="block-menu-icon">↓</span><span>下移</span></button>
        <button type="button" role="menuitem" @click="insertBelow()"><AppIcon name="plus" /><span>在下方添加</span></button>
      </div>
    </div>
    <div v-if="message" class="block-notice" role="status">{{ message }}</div>
  </Teleport>
</template>
