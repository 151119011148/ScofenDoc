<script setup lang="ts">
import { ref, watch } from 'vue'
import { api, type AttachmentFile } from '../api'

const props = defineProps<{ docId: number; revision?: number }>()
const emit = defineEmits<{
  loaded: [docId: number, count: number]
  uploaded: [docId: number, count: number]
}>()

const files = ref<AttachmentFile[]>([])
const picker = ref<HTMLInputElement>()
const canUpload = ref(false)
const loading = ref(true)
const listError = ref('')
const actionError = ref('')
const progress = ref('')
const retry = ref(0)
const downloading = ref<number>()

watch(() => [props.docId, props.revision, retry.value] as const,
  async ([id], _previous, onCleanup) => {
    const request = new AbortController()
    onCleanup(() => request.abort())
    loading.value = true
    listError.value = ''
    try {
      const result = await api.docAttachments(id, request.signal)
      if (request.signal.aborted) return
      files.value = result.files
      canUpload.value = result.canUpload
      emit('loaded', id, result.files.length)
    } catch (e) {
      if (request.signal.aborted) return
      files.value = []
      canUpload.value = false
      listError.value = e instanceof Error ? e.message : '无法加载附件'
    } finally {
      if (!request.signal.aborted) loading.value = false
    }
  }, { immediate: true })

async function upload(event: Event) {
  const input = event.target as HTMLInputElement
  const pending = Array.from(input.files ?? [])
  input.value = ''
  if (progress.value || !canUpload.value || !pending.length) return
  const id = props.docId
  actionError.value = ''
  const failures: string[] = []
  let succeeded = 0
  for (const [index, file] of pending.entries()) {
    progress.value = `上传中 ${index + 1}/${pending.length}`
    try {
      const attachment = await api.uploadAttachment(file, id)
      files.value = [attachment, ...files.value.filter(item => item.id !== attachment.id)]
      succeeded++
    } catch (e) {
      failures.push(`${file.name}：${e instanceof Error ? e.message : '上传失败'}`)
    }
  }
  progress.value = ''
  if (succeeded) emit('uploaded', id, succeeded)
  if (failures.length) actionError.value = failures.join('；')
}

async function download(file: AttachmentFile) {
  if (downloading.value !== undefined) return
  downloading.value = file.id
  actionError.value = ''
  try {
    await api.downloadAttachment(file.id)
  } catch (e) {
    actionError.value = e instanceof Error ? e.message : '下载失败'
  } finally {
    downloading.value = undefined
  }
}

function size(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`
}
</script>

<template>
  <section class="document-files" aria-label="文档附件" @click.stop>
    <div class="files-heading">
      <span>附件<span v-if="files.length"> · {{ files.length }}</span></span>
      <input ref="picker" type="file" multiple hidden @change="upload" />
      <button v-if="canUpload" type="button" :disabled="loading || !!progress" @click="picker?.click()">上传附件</button>
    </div>
    <p v-if="progress" role="status">{{ progress }}</p>
    <p v-if="actionError" class="file-error" role="alert">{{ actionError }}</p>
    <p v-if="listError" class="file-error" role="alert">{{ listError }} <button type="button" @click="retry++">重试</button></p>
    <p v-else-if="loading && !files.length" role="status">正在加载附件…</p>
    <p v-else-if="!files.length">暂无附件</p>
    <ul v-else>
      <li v-for="file in files" :key="file.id">
        <span class="filename" :title="file.name">
          <span>{{ file.name }}</span>
          <small>{{ size(file.size) }}</small>
        </span>
        <button type="button" :aria-label="`下载 ${file.name}`" :disabled="downloading !== undefined" @click="download(file)">
          {{ downloading === file.id ? '下载中…' : '下载' }}
        </button>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.document-files { min-width: 0; padding: 8px 0; font-size: 13px; }
.files-heading, li { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.files-heading { font-weight: 600; }
ul { list-style: none; padding: 0; margin: 6px 0 0; }
li { padding: 5px 0; }
.filename { display: grid; min-width: 0; }
.filename span { text-overflow: ellipsis; overflow: hidden; white-space: nowrap; }
.filename small, p { color: var(--text-2); }
button { flex: none; border: 1px solid var(--line); border-radius: 5px; color: var(--brand); background: var(--panel, #fff); padding: 3px 6px; cursor: pointer; }
button:disabled { cursor: default; opacity: .6; }
p { margin: 5px 0 0; overflow-wrap: anywhere; }
.file-error { color: #bf2828; }
</style>
