<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { User, Workspace } from '../api'
import { announceMenu, listenForOtherMenus } from '../editorMenus'
import AppIcon from './AppIcon.vue'

/**
 * 最左侧导航栏（对齐飞书文档的左侧栏）。
 *
 * 结构化分成两段：
 *   上段固定 —— 主页 / 文档库 / 知识库 三个入口，永远可见；
 *   下段滚动 —— 当前分类下的空间列表，当前空间再往下挂它的文档树。
 *
 * 这样即使某棵树的章节多到几十条，也不会把「知识库」顶出屏幕。
 * 文档树本身由 App 通过 #tree 插槽塞进来，本组件不关心树的实现。
 */
type NavKey = 'home' | 'docs' | 'kb'

const props = defineProps<{
  active: NavKey
  user: User
  /** 搜索框内容（受控，App 持有真实状态，便于跨组件清空） */
  search: string
  /** 全部空间，组件内部按 kind 分组 */
  spaces: Workspace[]
  currentSpaceId: number | null
  collapsed: boolean
  /** 移动端抽屉模式：收起按钮变成关闭，不再做「折叠成窄条」 */
  drawer?: boolean
  unreadNotices?: number
}>()

const emit = defineEmits<{
  (e: 'navigate', target: NavKey): void
  (e: 'shared'): void
  (e: 'notifications'): void
  (e: 'select-space', space: Workspace): void
  (e: 'new-space', kind: 'DOC' | 'KB'): void
  (e: 'open-members', space: Workspace): void
  (e: 'toggle-collapse'): void
  (e: 'search', value: string): void
  (e: 'change-password'): void
  (e: 'admin-users'): void
  (e: 'logout'): void
}>()

const searchEl = ref<HTMLInputElement>()
const rail = ref<HTMLElement>()
const menuOwner = {}
let stopMenus = () => {}
function closeAllPopovers() { rail.value?.querySelectorAll('details[open]').forEach(details => details.removeAttribute('open')) }
function onMenuToggle(event: Event) { if (event.target instanceof HTMLDetailsElement && event.target.open) announceMenu(menuOwner) }
function onMenuEscape(event: KeyboardEvent) { if (event.key === 'Escape') closeAllPopovers() }
function closePopovers(event: Event) {
  rail.value?.querySelectorAll('details[open]').forEach(details => {
    if (!details.contains(event.target as Node)) details.removeAttribute('open')
  })
}
onMounted(() => {
  stopMenus = listenForOtherMenus(menuOwner, closeAllPopovers)
  document.addEventListener('pointerdown', closePopovers, true)
  document.addEventListener('focusin', closePopovers)
  document.addEventListener('keydown', onMenuEscape)
  rail.value?.addEventListener('toggle', onMenuToggle, true)
})
onBeforeUnmount(() => {
  stopMenus()
  document.removeEventListener('pointerdown', closePopovers, true)
  document.removeEventListener('focusin', closePopovers)
  document.removeEventListener('keydown', onMenuEscape)
  rail.value?.removeEventListener('toggle', onMenuToggle, true)
})

/** 供 App 在按下 Ctrl+K 时把焦点丢进搜索框 */
defineExpose({ focusSearch: () => searchEl.value?.focus() })

const docSpaces = computed(() => props.spaces.filter((w) => w.kind === 'DOC'))
const kbSpaces = computed(() => props.spaces.filter((w) => w.kind === 'KB'))

const NAV_ITEMS = computed(() => [
  { key: 'home' as const, label: '主页', icon: 'home', count: 0, kind: null as null | 'DOC' | 'KB' },
  { key: 'docs' as const, label: '文档库', icon: 'library', count: docSpaces.value.length, kind: 'DOC' as const },
  { key: 'kb' as const, label: '知识库', icon: 'knowledge', count: kbSpaces.value.length, kind: 'KB' as const },
])

/**
 * 下段展示哪个分类的空间：主页时沿用「上次所在分类」，
 * 否则一回到主页侧栏就整块空掉，再点文档库又是另一套内容，来回闪。
 */
const shownKind = computed<'DOC' | 'KB'>(() => (props.active === 'kb' ? 'KB' : 'DOC'))
const shownLabel = computed(() => (shownKind.value === 'KB' ? '知识库' : '文档库'))
const shownSpaces = computed(() => (shownKind.value === 'KB' ? kbSpaces.value : docSpaces.value))
</script>

