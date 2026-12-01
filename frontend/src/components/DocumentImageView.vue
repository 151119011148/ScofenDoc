<script setup lang="ts">
import { inject, ref, watch } from 'vue'
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/vue-3'
import { api } from '../api'
import { documentMediaKey, imageRequest } from '../documentMedia'

const props = defineProps<NodeViewProps>()
const context = inject(documentMediaKey, { docId: 0 })
const imageUrl = ref('')
const failed = ref(false)
watch(() => String(props.node.attrs.src || ''), async (src, _, onCleanup) => {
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
  <NodeViewWrapper class="document-image">
    <img v-if="imageUrl" :src="imageUrl" :alt="node.attrs.alt || ''" :title="node.attrs.title || undefined" @error="failed = true; imageUrl = ''" />
    <span v-else-if="failed">{{ node.attrs.alt || '图片不可查看' }}</span>
  </NodeViewWrapper>
</template>
