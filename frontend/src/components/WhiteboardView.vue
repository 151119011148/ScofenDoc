<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref } from 'vue'
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/vue-3'
import { documentMediaKey } from '../documentMedia'
import { blankWhiteboard, downloadWhiteboard, whiteboardPreview } from '../whiteboard'
import WhiteboardEditor from './WhiteboardEditor.vue'
import AppIcon from './AppIcon.vue'

const props = defineProps<NodeViewProps>()
const context = inject(documentMediaKey, { docId: 0 })
const editable = ref(props.editor.isEditable && !context.version)
const editing = ref<{ xml: string; title: string; revision: number }>()
const notice = ref('')
const title = computed(() => String(props.node.attrs.title || '未命名画板'))
const preview = computed(() => whiteboardPreview(props.node.attrs.preview))
function refresh() { editable.value = props.editor.isEditable && !context.version }
props.editor.on('transaction', refresh)
onBeforeUnmount(() => props.editor.off('transaction', refresh))
function edit() {
  if (!editable.value || !/^[a-f0-9]{32}$/.test(String(props.node.attrs.id))) return
  editing.value = { xml: String(props.node.attrs.xml || blankWhiteboard), title: title.value, revision: Number(props.node.attrs.revision || 0) }
}
</script>
<template>
  <NodeViewWrapper class="whiteboard-wrap" contenteditable="false" :data-board-id="node.attrs.id">
    <div class="whiteboard-tools">
      <span class="whiteboard-label"><AppIcon name="edit" :size="16" />{{ title }}</span>
      <button v-if="editable" type="button" @click.stop="edit"><AppIcon name="edit" :size="15" />编辑</button>
      <button type="button" @click.stop="downloadWhiteboard(title, String(node.attrs.xml || blankWhiteboard), 'drawio')">源图</button>
      <button v-if="preview" type="button" @click.stop="downloadWhiteboard(title, preview, 'png')">下载 PNG</button>
    </div>
    <div class="whiteboard-canvas" @dblclick.stop="edit">
      <img v-if="preview" :src="preview" :alt="title" draggable="false" />
      <button v-else-if="editable" type="button" class="whiteboard-empty" @click.stop="edit"><AppIcon name="plus" :size="27" /><strong>开始绘制画板</strong><span>流程图、系统架构图、组织结构图</span></button>
      <p v-else class="whiteboard-empty">此画板暂无内容</p>
    </div>
    <small v-if="notice" role="status">{{ notice }}</small>
    <WhiteboardEditor v-if="editing" :doc-id="context.docId" :room="context.room || ''" :board-id="String(node.attrs.id)" :xml="editing.xml" :title="editing.title"
      :revision="editing.revision" :can-save="editable" @close="editing = undefined" @saved="editing = undefined; notice = '画板已保存'" />
  </NodeViewWrapper>
</template>
