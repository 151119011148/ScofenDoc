<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import ModalShell from './ModalShell.vue'
import AppIcon from './AppIcon.vue'
import { api, type Doc, type TransferInfo, type Workspace } from '../api'

const props = defineProps<{ mode: 'copy' | 'move'; source: Doc; spaces: Workspace[] }>()
const emit = defineEmits<{ close: []; completed: [doc: Doc, mode: 'copy' | 'move', count: number] }>()
const spaces = computed(() => props.spaces.filter(space => space.role === 'OWNER' || space.role === 'EDITOR'))
const workspace = ref(spaces.value.find(space => space.id === props.source.workspaceId)?.id ?? spaces.value[0]?.id ?? 0)
const parent = ref<number | null>(props.source.parentId)
const title = ref((props.source.title + ' 的副本').slice(0, 200))
const info = ref<TransferInfo>()
const folders = ref<Doc[]>([])
const expanded = ref(new Set<number>())
const query = ref('')
const includeChildren = ref(false)
const loading = ref(false), busy = ref(false), error = ref(''), infoError = ref(''), locationError = ref('')
const retryLocation = ref(0)
const initialParent = { workspace: workspace.value, parent: props.source.parentId }
let initial = true
const moving = computed(() => props.mode === 'move')
const cross = computed(() => workspace.value !== props.source.workspaceId)
const targetSpace = computed(() => spaces.value.find(space => space.id === workspace.value))
const childCount = computed(() => info.value?.descendants || 0)
const count = computed(() => moving.value || includeChildren.value ? childCount.value + 1 : 1)
const excluded = computed(() => {
  const result = new Set<number>()
  if (!moving.value || cross.value) return result
  result.add(props.source.id)
  let changed = true
  while (changed) {
    changed = false
    for (const doc of folders.value) if (doc.parentId && result.has(doc.parentId) && !result.has(doc.id)) { result.add(doc.id); changed = true }
  }
  return result
})
const ordered = computed(() => {
  const byParent = new Map<number | null, Doc[]>()
  for (const doc of folders.value) {
    const key = doc.parentId || null
    byParent.set(key, [...(byParent.get(key) || []), doc])
  }
  const rows: { doc: Doc; depth: number; children: boolean; path: string }[] = []
  const visited = new Set<number>()
  const walk = (key: number | null, depth: number, path: string) => {
    for (const doc of byParent.get(key) || []) {
      if (visited.has(doc.id)) continue
      visited.add(doc.id)
      const children = !!byParent.get(doc.id)?.length
      const label = path ? path + ' / ' + doc.title : doc.title
      rows.push({ doc, depth, children, path: label })
      if (query.value || expanded.value.has(doc.id)) walk(doc.id, depth + 1, label)
    }
  }
  walk(null, 0, '')
  return query.value ? rows.filter(row => row.path.toLocaleLowerCase().includes(query.value.toLocaleLowerCase().trim())) : rows
})
const destinationPath = computed(() => {
  const parts: string[] = [], visited = new Set<number>()
  let id = parent.value
  while (id && !visited.has(id)) {
    visited.add(id)
    const doc = folders.value.find(item => item.id === id)
    if (!doc) break
    parts.unshift(doc.title); id = doc.parentId
  }
  return [targetSpace.value?.name, ...parts].filter(Boolean).join(' / ')
})
const allowed = computed(() => {
  if (busy.value || loading.value || !workspace.value || !info.value || locationError.value || infoError.value) return false
  if (parent.value && excluded.value.has(parent.value)) return false
  if (!moving.value) return !!title.value.trim()
  return info.value.canMove && (!cross.value || info.value.canMoveAcrossSpaces)
    && (cross.value || parent.value !== props.source.parentId)
})
function toggle(id: number) { const value = new Set(expanded.value); value.has(id) ? value.delete(id) : value.add(id); expanded.value = value }
async function loadInfo() {
  infoError.value = ''
  try { info.value = await api.transferInfo(props.source.id); includeChildren.value = info.value.canCopyChildren && info.value.descendants > 0 }
  catch (failure) { infoError.value = failure instanceof Error ? failure.message : '无法读取源文档，请重试' }
}
watch([workspace, retryLocation], async ([id], previous, onCleanup) => {
  let active = true
  onCleanup(() => { active = false })
  loading.value = true; error.value = ''; locationError.value = ''; query.value = ''; folders.value = []; expanded.value = new Set()
  if (initial || previous?.[0] !== id) parent.value = initial && id === initialParent.workspace ? initialParent.parent : null
  initial = false
  try {
    if (!id) return
    const docs = await api.listDocs(id)
    if (!active) return
    folders.value = docs
    if (parent.value && (!docs.some(doc => doc.id === parent.value) || excluded.value.has(parent.value))) parent.value = null
    let ancestor = parent.value
    const value = new Set<number>()
    while (ancestor && !value.has(ancestor)) { value.add(ancestor); ancestor = docs.find(doc => doc.id === ancestor)?.parentId || null }
    expanded.value = value
  } catch (failure) { if (active) locationError.value = failure instanceof Error ? failure.message : '无法读取目标位置' }
  finally { if (active) loading.value = false }
}, { immediate: true })
async function submit() {
  if (!allowed.value) return
  busy.value = true; error.value = ''
  try {
    const doc = moving.value
      ? await api.transferDoc(props.source.id, workspace.value, parent.value)
      : await api.copyDoc(props.source.id, workspace.value, parent.value, title.value.trim(), includeChildren.value)
    emit('completed', doc, props.mode, count.value)
  } catch (failure) { error.value = failure instanceof Error ? failure.message : '操作失败，请重试' }
  finally { busy.value = false }
}
onMounted(loadInfo)
</script>

