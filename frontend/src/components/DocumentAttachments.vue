<script setup lang="ts">
import { computed, h, onBeforeUnmount, ref, watch } from 'vue'
import { NDropdown, type DropdownOption } from 'naive-ui'
import { api, type AttachmentFile } from '../api'
import { attachmentKind, attachmentName, attachmentSize } from '../attachmentPresentation'
import ModalShell from './ModalShell.vue'

const props = defineProps<{ docId: number; revision?: number; compact?: boolean }>()
const emit = defineEmits<{
  loaded: [docId: number, count: number]
  uploaded: [docId: number, count: number]
  removed: [docId: number]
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
const menuId = ref<number>()
const preview = ref<{ file: AttachmentFile; url?: string; text?: string; error?: string }>()
let previewRequest: AbortController | undefined

const compactFiles = computed(() => files.value.map(file => ({
  ...file, ...attachmentName(file.name), kind: attachmentKind(file.name), sizeLabel: attachmentSize(file.size),
})))

function closePreview() {
  previewRequest?.abort()
  if (preview.value?.url) URL.revokeObjectURL(preview.value.url)
  preview.value = undefined
}
onBeforeUnmount(closePreview)

async function openPreview(file: AttachmentFile) {
  closePreview()
  preview.value = { file }
  const request = new AbortController()
  previewRequest = request
  try {
    const data = await api.previewAttachment(file.id, request.signal)
    if (request.signal.aborted) return
    if (file.preview === 'text') {
      const text = await data.text()
      if (!request.signal.aborted) preview.value = { file, text }
    } else {
      preview.value = { file, url: URL.createObjectURL(data) }
    }
  } catch (e) {
    if (!request.signal.aborted) preview.value = { file, error: e instanceof Error ? e.message : '预览失败' }
  }
}

async function remove(file: AttachmentFile) {
  if (!canUpload.value || !window.confirm(`从当前文档移除「${file.name}」？历史版本仍可访问此附件。`)) return
  try {
    await api.removeAttachment(file.id)
    files.value = files.value.filter(item => item.id !== file.id)
    emit('removed', props.docId)
  } catch (e) {
    actionError.value = e instanceof Error ? e.message : '附件移除失败'
  }
}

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

function fileOptions(file: (typeof compactFiles.value)[number]): DropdownOption[] {
  const options: DropdownOption[] = [{
    key: 'file-info',
    type: 'render',
    render: () => h('div', { class: 'tree-file-menu-info' }, [
      h('strong', file.name),
      h('small', file.sizeLabel),
    ]),
  }]
  if (file.preview) options.push({ key: 'preview', label: '预览' })
  options.push({ key: 'download', label: '下载', disabled: downloading.value !== undefined })
  if (canUpload.value) {
    options.push({ key: 'divider', type: 'divider' }, { key: 'remove', label: '移除附件' })
  }
  return options
}

function onFileAction(action: string | number, file: AttachmentFile) {
  if (action === 'preview') void openPreview(file)
  if (action === 'download') void download(file)
  if (action === 'remove') void remove(file)
}

function trackFileMenu(id: number, open: boolean) {
  if (open) menuId.value = id
  else if (menuId.value === id) menuId.value = undefined
}
</script>

<template>
  <section class="document-files" :class="{ 'compact-files': compact }" aria-label="文档附件" @click.stop>
    <input ref="picker" type="file" multiple hidden @change="upload" />
    <div v-if="!compact" class="files-heading">
      <span>附件<span v-if="files.length"> · {{ files.length }}</span></span>
      <button v-if="canUpload" type="button" :disabled="loading || !!progress" @click="picker?.click()">上传附件</button>
    </div>
    <p v-if="progress" role="status">{{ progress }}</p>
    <p v-if="actionError" class="file-error" role="alert">{{ actionError }}</p>
    <p v-if="listError" class="file-error" role="alert">{{ listError }} <button type="button" @click="retry++">重试</button></p>
    <p v-else-if="loading && !files.length" role="status">正在加载附件…</p>
    <p v-else-if="!files.length && (!compact || !canUpload)">暂无附件</p>
    <ul v-else-if="compact && files.length" class="compact-file-list">
      <li v-for="file in compactFiles" :key="file.id" class="compact-file-row">
        <button
          class="file-open"
          type="button"
          :title="`${file.name} · ${file.sizeLabel}`"
          :aria-label="`${file.preview ? '预览' : '下载'} ${file.name}`"
          :disabled="!file.preview && downloading !== undefined"
          @click="onFileAction(file.preview ? 'preview' : 'download', file)"
        >
          <span class="file-kind" :class="`file-kind-${file.kind.cls}`" aria-hidden="true">{{ file.kind.label }}</span>
          <span class="file-label"><span class="file-stem">{{ file.stem }}</span><span class="file-extension">{{ file.extension }}</span></span>
          <small class="file-size">{{ downloading === file.id ? '下载中…' : file.sizeLabel }}</small>
        </button>
        <NDropdown
          trigger="click"
          placement="bottom-end"
          size="small"
          :options="fileOptions(file)"
          @select="action => onFileAction(action, file)"
          @update:show="open => trackFileMenu(file.id, open)"
        >
          <button
            class="file-more"
            type="button"
            :aria-label="`${file.name}的更多操作`"
            :aria-expanded="menuId === file.id"
            aria-haspopup="menu"
            title="更多附件操作"
          >···</button>
        </NDropdown>
      </li>
    </ul>
    <button v-if="compact && canUpload && !listError" class="file-add" type="button" :disabled="loading || !!progress" @click="picker?.click()">
      <span aria-hidden="true">+</span> 添加附件
    </button>
    <ul v-if="!compact && !listError && files.length">
      <li v-for="file in files" :key="file.id">
        <span class="filename" :title="file.name">
          <span>{{ file.name }}</span>
          <small>{{ attachmentSize(file.size) }}</small>
        </span>
        <div class="file-actions">
          <button v-if="file.preview" type="button" @click="openPreview(file)">预览</button>
          <button type="button" :aria-label="`下载 ${file.name}`" :disabled="downloading !== undefined" @click="download(file)">
            {{ downloading === file.id ? '下载中…' : '下载' }}
          </button>
          <button v-if="canUpload" type="button" @click="remove(file)">移除</button>
        </div>
      </li>
    </ul>
  </section>
  <Teleport to="body">
    <ModalShell v-if="preview" title="附件预览" :subtitle="preview.file.name" :width="800" @close="closePreview">
      <p v-if="preview.error" role="alert">{{ preview.error }}</p>
      <pre v-else-if="preview.text !== undefined" class="file-preview">{{ preview.text }}</pre>
      <img v-else-if="preview.url && preview.file.preview === 'image'" class="file-preview" :src="preview.url" :alt="preview.file.name" />
      <template v-else-if="preview.url">
        <a :href="preview.url" target="_blank" rel="noopener noreferrer">在新标签页打开 PDF</a>
        <iframe class="pdf-preview" :src="preview.url" title="PDF 预览" />
      </template>
      <p v-else role="status">正在加载预览…</p>
    </ModalShell>
  </Teleport>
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
.file-actions { display: flex; gap: 3px; flex-shrink: 0; }
.compact-files {
  padding-block: 0;
  font-size: 12px;
  container-type: inline-size;
}
.compact-files p { margin: 0; padding: 4px 3px; }
.compact-file-list { display: grid; gap: 2px; margin: 0; }
.compact-file-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 2px;
  min-height: 32px;
  padding: 0 2px;
  border-radius: 5px;
}
.compact-file-row:hover, .compact-file-row:focus-within { background: #eef1f6; }
.compact-files :is(.file-open, .file-more, .file-add) {
  border: 0;
  background: transparent;
  font: inherit;
}
.compact-files :is(.file-open, .file-more, .file-add):focus-visible {
  outline: 2px solid var(--brand);
  outline-offset: -2px;
}
.file-open {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  min-height: 32px;
  padding: 0 2px;
  color: var(--text);
  text-align: left;
}
.file-open:hover { color: var(--brand); }
.file-kind {
  flex: 0 0 23px;
  display: grid;
  place-items: center;
  width: 23px;
  height: 21px;
  border-radius: 4px;
  background: var(--file-bg, #edf0f5);
  color: var(--file-ink, #526078);
  font-size: 8px;
  font-weight: 700;
  line-height: 1;
}
.file-kind:empty::before {
  content: '';
  width: 8px;
  height: 10px;
  border: 1px solid currentColor;
  border-radius: 1px;
}
.file-kind-pdf { --file-bg: #fce8e8; --file-ink: #b43a48; }
.file-kind-word { --file-bg: #e5efff; --file-ink: #295fae; }
.file-kind-excel { --file-bg: #e0f3eb; --file-ink: #27715b; }
.file-kind-ppt { --file-bg: #ffebdc; --file-ink: #a95424; }
.file-kind-img { --file-bg: #efe9ff; --file-ink: #674aa0; }
.file-kind-zip { --file-bg: #f6eed9; --file-ink: #79590d; }
.file-label { display: flex; flex: 1 1 auto; min-width: 0; }
.file-stem { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.file-extension { flex: none; color: var(--text-2); }
.file-size { display: none; flex: none; color: var(--text-2); font-size: 11px; white-space: nowrap; }
@container (min-width: 230px) { .file-size { display: inline; } }
.compact-files .file-more {
  width: 26px;
  height: 26px;
  padding: 0;
  color: var(--text-2);
  text-align: center;
  font-size: 17px;
  font-weight: 650;
  line-height: 1;
}
.compact-files .file-more:hover, .compact-files .file-more[aria-expanded="true"] {
  color: var(--brand);
  background: #e1e9fc;
}
.compact-files .file-add {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 28px;
  padding: 0 5px;
  color: var(--text-2);
}
.compact-files .file-add span { font-size: 16px; line-height: 1; }
.compact-files .file-add:hover { color: var(--brand); background: #edf2fd; }
:global(.tree-file-menu-info) {
  display: grid;
  gap: 2px;
  max-inline-size: min(224px, calc(100vw - 24px));
  padding: 7px 12px;
  border-bottom: 1px solid var(--line);
  overflow-wrap: anywhere;
  user-select: text;
}
:global(.tree-file-menu-info strong) { font-size: 12px; font-weight: 550; }
:global(.tree-file-menu-info small) { color: var(--text-2); font-size: 11px; }
@media (pointer: coarse) {
  .compact-file-row, .file-open, .compact-files .file-add { min-height: 36px; }
  .compact-files .file-more { width: 32px; height: 32px; }
}
.file-preview { max-width: 100%; max-height: 65vh; overflow: auto; white-space: pre-wrap; }
.pdf-preview { width: 100%; height: 62vh; border: 0; }
</style>
