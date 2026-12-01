<script setup lang="ts">
import { computed, inject, ref } from 'vue'
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/vue-3'
import { api } from '../api'
import { attachmentKind, attachmentSize } from '../attachmentPresentation'
import { documentMediaKey } from '../documentMedia'

const props = defineProps<NodeViewProps>()
const mediaContext = inject(documentMediaKey, { docId: 0 })

const downloading = ref(false)
const error = ref('')

const id = computed(() => Number(props.node.attrs.id) || 0)
const name = computed(() => String(props.node.attrs.name || '附件'))
const size = computed(() => Number(props.node.attrs.size) || 0)

const kind = computed(() => attachmentKind(name.value))
const sizeText = computed(() => size.value ? attachmentSize(size.value) : '')

async function download() {
  if (!id.value || downloading.value) return
  downloading.value = true
  error.value = ''
  try {
    await api.downloadAttachment(id.value, mediaContext.version)
  } catch (e) {
    error.value = e instanceof Error ? e.message : '下载失败'
    window.setTimeout(() => (error.value = ''), 4000)
  } finally {
    downloading.value = false
  }
}
</script>

<template>
  <NodeViewWrapper class="attachment-wrap" data-attachment-card>
    <div class="attachment-card" :class="`kind-${kind.cls}`">
      <span class="att-icon">{{ kind.icon }}</span>
      <div class="att-meta">
        <div class="att-name" :title="name">{{ name }}</div>
        <div class="att-sub">{{ sizeText || '附件' }}<span v-if="error" class="att-err"> · {{ error }}</span></div>
      </div>
      <button
        class="att-download"
        :disabled="downloading || !id"
        :title="downloading ? '下载中…' : '下载附件'"
        @click.stop="download"
      >{{ downloading ? '…' : '⭳ 下载' }}</button>
    </div>
  </NodeViewWrapper>
</template>
