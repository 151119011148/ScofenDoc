<script setup lang="ts">
import { onBeforeUnmount, onMounted, provide, shallowRef } from 'vue'
import { Editor, EditorContent } from '@tiptap/vue-3'
import * as Y from 'yjs'
import { yDocToProsemirrorJSON } from 'y-prosemirror'
import { documentExtensions } from '../documentExtensions'
import { documentMediaKey } from '../documentMedia'
import { localFileLinkAt } from '../localFileLink'
import LocalFileLinkDialog from './LocalFileLinkDialog.vue'
const props = defineProps<{ docId: number; version: string; state: string }>()
provide(documentMediaKey, { docId: props.docId, version: props.version })
const editor = shallowRef<Editor>()
const error = shallowRef('')
const localFile = shallowRef<URL | null>(null)

function handleLocalLink(event: MouseEvent) {
  const url = localFileLinkAt(event.target)
  if (!url) return
  event.preventDefault()
  localFile.value = url
}
onMounted(() => {
  const doc = new Y.Doc()
  try {
    Y.applyUpdate(doc, Uint8Array.from(atob(props.state), char => char.charCodeAt(0)))
    editor.value = new Editor({
      editable: false,
      extensions: documentExtensions(false),
      content: yDocToProsemirrorJSON(doc, 'default'),
    })
  } catch {
    error.value = '此版本的富文本预览暂不可用'
  } finally { doc.destroy() }
})
onBeforeUnmount(() => editor.value?.destroy())
</script>

<template>
  <p v-if="error" role="alert">{{ error }}</p>
  <EditorContent v-else :editor="editor" class="rich-history-preview" @click="handleLocalLink" @auxclick.middle="handleLocalLink" />
  <LocalFileLinkDialog v-if="localFile" :url="localFile" @close="localFile = null" />
</template>

<style scoped>
.rich-history-preview { max-height: 48vh; overflow: auto; border: 1px solid var(--line); border-radius: 6px; padding: 16px; }
</style>