<template>
  <aside ref="rail" class="nav-rail" :class="{ collapsed: props.collapsed }">
    <div class="nav-brand">
      <span class="nav-logo"><AppIcon name="document" :size="26" /></span>
      <span class="nav-brand-name">ScofenDoc <small>云文档</small></span>
      <button
        class="nav-collapse"
        :title="props.drawer ? '关闭菜单' : props.collapsed ? '展开侧边栏' : '收起侧边栏'"
        @click="emit('toggle-collapse')"
      >
        <AppIcon :name="props.drawer ? 'close' : props.collapsed ? 'expand' : 'sidebar'" :size="18" />
      </button>
    </div>

    <div v-show="!props.collapsed" class="nav-search">
      <AppIcon class="nav-search-icon" name="search" :size="17" />
      <input
        ref="searchEl"
        :value="props.search"
        placeholder="搜索标题 / 正文"
        @input="emit('search', ($event.target as HTMLInputElement).value)"
        @keyup.esc="emit('search', '')"
      />
      <kbd v-if="!props.search" class="nav-kbd">Ctrl K</kbd>
      <button v-else class="nav-search-clear" title="清空" @click="emit('search', '')">✕</button>
    </div>

    <!-- 上段：三个入口固定，不随文档树滚动 -->
    <nav class="nav-menu">
      <button
        v-for="item in NAV_ITEMS"
        :key="item.key"
        :class="['nav-item', { on: props.active === item.key }]"
        :title="props.collapsed ? item.label : undefined"
        @click="emit('navigate', item.key)"
      >
        <AppIcon class="nav-item-icon" :name="item.icon" :size="19" />
        <span class="nav-item-label">{{ item.label }}</span>
        <span v-if="item.count" class="nav-count">{{ item.count }}</span>
        <!-- 按钮里不能再放按钮（HTML 不合法），这里用 span 承担点击 -->
        <span
          v-if="item.kind && !props.collapsed"
          class="nav-plus"
          role="button"
          :title="`新建${item.label}`"
          @click.stop="emit('new-space', item.kind)"
        >
          ＋
        </span>
      </button>
      <button class="nav-item" title="分享给我的文档" @click="emit('shared')">
        <AppIcon class="nav-item-icon" name="shared" :size="19" />
        <span class="nav-item-label">分享给我</span>
      </button>
      <button class="nav-item" type="button" title="消息" @click="emit('notifications')">
        <AppIcon class="nav-item-icon" name="bell" :size="19" />
        <span class="nav-item-label">消息</span>
        <span v-if="unreadNotices" class="nav-count">{{ unreadNotices }}</span>
      </button>
    </nav>

    <!-- 下段：空间列表 + 当前空间的文档树 -->
    <div v-show="!props.collapsed" class="nav-scroll">
      <div v-if="shownSpaces.length === 0" class="nav-empty">还没有{{ shownLabel }}</div>

      <div
        v-for="w in shownSpaces"
        :key="w.id"
        class="nav-space"
        :class="{ 'has-tree': w.id === props.currentSpaceId }"
      >
        <div
          class="space-item"
          :class="{ active: w.id === props.currentSpaceId }"
          @click="emit('select-space', w)"
        >
          <span class="space-icon"><AppIcon :name="w.type === 'PERSONAL' ? 'library' : 'users'" :size="17" /></span>
          <span class="space-name">{{ w.name }}</span>

          <!-- 共享空间：直接露出人数，点进去管成员 -->
          <button
            v-if="w.type === 'TEAM'"
            class="space-members"
            :title="w.role === 'OWNER' ? '管理成员' : '查看成员'"
            @click.stop="emit('open-members', w)"
          >
            {{ w.memberCount }}
          </button>
          <span v-if="w.role === 'VIEWER'" class="space-role">只读</span>
        </div>

        <!-- 只给当前空间挂文档树：同时展开多个空间的树会挤成一团 -->
        <div v-if="w.id === props.currentSpaceId" class="nav-tree">
          <slot name="tree" />
        </div>
      </div>
    </div>

    <div class="nav-foot">
      <div class="nav-user">
        <span class="nav-avatar" :style="{ background: props.user.color }">
          {{ props.user.displayName.slice(0, 1) }}
        </span>
        <span class="nav-user-name">
          {{ props.user.displayName }}
          <em v-if="props.user.admin">管理员</em>
        </span>
        <details class="nav-account">
          <summary title="账号设置" aria-label="账号设置"><AppIcon name="more" :size="19" /></summary>
          <div class="nav-account-menu">
            <button v-if="props.user.admin" type="button" @click="emit('admin-users')">账号管理</button>
            <button type="button" @click="emit('change-password')">修改密码</button>
            <button type="button" @click="emit('logout')">退出登录</button>
          </div>
        </details>
      </div>
    </div>
  </aside>
</template>