<template>
  <ModalShell class="document-transfer-modal" :title="moving ? '移动文档' : '复制文档'" :subtitle="source.title" :width="560" @close="!busy && emit('close')" @keydown.esc.stop.prevent="!busy && emit('close')">
    <form class="transfer-form" @submit.prevent="submit">
      <label v-if="!moving" class="transfer-field">副本名称<input v-model="title" :disabled="busy" maxlength="200" aria-label="副本名称" /></label>
      <label class="transfer-field">目标空间
        <select v-model.number="workspace" :disabled="busy" aria-label="目标空间">
          <optgroup v-for="group in [{ key: 'PERSONAL', label: '个人空间' }, { key: 'TEAM', label: '团队空间' }]" :key="group.key" :label="group.label">
            <option v-for="space in spaces.filter(space => space.type === group.key)" :key="space.id" :value="space.id"
              :disabled="moving && space.id !== source.workspaceId && info && !info.canMoveAcrossSpaces">{{ space.name }}{{ space.kind === 'KB' ? ' · 知识库' : '' }}</option>
          </optgroup>
        </select>
      </label>
      <div class="transfer-location">
        <div class="transfer-search"><AppIcon name="search" :size="17" /><input v-model="query" :disabled="busy || loading" placeholder="搜索目标位置" aria-label="搜索目标位置" /></div>
        <button type="button" class="transfer-root" :class="{ chosen: parent === null }" :disabled="busy || loading" @click="parent = null"><AppIcon :name="targetSpace?.type === 'TEAM' ? 'users' : 'home'" :size="18" /><span>{{ targetSpace?.name || '未选择空间' }}</span><small>根目录</small><AppIcon v-if="parent === null" name="check" :size="16" /></button>
        <div class="transfer-tree" role="tree" aria-label="目标文档位置" :aria-busy="loading">
          <p v-if="loading" class="transfer-empty">正在读取目录…</p>
          <div v-for="row in ordered" :key="row.doc.id" class="transfer-tree-row" :class="{ chosen: parent === row.doc.id, excluded: excluded.has(row.doc.id) }"
            role="treeitem" :aria-level="row.depth + 1" :aria-selected="parent === row.doc.id" :aria-expanded="row.children ? expanded.has(row.doc.id) : undefined" :aria-disabled="excluded.has(row.doc.id)">
            <span class="transfer-indent" :style="{ width: Math.min(row.depth, 8) * 18 + 'px' }" />
            <button v-if="row.children" type="button" class="transfer-expand" :aria-label="(expanded.has(row.doc.id) ? '收起 ' : '展开 ') + row.doc.title" :disabled="busy" @click="toggle(row.doc.id)"><AppIcon :name="expanded.has(row.doc.id) ? 'down' : 'chevron'" :size="14" /></button>
            <span v-else class="transfer-expand" />
            <button type="button" class="transfer-folder" :disabled="busy || excluded.has(row.doc.id)" :title="row.path" @click="parent = row.doc.id"><AppIcon name="document" :size="17" /><span>{{ row.doc.title }}</span><AppIcon v-if="parent === row.doc.id" name="check" :size="16" /></button>
          </div>
          <p v-if="!loading && !ordered.length" class="transfer-empty">{{ query ? '没有匹配的位置' : '此空间暂无文档，可放在根目录' }}</p>
        </div>
      </div>
      <p class="transfer-path">目标：{{ destinationPath || '请选择可编辑的空间' }}</p>
      <label v-if="!moving && info?.canCopyChildren && childCount" class="transfer-checkbox"><input v-model="includeChildren" type="checkbox" :disabled="busy" />同时复制全部子文档（{{ childCount }} 篇）</label>
      <p v-if="moving && childCount" class="transfer-note">将同时移动全部 {{ childCount }} 篇子文档，保留原有层级。</p>
      <p v-if="!moving" class="transfer-note">复制正文、格式、图片、附件和画板。副本独立保存，不带原文档的历史记录与评论。</p>
      <p v-if="moving && cross" class="transfer-note">移动后按目标空间成员权限访问，原空间成员权限不再继承；文档单独分享保持不变。</p>
      <p v-if="moving && info && !info.canMove" class="transfer-note">移动目录需要源空间的编辑权限；也可使用复制文档创建副本。</p>
      <p v-else-if="moving && info && !info.canMoveAcrossSpaces" class="transfer-note">跨空间移动需要当前文档及全部子文档的管理权限。</p>
      <p v-if="!spaces.length" class="transfer-error" role="alert">暂无可编辑的个人或团队空间。</p>
      <p v-if="infoError || locationError || error" class="transfer-error" role="alert">{{ infoError || locationError || error }} <button v-if="(infoError || locationError) && !busy" type="button" @click="infoError ? loadInfo() : retryLocation++">重试</button></p>
      <div class="transfer-footer"><span>{{ info ? `共 ${count} 篇文档` : '正在读取文档…' }}</span><button type="button" :disabled="busy" @click="emit('close')">取消</button><button type="submit" class="primary" :disabled="!allowed">{{ busy ? (moving ? '正在移动…' : '正在复制…') : (moving ? '移动到此处' : '复制到此处') }}</button></div>
    </form>
  </ModalShell>
