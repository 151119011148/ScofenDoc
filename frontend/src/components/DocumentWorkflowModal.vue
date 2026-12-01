<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import ModalShell from './ModalShell.vue'
import { api, type Doc, type DocTemplate, type Workspace } from '../api'

type Mode = 'copy' | 'templates' | 'import'
const props = defineProps<{ mode: Mode; source?: Doc; spaces: Workspace[]; workspaceId: number | null }>()
const emit = defineEmits<{ close: []; created: [doc: Doc, file?: File] }>()
const spaces = computed(() => props.spaces.filter(w => w.role === 'OWNER' || w.role === 'EDITOR'))
const workspace = ref(spaces.value.find(w => w.id === props.workspaceId)?.id ?? spaces.value[0]?.id ?? 0)
const parent = ref(0)
const title = ref(props.mode === 'copy' ? (props.source?.title || '') + ' 的副本' : '')
const sourceId = ref(0)
const folders = ref<Doc[]>([])
const templates = ref<DocTemplate[]>([])
const file = ref<File>()
const loading = ref(false)
const busy = ref(false)
const error = ref('')
const titles = { copy: '创建文档副本', templates: '从模板新建', import: '导入 Markdown' }

watch(workspace, async (id, _old, onCleanup) => {
  parent.value = 0
  sourceId.value = 0
  folders.value = []
  templates.value = []
  if (!id) return
  let current = true
  onCleanup(() => { current = false })
  loading.value = true
  error.value = ''
  try {
    const [docs, available] = await Promise.all([
      api.listDocs(id), props.mode === 'templates' ? api.templates(id) : Promise.resolve([]),
    ])
    if (!current) return
    folders.value = docs
    templates.value = available
  } catch (e) {
    if (current) error.value = e instanceof Error ? e.message : '无法读取目标目录'
  } finally { if (current) loading.value = false }
}, { immediate: true })

function chooseFile(event: Event) {
  file.value = (event.target as HTMLInputElement).files?.[0]
  if (file.value && !title.value.trim()) title.value = file.value.name.replace(/\.(md|markdown)$/i, '').slice(0, 200)
}

async function create() {
  if (busy.value || !workspace.value) return
  busy.value = true
  error.value = ''
  try {
    if (props.mode === 'import') {
      if (!file.value) throw new Error('请选择 Markdown 文件')
      if (file.value.size > 8 * 1024 * 1024 || !(await file.value.text()).trim()) {
        throw new Error('Markdown 文件须有内容，且不能超过 8 MB')
      }
      const doc = await api.createDoc({ workspaceId: workspace.value, title: title.value.trim() || 'Markdown 文档', parentId: parent.value || null })
      emit('created', doc, file.value)
    } else {
      const source = props.mode === 'copy' ? props.source?.id : sourceId.value
      if (!source) throw new Error('请选择模板')
      const doc = await api.copyDoc(source, workspace.value, parent.value || null, title.value.trim())
      emit('created', doc)
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : '创建文档失败'
  } finally { busy.value = false }
}
</script>

<template>
  <ModalShell :title="titles[mode]" :subtitle="source?.title" @close="emit('close')">
    <form class="workflow-form" @submit.prevent="create">
      <label>空间
        <select v-model.number="workspace" :disabled="busy">
          <option v-for="space in spaces" :key="space.id" :value="space.id">{{ space.name }}</option>
        </select>
      </label>
      <label>存放位置
        <select v-model.number="parent" :disabled="busy || loading">
          <option :value="0">根目录</option>
          <option v-for="folder in folders" :key="folder.id" :value="folder.id">{{ folder.number }} {{ folder.title }}</option>
        </select>
      </label>
      <label v-if="mode === 'templates'">模板
        <select v-model.number="sourceId" :disabled="busy || loading || !templates.length">
          <option :value="0">{{ templates.length ? '选择模板' : '当前空间暂无模板' }}</option>
          <option v-for="template in templates" :key="template.id" :value="template.id">{{ template.title }}</option>
        </select>
      </label>
      <label v-if="mode === 'import'">Markdown 文件
        <input type="file" accept=".md,.markdown,text/markdown" :disabled="busy" @change="chooseFile" />
      </label>
      <label>文档标题<input v-model="title" maxlength="200" :disabled="busy" placeholder="使用默认标题" /></label>
      <p v-if="error" role="alert">{{ error }}</p>
      <p v-if="!spaces.length">暂时没有可写入的空间。</p>
      <button type="submit" :disabled="busy || loading || !workspace || (mode === 'templates' && !sourceId) || (mode === 'import' && !file)">
        {{ busy ? '处理中…' : titles[mode] }}
      </button>
    </form>
  </ModalShell>
</template>

<style scoped>
.workflow-form { display: grid; gap: 12px; }
label { display: grid; gap: 5px; font-size: 13px; }
input, select, button { padding: 6px 8px; border: 1px solid var(--line); border-radius: 6px; min-width: 0; }
button { justify-self: end; background: var(--brand); color: white; }
button:disabled { opacity: .55; }
p[role="alert"] { color: #bf2828; }
</style>
