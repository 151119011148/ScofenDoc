<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import ModalShell from './ModalShell.vue'
import { api, type Doc, type DocShareRole, type DocSharing, type ShareCandidate } from '../api'

const props = defineProps<{ doc: Doc }>()
const emit = defineEmits<{ close: [] }>()

const roles: { value: DocShareRole; label: string }[] = [
  { value: 'VIEWER', label: '可阅读' },
  { value: 'EDITOR', label: '可编辑' },
  { value: 'MANAGER', label: '可管理' },
]
const ready = ref(false)
const canManage = ref(false)
const settings = ref<DocSharing>()
const busy = ref(false)
const error = ref('')
const notice = ref('')
const search = ref('')
const searching = ref(false)
const searchError = ref('')
const results = ref<ShareCandidate[]>([])
const selected = ref<ShareCandidate>()
const role = ref<DocShareRole>('VIEWER')
const hours = ref(168)
const password = ref('')
const newLink = ref('')
const documentLink = computed(() => {
  const url = new URL(location.pathname, location.origin)
  url.searchParams.set('shared', String(props.doc.id))
  return url.href
})
const documentLinkInput = ref<HTMLInputElement>()
const inviteLinkInput = ref<HTMLInputElement>()

async function run(action: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  notice.value = ''
  try {
    await action()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '操作失败，请重试'
  } finally {
    busy.value = false
  }
}

async function load() {
  const permissions = await api.docPermissions(props.doc.id)
  canManage.value = permissions.canManage
  ready.value = true
  if (permissions.canManage) settings.value = await api.docSharing(props.doc.id)
}
onMounted(() => run(load))

watch(search, (value, _previous, cleanup) => {
  const query = value.trim()
  const request = new AbortController()
  results.value = []
  searchError.value = ''
  searching.value = !!query
  if (!query) return
  const timer = window.setTimeout(async () => {
    try {
      const matches = await api.collaboratorCandidates(props.doc.id, query, request.signal)
      if (!request.signal.aborted) results.value = matches
    } catch (e) {
      if (!request.signal.aborted) searchError.value = e instanceof Error ? e.message : '无法查找账号'
    } finally {
      if (!request.signal.aborted) searching.value = false
    }
  }, 200)
  cleanup(() => { window.clearTimeout(timer); request.abort() })
})

function choose(candidate: ShareCandidate) {
  selected.value = candidate
  search.value = ''
}

function invite() {
  const candidate = selected.value
  if (!candidate) return
  return run(async () => {
    await api.grantDoc(props.doc.id, candidate.username, role.value)
    selected.value = undefined
    settings.value = await api.docSharing(props.doc.id)
    notice.value = '协作者权限已保存'
  })
}

async function changeRole(member: DocSharing['collaborators'][number], event: Event) {
  const select = event.target as HTMLSelectElement
  const nextRole = select.value as DocShareRole
  await run(async () => {
    await api.grantDoc(props.doc.id, member.username, nextRole)
    member.role = nextRole
    notice.value = '协作者权限已更新'
  })
  // The browser edits the select before the request; reset it after a rejected save.
  select.value = member.role
}

async function remove(userId: number) {
  await run(async () => {
    await api.revokeDoc(props.doc.id, userId)
    settings.value = await api.docSharing(props.doc.id)
    notice.value = '已移除协作者'
  })
}

async function createLink() {
  const { token } = await api.createDocLink(props.doc.id, hours.value, password.value)
  const url = new URL(location.pathname, location.origin)
  url.hash = new URLSearchParams({ share: token }).toString()
  newLink.value = url.href
  password.value = ''
  settings.value = await api.docSharing(props.doc.id)
  await nextTick()
  inviteLinkInput.value?.focus()
  inviteLinkInput.value?.select()
}

async function revokeLink(id: number) {
  await run(async () => {
    await api.revokeDocLink(props.doc.id, id)
    newLink.value = ''
    settings.value = await api.docSharing(props.doc.id)
    notice.value = '链接已撤销'
  })
}

async function copyLink(input: HTMLInputElement | undefined) {
  if (!input) return
  input.focus()
  input.select()
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(input.value)
      notice.value = '链接已复制'
      return
    }
  } catch { /* Use the selected field to copy on deployments without clipboard access. */ }
  let copied = false
  try { copied = document.execCommand('copy') } catch { /* The selected text is ready to copy manually. */ }
  notice.value = copied ? '链接已复制' : '链接已选中，请手动复制'
}

function expiryText(value: string) {
  const expires = new Date(value)
  return expires.getTime() <= Date.now() ? '已过期' : `${expires.toLocaleString()} 到期`
}
</script>

