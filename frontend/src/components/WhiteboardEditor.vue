<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { api } from '../api'
import { drawioBase, blankWhiteboard, downloadWhiteboard, whiteboardPreview } from '../whiteboard'

const props = defineProps<{ docId: number; room: string; boardId: string; xml: string; title: string; revision: number; canSave: boolean }>()
const emit = defineEmits<{ close: []; saved: [] }>()
const frame = ref<HTMLIFrameElement>()
const ready = ref(false), busy = ref(false), error = ref(''), draft = ref(props.xml || blankWhiteboard)
const title = ref(props.title || '未命名画板')
const initialXml = props.xml || blankWhiteboard
const initialRevision = props.revision
let timer: number | undefined
let phase: 'source' | 'preview' | '' = ''
const source = computed(() => {
  const url = new URL(drawioBase + 'index.html', location.origin)
  for (const [key, value] of Object.entries({ embed: '1', proto: 'json', configure: '1', spin: '1', lang: 'zh', ui: 'min', libraries: '1',
    local: '1', offline: '1', stealth: '1', plugins: '0', gapi: '0', od: '0', gh: '0', gl: '0', db: '0', tr: '0', browser: '0' })) url.searchParams.set(key, value)
  return url.href
})
function send(message: object) { frame.value?.contentWindow?.postMessage(JSON.stringify(message), '*') }
function timeout(message: string, duration: number) {
  window.clearTimeout(timer)
  timer = window.setTimeout(() => { error.value = message; busy.value = false; phase = '' }, duration)
}
function close() {
  if (busy.value) return
  if ((draft.value !== initialXml || title.value !== props.title) && !window.confirm('画板有未保存的修改，确定退出？可先下载草稿保留修改。')) return
  emit('close')
}
function beforeUnload(event: BeforeUnloadEvent) {
  if (busy.value || draft.value !== initialXml || title.value !== props.title) {
    event.preventDefault(); event.returnValue = ''
  }
}
function save() {
  if (!ready.value || busy.value || !props.canSave) return
  busy.value = true; error.value = ''; phase = 'source'
  timeout('生成画板预览超时，请下载草稿后重试', 45000)
  send({ action: 'export', format: 'xml' })
}
async function message(event: MessageEvent) {
  // The editor runs in an opaque sandbox. Only this exact iframe can send events.
  if (event.source !== frame.value?.contentWindow || event.origin !== 'null' || typeof event.data !== 'string' || event.data.length > 4 * 1024 * 1024) return
  let data: Record<string, any>
  try { data = JSON.parse(event.data) } catch { return }
  if (data.event === 'configure') {
    send({ action: 'configure', config: { defaultFonts: ['Arial', 'Microsoft YaHei'], enableCustomLibraries: false } }); return
  }
  if (data.event === 'init') {
    if (ready.value) return
    window.clearTimeout(timer); ready.value = true; error.value = ''
    send({ action: 'load', xml: initialXml, autosave: 1, title: props.title || '画板' }); return
  }
  if (data.event === 'exit') { close(); return }
  if (data.event === 'autosave' && typeof data.xml === 'string') draft.value = data.xml
  if (data.event === 'save') { if (typeof data.xml === 'string') draft.value = data.xml; save(); return }
  if (data.event !== 'export' || !busy.value) return
  if (data.error) { error.value = '画板导出失败：' + String(data.error); busy.value = false; phase = ''; return }
  if (phase === 'source') {
    const xml = data.xml || data.data
    if (typeof xml !== 'string' || !xml.trim().startsWith('<')) { error.value = '无法获取画板源图，请下载草稿后重试'; busy.value = false; phase = ''; return }
    draft.value = xml; phase = 'preview'
    send({ action: 'export', format: 'png', width: 1400, border: 12, background: '#ffffff', embedImages: true }); return
  }
  if (phase !== 'preview') return
  phase = ''
  window.clearTimeout(timer)
  try {
    const preview = whiteboardPreview(data.data)
    if (!preview || draft.value.length > 1024 * 1024) throw new Error('画板源图或预览过大，请精简画板后保存（单项上限 1 MB）')
    if (!props.canSave) throw new Error('编辑权限已变更，请下载草稿保留修改')
    await api.saveWhiteboard(props.docId, props.boardId, { room: props.room, title: title.value.trim() || '未命名画板', xml: draft.value, preview, revision: initialRevision })
    emit('saved')
  } catch (cause) { error.value = cause instanceof Error ? cause.message : String(cause) }
  finally { busy.value = false }
}
watch(() => props.canSave, value => { if (!value) error.value = '编辑权限已变更，请下载草稿保留修改' })
onMounted(() => { window.addEventListener('message', message); window.addEventListener('beforeunload', beforeUnload); timeout('画板编辑器加载超时，请关闭后重新打开', 60000) })
onBeforeUnmount(() => { window.removeEventListener('message', message); window.removeEventListener('beforeunload', beforeUnload); window.clearTimeout(timer) })
</script>

<template>
  <Teleport to="body">
    <div class="whiteboard-editor" role="dialog" aria-modal="true" aria-label="编辑画板" @keydown.esc.stop.prevent="close">
      <header>
        <strong>画板</strong><input v-model="title" aria-label="画板名称" maxlength="120" :disabled="busy" />
        <span class="whiteboard-editor-status" role="status">{{ busy ? '正在保存画板…' : ready ? '修改后请保存' : '正在加载编辑器…' }}</span>
        <button type="button" :disabled="busy" @click="downloadWhiteboard(title, draft, 'drawio')">下载草稿</button>
        <button type="button" class="whiteboard-save" :disabled="!ready || busy || !canSave" @click="save">保存并返回</button>
        <button type="button" aria-label="关闭画板" :disabled="busy" @click="close">✕</button>
      </header>
      <p v-if="error" class="whiteboard-editor-error" role="alert">{{ error }}</p>
      <iframe ref="frame" :src="source" title="画板绘图编辑器" sandbox="allow-scripts allow-downloads allow-forms allow-modals"
        referrerpolicy="no-referrer" :style="busy ? { pointerEvents: 'none' } : undefined" />
    </div>
  </Teleport>
</template>
