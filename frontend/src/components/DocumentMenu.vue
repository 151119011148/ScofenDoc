<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { announceMenu, listenForOtherMenus } from '../editorMenus'
import AppIcon from './AppIcon.vue'

export type DocumentAction = 'focus' | 'outline' | 'find' | 'favorite' | 'attachments' | 'comments' | 'child' | 'copy' | 'template'
  | 'toolbar' | 'move' | 'word' | 'markdown' | 'pdf' | 'versions' | 'share' | 'members' | 'info'
export type PageWidth = 'narrow' | 'standard' | 'wide' | 'full'
const props = defineProps<{
  favorite: boolean; template: boolean; canManage: boolean; canEdit: boolean; canCreate: boolean
  isTeam: boolean; busy: boolean; exportReady: boolean; attachmentCount: number
  toolbarVisible: boolean; pageWidth: PageWidth; focused: boolean; outlineCollapsed: boolean
}>()
const emit = defineEmits<{ (e: 'action', action: DocumentAction): void; (e: 'width', width: PageWidth): void; (e: 'open'): void }>()
const root = ref<HTMLElement>()
const trigger = ref<HTMLButtonElement>()
const owner = {}
let stopMenus = () => {}
const open = ref(false)
const submenu = ref('')
const widths: { key: PageWidth; label: string; hint: string }[] = [
  { key: 'standard', label: '默认', hint: '820 px' },
  { key: 'wide', label: '较宽', hint: '1200 px' },
  { key: 'full', label: '全宽', hint: '适应窗口' },
]
function close(restoreFocus = false) {
  open.value = false
  submenu.value = ''
  if (restoreFocus) trigger.value?.focus()
}
function action(value: DocumentAction) { close(true); emit('action', value) }
function width(value: PageWidth) { close(true); emit('width', value) }
async function showSubmenu(value: string, focus = false) {
  submenu.value = value
  if (focus) { await nextTick(); root.value?.querySelector<HTMLButtonElement>('.document-submenu button:not(:disabled)')?.focus() }
}
async function toggle(focus = false) {
  if (open.value && !focus) { close(); return }
  announceMenu(owner)
  emit('open')
  open.value = true
  if (focus) { await nextTick(); root.value?.querySelector<HTMLButtonElement>('.document-menu-popup button')?.focus() }
}
function outside(event: PointerEvent) { if (!root.value?.contains(event.target as Node)) close() }
function keydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && open.value) { event.preventDefault(); event.stopPropagation(); close(true); return }
  const target = event.target as HTMLElement
  const menu = target.closest<HTMLElement>('[role="menu"]')
  if (!menu) return
  if (event.key === 'ArrowLeft' && menu.classList.contains('document-submenu')) {
    event.preventDefault()
    const parent = submenu.value
    submenu.value = ''
    root.value?.querySelector<HTMLButtonElement>(`[data-submenu="${parent}"]`)?.focus()
  }
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  const buttons = Array.from(menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
    .filter(button => button.closest('[role="menu"]') === menu)
  const index = buttons.indexOf(target as HTMLButtonElement)
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
    : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
  buttons[next]?.focus()
}
onMounted(() => { document.addEventListener('pointerdown', outside, true); stopMenus = listenForOtherMenus(owner, close) })
onBeforeUnmount(() => { document.removeEventListener('pointerdown', outside, true); stopMenus() })
</script>

