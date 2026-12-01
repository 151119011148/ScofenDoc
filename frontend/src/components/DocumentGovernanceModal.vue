<script setup lang="ts">
import { onMounted, ref } from 'vue'
import ModalShell from './ModalShell.vue'
import DocumentPreview from './DocumentPreview.vue'
import { api, type DocVersion, type SharedDoc, type TrashEntry } from '../api'

export type GovernanceMode = 'versions' | 'trash' | 'shared' | 'redeem'

const props = defineProps<{
  mode: GovernanceMode
  docId?: number
  workspaceId?: number
  canManage?: boolean
  linkToken?: string
}>()
const emit = defineEmits<{
  close: []
  open: [id: number]
  changed: [id: number]
}>()

const titles = { versions: '版本历史', trash: '空间回收站', shared: '分享给我的文档', redeem: '打开分享文档' }
const labels = { VIEWER: '可阅读', EDITOR: '可编辑', MANAGER: '可管理', OWNER: '所有者' }
const versions = ref<DocVersion[]>([])
const trash = ref<TrashEntry[]>([])
const shared = ref<SharedDoc[]>([])
const password = ref('')
const snapshotName = ref('')
const selected = ref<DocVersion>()
const preview = ref<Awaited<ReturnType<typeof api.previewVersion>>>()
const comparison = ref<{ before: string; after: string }>()
const error = ref('')
const busy = ref(false)

async function run(action: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await action()
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    busy.value = false
  }
}

async function load() {
  if (props.mode === 'versions') versions.value = await api.docVersions(props.docId!)
  if (props.mode === 'trash') trash.value = await api.trash(props.workspaceId!)
  if (props.mode === 'shared') shared.value = await api.sharedDocs()
}

async function redeem() {
  const { id } = await api.redeemDocLink(props.linkToken!, password.value)
  emit('open', id)
}

async function inspect(version: DocVersion) {
  selected.value = undefined
  preview.value = undefined
  comparison.value = undefined
  preview.value = await api.previewVersion(props.docId!, version.id)
  selected.value = version
}

async function comparePrevious() {
  if (!selected.value || !preview.value) return
  const previous = versions.value[versions.value.findIndex(v => v.id === selected.value?.id) + 1]
  if (!previous) return
  const old = (await api.previewVersion(props.docId!, previous.id)).text
  const current = preview.value.text
  let prefix = 0
  while (prefix < Math.min(old.length, current.length) && old[prefix] === current[prefix]) prefix++
  let oldEnd = old.length
  let currentEnd = current.length
  while (oldEnd > prefix && currentEnd > prefix && old[oldEnd - 1] === current[currentEnd - 1]) {
    oldEnd--
    currentEnd--
  }
  comparison.value = { before: old.slice(prefix, oldEnd), after: current.slice(prefix, currentEnd) }
}

function restoreVersion() {
  if (!selected.value || !window.confirm('恢复此版本？当前内容将保留为历史版本。')) return
  const version = selected.value.id
  void run(async () => {
    await api.restoreVersion(props.docId!, version)
    emit('changed', props.docId!)
    emit('close')
  })
}

function trashAction(entry: TrashEntry, purge: boolean) {
  if (purge && !entry.cleanupPending && !window.confirm('永久删除此文档及同批删除的子文档？此操作无法撤销。')) return
  void run(async () => {
    if (purge) await api.purgeDoc(entry.id)
    else {
      await api.restoreDoc(entry.id)
      emit('changed', entry.id)
    }
    await load()
  })
}

function date(value: string) { return new Date(value).toLocaleString() }
onMounted(() => run(load))
</script>

<template>
  <ModalShell :title="titles[mode]" :width="640" @close="emit('close')">
    <div class="governance">
      <p v-if="error" class="governance-error" role="alert">{{ error }}</p>

      <form v-if="mode === 'redeem'" @submit.prevent="run(redeem)">
        <input v-model="password" type="password" placeholder="链接密码（如有）" aria-label="链接密码" />
        <button :disabled="busy">打开文档</button>
      </form>

      <template v-else-if="mode === 'versions'">
        <form @submit.prevent="run(async () => { await api.snapshotDoc(docId!, snapshotName); snapshotName = ''; await load() })">
          <input v-model="snapshotName" placeholder="版本名称" aria-label="版本名称" maxlength="120" required />
          <button :disabled="busy">保存当前版本</button>
        </form>
        <p v-if="!busy && !versions.length">还没有版本。</p>
        <div v-for="version in versions" :key="version.id" class="governance-row">
          <span>{{ version.name }} · {{ date(version.createdAt) }}<template v-if="version.actorName"> · {{ version.actorName }}</template></span>
          <button :disabled="busy" @click="run(() => inspect(version))">预览</button>
        </div>
        <div v-if="selected && preview">
          <h4>{{ selected.name }} · 正文预览</h4>
          <DocumentPreview v-if="preview.state" :key="selected.id" :doc-id="docId!" :version="selected.id" :state="preview.state" />
          <pre v-else>{{ preview.text || '此版本没有可预览的文字。' }}</pre>
          <p v-if="preview.truncated && !preview.state">纯文本预览已截断。</p>
          <button v-if="versions[versions.findIndex(v => v.id === selected?.id) + 1]" type="button" :disabled="busy" @click="run(comparePrevious)">与上一条比较文字</button>
          <section v-if="comparison" class="version-diff">
            <template v-if="comparison.before || comparison.after">
              <h5>上一条中的内容</h5><pre v-if="comparison.before"><del>{{ comparison.before }}</del></pre>
              <h5>所选版本中的内容</h5><pre v-if="comparison.after"><ins>{{ comparison.after }}</ins></pre>
            </template>
            <p v-else>这两条记录的正文文字相同。</p>
          </section>
          <button v-if="canManage" :disabled="busy" @click="restoreVersion">恢复此版本</button>
        </div>
      </template>

      <template v-else-if="mode === 'trash'">
        <p v-if="!busy && !trash.length">回收站为空。</p>
        <div v-for="entry in trash" :key="entry.id" class="governance-row">
          <span>{{ entry.title }} · {{ date(entry.deletedAt) }}</span>
          <button v-if="!entry.cleanupPending" :disabled="busy" @click="trashAction(entry, false)">恢复</button>
          <button v-if="canManage" :disabled="busy" @click="trashAction(entry, true)">
            {{ entry.cleanupPending ? '重试清理' : '永久删除' }}
          </button>
        </div>
      </template>

      <template v-else>
        <p v-if="!busy && !shared.length">还没有直接分享给你的文档。</p>
        <div v-for="item in shared" :key="item.id" class="governance-row">
          <span>{{ item.title }} · {{ labels[item.role] }}</span>
          <button @click="emit('open', item.id)">打开</button>
        </div>
      </template>
    </div>
  </ModalShell>
</template>

<style scoped>
.governance { display: grid; gap: 10px; max-height: 65vh; overflow: auto; }
.governance form, .governance-row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.governance-row { justify-content: space-between; }
.governance-row span { flex: 1 1 180px; overflow-wrap: anywhere; }
.governance input { max-width: 100%; }
.governance pre { white-space: pre-wrap; max-height: 20rem; overflow: auto; }
.governance-error { color: #bf2828; }
.version-diff del { background: #fee2e2; }
.version-diff ins { background: #dcfce7; text-decoration: none; }
</style>
