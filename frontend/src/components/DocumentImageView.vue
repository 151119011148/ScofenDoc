<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref, watch } from 'vue'
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/vue-3'
import { api } from '../api'
import { documentMediaKey, imageRequest } from '../documentMedia'

const props = defineProps<NodeViewProps>()
const context = inject(documentMediaKey, { docId: 0 })
const imageUrl = ref('')
const failed = ref(false)
const frame = ref<HTMLElement>()
const image = ref<HTMLImageElement>()
const editable = ref(props.editor.isEditable)
const previewWidth = ref<number>()
const width = computed(() => previewWidth.value ?? props.node.attrs.displayWidth)
let drag: { id: number; x: number; y: number; width: number; height: number } | undefined

function refreshEditable() {
  editable.value = props.editor.isEditable
  if (!editable.value) {
    drag = undefined
    previewWidth.value = undefined
  }
}
props.editor.on('update', refreshEditable)
props.editor.on('transaction', refreshEditable)
onBeforeUnmount(() => {
  props.editor.off('update', refreshEditable)
  props.editor.off('transaction', refreshEditable)
})

function boundedWidth(value: number) {
  const available = Math.floor(frame.value?.parentElement?.clientWidth ?? value)
  return Math.round(Math.max(Math.min(64, available), Math.min(available, value)))
}

function startResize(event: PointerEvent) {
  if (!props.editor.isEditable || event.button !== 0 || !image.value || drag) return
  const { width, height } = image.value.getBoundingClientRect()
  if (!width || !height) return
  const handle = event.currentTarget as HTMLButtonElement
  handle.setPointerCapture(event.pointerId)
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY, width, height }
}

function moveResize(event: PointerEvent) {
  if (!drag || drag.id !== event.pointerId) return
  const ratio = drag.height / drag.width
  // 图片居中，宽度变化的一半作用在右边缘。
  const delta = ((event.clientX - drag.x) * 0.5 + (event.clientY - drag.y) * ratio) / (0.25 + ratio * ratio)
  if (previewWidth.value === undefined && Math.abs(delta) < 2) return
  previewWidth.value = boundedWidth(drag.width + delta)
}

function endResize(event: PointerEvent) {
  if (!drag || drag.id !== event.pointerId) return
  if (event.type === 'pointerup') moveResize(event)
  const next = previewWidth.value
  const originalWidth = Math.round(drag.width)
  drag = undefined
  previewWidth.value = undefined
  if (event.type === 'pointerup' && next !== undefined && next !== originalWidth && props.editor.isEditable) {
    props.updateAttributes({ displayWidth: next })
  }
}

function resizeWithKey(event: KeyboardEvent) {
  if (!props.editor.isEditable || !image.value || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return
  event.preventDefault()
  event.stopPropagation()
  const delta = event.key === 'ArrowRight' ? 16 : -16
  props.updateAttributes({ displayWidth: boundedWidth(image.value.getBoundingClientRect().width + delta) })
}
watch(() => String(props.node.attrs.src || ''), async (src, _, onCleanup) => {
  drag = undefined
  previewWidth.value = undefined
  imageUrl.value = ''
  failed.value = false
  const path = imageRequest(src, context)
  if (path === null) {
    imageUrl.value = src
    return
  }
  if (!path) { failed.value = true; return }
  const request = new AbortController()
  let objectUrl = ''
  onCleanup(() => {
    request.abort()
    if (objectUrl) URL.revokeObjectURL(objectUrl)
  })
  try {
    const blob = await api.readDocumentImage(path, request.signal)
    if (request.signal.aborted) return
    objectUrl = URL.createObjectURL(blob)
    imageUrl.value = objectUrl
  } catch {
    if (!request.signal.aborted) failed.value = true
  }
}, { immediate: true })
</script>

<template>
  <NodeViewWrapper class="document-image" contenteditable="false">
    <div v-if="imageUrl" ref="frame" class="document-image-frame" :class="{ 'is-resized': width }"
      :style="width ? { width: width + 'px' } : undefined">
      <img ref="image" :src="imageUrl" :alt="node.attrs.alt || ''" :title="node.attrs.title || undefined"
        @error="failed = true; imageUrl = ''" />
      <button v-if="editable" type="button" class="document-image-resize"
        aria-label="调整图片大小" title="拖动调整图片大小，也可用左右方向键"
        @pointerdown.stop.prevent="startResize" @pointermove.stop="moveResize"
        @pointerup.stop="endResize" @pointercancel.stop="endResize" @lostpointercapture="endResize"
        @click.stop.prevent @keydown="resizeWithKey" />
    </div>
    <span v-else-if="failed">{{ node.attrs.alt || '图片不可查看' }}</span>
  </NodeViewWrapper>
</template>