<template>
  <div ref="root" class="document-menu" @keydown="keydown">
    <button ref="trigger" type="button" class="icon-button doc-menu-trigger" title="更多操作" aria-label="更多操作"
      aria-haspopup="menu" :aria-expanded="open" @click="toggle()" @keydown.down.prevent="toggle(true)">
      <AppIcon name="more" />
    </button>
    <div v-if="open" class="document-menu-popup" role="menu" aria-label="文档操作">
      <div class="document-menu-group">
        <div class="document-submenu-parent">
          <button type="button" role="menuitem" data-submenu="width" aria-haspopup="menu" :aria-expanded="submenu === 'width'"
            @mouseenter="showSubmenu('width')" @click="showSubmenu('width', true)" @keydown.right.prevent="showSubmenu('width', true)">
            <AppIcon name="width" /><span>页宽设置</span><AppIcon name="chevron" :size="15" />
          </button>
          <div v-if="submenu === 'width'" class="document-submenu" role="menu" aria-label="页宽设置">
            <button v-for="item in widths" :key="item.key" type="button" role="menuitemradio" :aria-checked="pageWidth === item.key" @click="width(item.key)">
              <AppIcon :name="pageWidth === item.key ? 'check' : 'width'" :size="18" /><span>{{ item.label }}</span><small>{{ item.hint }}</small>
            </button>
          </div>
        </div>
        <button type="button" role="menuitem" @mouseenter="submenu = ''" @click="action('focus')"><AppIcon name="focus" /><span>{{ focused ? '退出专注模式' : '专注模式' }}</span><kbd v-if="focused">Esc</kbd></button>
        <button type="button" role="menuitem" @mouseenter="submenu = ''" @click="action('outline')"><AppIcon name="sidebar" /><span>{{ outlineCollapsed ? '展开文档大纲' : '收起文档大纲' }}</span></button>
        <button v-if="canEdit" type="button" role="menuitemcheckbox" :aria-checked="toolbarVisible" @mouseenter="submenu = ''" @click="action('toolbar')"><AppIcon name="edit" /><span>{{ toolbarVisible ? '隐藏格式工具栏' : '显示格式工具栏' }}</span></button>
        <button type="button" role="menuitem" @mouseenter="submenu = ''" @click="action('find')"><AppIcon name="search" /><span>查找和替换</span><kbd>Ctrl F</kbd></button>
      </div>
      <div class="document-menu-group" @mouseenter="submenu = ''">
        <button type="button" role="menuitemcheckbox" :aria-checked="favorite" :disabled="busy" @click="action('favorite')"><AppIcon name="star" /><span>{{ favorite ? '取消收藏' : '添加到收藏' }}</span><AppIcon v-if="favorite" name="check" :size="16" /></button>
        <button type="button" role="menuitem" @click="action('attachments')"><AppIcon name="attachment" /><span>文档附件</span><small v-if="attachmentCount">{{ attachmentCount }}</small></button>
        <button type="button" role="menuitem" @click="action('comments')"><AppIcon name="comment" /><span>文档评论</span></button>
        <button v-if="canCreate" type="button" role="menuitem" @click="action('child')"><AppIcon name="plus" /><span>新建子文档</span></button>
        <button v-if="canManage" type="button" role="menuitem" :disabled="busy" @click="action('template')"><AppIcon name="template" /><span>{{ template ? '移出空间模板' : '保存为空间模板' }}</span></button>
        <button type="button" role="menuitem" @click="action('copy')"><AppIcon name="copy" /><span>创建副本</span></button>
        <button v-if="canEdit" type="button" role="menuitem" @click="action('move')"><AppIcon name="move" /><span>移动到</span></button>
      </div>
      <div class="document-menu-group">
        <div class="document-submenu-parent">
          <button type="button" role="menuitem" data-submenu="download" aria-haspopup="menu" :aria-expanded="submenu === 'download'"
            @mouseenter="showSubmenu('download')" @click="showSubmenu('download', true)" @keydown.right.prevent="showSubmenu('download', true)">
            <AppIcon name="download" /><span>下载为</span><AppIcon name="chevron" :size="15" />
          </button>
          <div v-if="submenu === 'download'" class="document-submenu" role="menu" aria-label="下载格式">
            <button type="button" role="menuitem" :disabled="busy || !exportReady" @click="action('word')"><span class="format-icon word">W</span><span>Word 文档</span><small>.docx</small></button>
            <button type="button" role="menuitem" :disabled="busy || !exportReady" @click="action('pdf')"><AppIcon name="print" /><span>PDF 文档</span><small>打印保存</small></button>
            <button type="button" role="menuitem" :disabled="busy || !exportReady" @click="action('markdown')"><span class="format-icon markdown">M</span><span>Markdown</span><small>.md</small></button>
          </div>
        </div>
        <button type="button" role="menuitem" :disabled="busy || !exportReady" @mouseenter="submenu = ''" @click="action('pdf')"><AppIcon name="print" /><span>打印 / 保存 PDF</span></button>
      </div>
      <div class="document-menu-group" @mouseenter="submenu = ''">
        <button v-if="canEdit" type="button" role="menuitem" @click="action('versions')"><AppIcon name="history" /><span>历史记录</span></button>
        <button type="button" role="menuitem" @click="action('share')"><AppIcon name="users" /><span>分享与协作权限</span></button>
        <button v-if="isTeam" type="button" role="menuitem" @click="action('members')"><AppIcon name="users" /><span>空间成员</span></button>
        <button type="button" role="menuitem" @click="action('info')"><AppIcon name="info" /><span>文档信息</span></button>
      </div>
    </div>
  </div>
</template>