<template>
  <ModalShell title="分享文档" :subtitle="doc.title" :width="560" @close="emit('close')">
    <div class="share-panel">
      <p v-if="error" class="share-error" role="alert">{{ error }}</p>
      <p v-if="notice" class="share-notice" role="status">{{ notice }}</p>
      <p v-if="!ready && busy" role="status">正在检查分享权限…</p>

      <section v-if="ready">
        <h4>文档链接</h4>
        <p>已有权限的人可通过此链接打开文档。</p>
        <div class="share-row">
          <input ref="documentLinkInput" :value="documentLink" aria-label="文档链接" readonly @focus="($event.target as HTMLInputElement).select()" />
          <button type="button" class="primary" @click="copyLink(documentLinkInput)">复制文档链接</button>
        </div>
      </section>

      <section v-if="canManage">
        <h4>邀请协作者</h4>
        <p>单篇授权和空间权限同时生效，取较高的权限。</p>
        <form class="share-row" @submit.prevent="invite">
          <div v-if="selected" class="selected-user share-row">
            <span>{{ selected.displayName }} <small>@{{ selected.username }}</small></span>
            <button type="button" :disabled="busy" aria-label="清除所选账号" @click="selected = undefined">×</button>
          </div>
          <input v-else v-model="search" maxlength="64" placeholder="搜索空间成员，或输入完整账号" aria-label="搜索协作者" :disabled="busy" />
          <select v-model="role" aria-label="邀请权限" :disabled="busy">
            <option v-for="option in roles" :key="option.value" :value="option.value">{{ option.label }}</option>
          </select>
          <button type="submit" :disabled="busy || !selected">添加</button>
        </form>
        <div v-if="search.trim()" class="share-results">
          <p v-if="searching" role="status">正在查找…</p>
          <p v-else-if="searchError" class="share-error" role="alert">{{ searchError }}</p>
          <p v-else-if="!results.length">没有找到匹配账号。</p>
          <button v-for="candidate in results" :key="candidate.userId" type="button" :disabled="busy" @click="choose(candidate)">
            {{ candidate.displayName }} <small>@{{ candidate.username }}</small>
          </button>
        </div>
        <ul v-if="settings?.collaborators.length" class="share-list" aria-label="已添加的协作者">
          <li v-for="member in settings.collaborators" :key="member.userId" class="share-row">
            <div class="share-person"><strong>{{ member.displayName }}</strong><small>@{{ member.username }}</small></div>
            <select :value="member.role" :aria-label="`${member.displayName}的权限`" :disabled="busy" @change="changeRole(member, $event)">
              <option v-for="option in roles" :key="option.value" :value="option.value">{{ option.label }}</option>
            </select>
            <button type="button" :disabled="busy" @click="remove(member.userId)">移除</button>
          </li>
        </ul>
        <p v-else-if="settings">暂无单独授权的协作者。</p>
      </section>

      <section v-if="canManage">
        <h4>只读邀请链接</h4>
        <p>收到链接的人登录后可阅读此文档。可设置密码和有效期，也可随时撤销。</p>
        <form class="share-row" @submit.prevent="run(createLink)">
          <label class="expiry">有效小时 <input v-model.number="hours" aria-label="链接有效小时" type="number" min="1" max="720" required /></label>
          <input v-model="password" type="password" placeholder="可选密码" aria-label="链接密码" autocomplete="new-password" />
          <button type="submit" :disabled="busy">生成链接</button>
        </form>
        <div v-if="newLink" class="share-row share-generated">
          <input ref="inviteLinkInput" :value="newLink" aria-label="本次生成的只读邀请链接" readonly @focus="($event.target as HTMLInputElement).select()" />
          <button type="button" class="primary" @click="copyLink(inviteLinkInput)">复制邀请链接</button>
        </div>
        <p v-if="newLink">离开面板前请保存此链接。</p>
        <ul v-if="settings?.links.length" class="share-list" aria-label="已生成的邀请链接">
          <li v-for="link in settings.links" :key="link.id" class="share-row">
            <span>{{ expiryText(link.expiresAt) }}{{ link.passwordRequired ? ' · 有密码' : '' }}</span>
            <button type="button" :disabled="busy" @click="revokeLink(link.id)">撤销</button>
          </li>
        </ul>
      </section>
    </div>
  </ModalShell>
</template>

<style scoped>
.share-panel { display: grid; gap: 14px; }
section + section { border-top: 1px solid var(--line); padding-top: 14px; }
h4 { margin: 0 0 8px; font-size: 14px; }
p { margin: 0 0 8px; font-size: 13px; color: var(--text-2); overflow-wrap: anywhere; }
.share-row { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; }
.share-row > input, .selected-user, .share-person, li > span { flex: 1 1 150px; min-width: 0; }
input, select, button { min-height: 33px; border: 1px solid var(--line); border-radius: 6px; padding: 4px 8px; background: var(--panel, #fff); color: var(--text); }
button { cursor: pointer; }
button:disabled { cursor: default; opacity: .55; }
button.primary { background: var(--brand); border-color: var(--brand); color: white; }
.share-list { display: grid; gap: 6px; list-style: none; padding: 0; margin: 8px 0 0; }
.share-list li { padding: 5px 0; }
.share-results { display: grid; gap: 4px; padding-top: 6px; }
.share-results button { text-align: left; overflow-wrap: anywhere; }
.share-person { display: grid; overflow-wrap: anywhere; }
.selected-user { padding: 2px 4px; }
.selected-user span { overflow-wrap: anywhere; }
small { color: var(--text-2); margin-inline-start: 3px; }
.expiry { font-size: 13px; }
.expiry input { width: 64px; }
.share-generated { margin-top: 8px; }
.share-error { color: #bf2828; }
.share-notice { color: var(--brand); }
</style>