</template>

<style scoped>
.document-transfer-modal { z-index: 600; }
.transfer-form { display: grid; gap: 14px; font-size: 14px; }
.transfer-field { display: grid; gap: 7px; color: #646a73; }
.transfer-field input,.transfer-field select { width: 100%; height: 38px; border: 1px solid #dfe2e7; border-radius: 6px; padding: 0 10px; background: #fff; color: #1f2329; font: inherit; }
.transfer-location { border: 1px solid #dfe2e7; border-radius: 8px; overflow: hidden; }
.transfer-search { display: flex; align-items: center; gap: 8px; margin: 10px; border: 1px solid #e5e6eb; border-radius: 5px; padding: 0 9px; color: #8f959e; }
.transfer-search input { border: 0; outline: 0; width: 100%; min-width: 0; height: 34px; background: none; font: inherit; }
.transfer-root { display: flex; align-items: center; gap: 9px; width: 100%; min-height: 40px; padding: 7px 14px; border: 0; background: none; font: inherit; color: #1f2329; text-align: left; cursor: pointer; }
.transfer-root span { flex: 1; }.transfer-root small { color: #8f959e; font-size: 12px; }
.transfer-tree { height: 220px; overflow-y: auto; padding: 5px 8px; border-top: 1px solid #f0f1f3; }
.transfer-tree-row { display: flex; align-items: center; min-height: 36px; border-radius: 4px; }.transfer-tree-row:hover,.transfer-root:hover { background: #f5f6f8; }
.chosen,.transfer-root.chosen { background: #edf2ff; color: #3370ff; }
.transfer-indent { flex-shrink: 0; }.transfer-expand { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 30px; flex: 0 0 24px; padding: 0; border: 0; background: none; color: #8f959e; cursor: pointer; }
.transfer-folder { min-width: 0; flex: 1; border: 0; background: none; color: inherit; display: flex; align-items: center; gap: 8px; min-height: 36px; padding: 3px 8px 3px 0; font: inherit; text-align: left; cursor: pointer; }
.transfer-folder > span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }.transfer-folder > svg { flex-shrink: 0; }
.excluded .transfer-folder { color: #b5bac4; cursor: not-allowed; }
.transfer-empty { text-align: center; padding: 25px 10px; color: #8f959e; }
.transfer-path,.transfer-note { margin: 0; font-size: 12px; line-height: 1.7; color: #8f959e; overflow-wrap: anywhere; }.transfer-path { color: #646a73; }
.transfer-checkbox { display: flex; align-items: center; gap: 7px; }.transfer-checkbox input { accent-color: #3370ff; }
.transfer-error { margin: 0; color: #d83931; font-size: 13px; }.transfer-error button { font: inherit; border: 0; background: none; color: #3370ff; cursor: pointer; }
.transfer-footer { display: flex; align-items: center; gap: 8px; padding-top: 8px; border-top: 1px solid #eceef1; }.transfer-footer > span { flex: 1; color: #8f959e; font-size: 12px; }
.transfer-footer button { height: 36px; border: 1px solid #dfe2e7; border-radius: 6px; background: #fff; padding: 0 14px; color: #414750; font: inherit; cursor: pointer; }.transfer-footer .primary { background: #3370ff; border-color: #3370ff; color: #fff; }.transfer-footer button:disabled { opacity: .5; cursor: not-allowed; }
@media(max-width: 600px) { .transfer-tree { height: min(220px, 28dvh); }.transfer-footer button { padding: 0 10px; }.transfer-form { gap: 12px; } }
</style>
