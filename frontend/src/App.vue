<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import CollabEditor from './components/CollabEditor.vue'
import DocTree from './components/DocTree.vue'
import OutlinePanel from './components/OutlinePanel.vue'
import LoginView from './components/LoginView.vue'
import NavRail from './components/NavRail.vue'
import HomeView from './components/HomeView.vue'
import SearchView from './components/SearchView.vue'
import AdminUsersModal from './components/AdminUsersModal.vue'
import ChangePasswordModal from './components/ChangePasswordModal.vue'
import CreateSpaceModal from './components/CreateSpaceModal.vue'
import MembersModal from './components/MembersModal.vue'
import FindReplacePanel from './components/FindReplacePanel.vue'
import DocumentGovernanceModal, { type GovernanceMode } from './components/DocumentGovernanceModal.vue'
import DocumentShareModal from './components/DocumentShareModal.vue'
import DocumentAttachments from './components/DocumentAttachments.vue'
import DocumentTransferModal from './components/DocumentTransferModal.vue'
import DocumentWorkflowModal from './components/DocumentWorkflowModal.vue'
import ModalShell from './components/ModalShell.vue'
import AppIcon from './components/AppIcon.vue'
import DocumentMenu, { type DocumentAction, type PageWidth } from './components/DocumentMenu.vue'
import { downloadDocument, exportMarkdown, importMarkdown, printDocument } from './documentFiles'
import type { Editor } from '@tiptap/core'
import {
  api,
  clearSession,
  loadSession,
  setUnauthorizedHandler,
  type Doc,
  type DocHit,
  type SearchOptions,
  type CommentNotice,
  type DocPermissions,
  type Session,
  type Workspace,
} from './api'
import { clearUndo, pushUndo, redoOnce, undoOnce, undoState } from './undo'
import { stickyTopGap } from './stickyGap'

/* ---------- 会话 ---------- */
const session = ref<Session | null>(loadSession())
const loading = ref(false)
const error = ref('')

/* token 过期 / 失效时由 api 层回调，直接退回登录页 */
setUnauthorizedHandler(() => {
  session.value = null
  resetState()
})

/* ---------- 业务状态 ---------- */
const workspaces = ref<Workspace[]>([])
const currentSpaceId = ref<number | null>(null)
const docs = ref<Doc[]>([])
const currentDocId = ref<number | null>(null)
const titleDraft = ref('')
const moving = ref(false)

/** 协同 token：每次切文档重新申请，只对当前这篇有效 */
const collabToken = ref('')
const collabKeyOfToken = ref('')
const collabWrite = ref(false)
const collabDenied = ref(false)
const docPermissions = ref<DocPermissions | null>(null)
const sharedMode = ref(false)
const shareToken = ref(new URLSearchParams(location.hash.slice(1)).get('share') || '')
const governance = ref<GovernanceMode>()
const shareTarget = ref<Doc>()
const showAttachments = ref(false)
const showComments = ref(false)
const focusThread = ref('')
const workflow = ref<'copy' | 'move' | 'templates' | 'import'>()
const workflowSource = ref<Doc>()
const favorite = ref(false)
const isTemplate = ref(false)
const activityScope = ref<'recent' | 'favorites'>('recent')
const searchOptions = ref<SearchOptions>({})
const notices = ref<CommentNotice[]>([])
const notificationOpen = ref(false)
const unreadNotices = computed(() => notices.value.filter(notice => !notice.read).length)
const pendingImport = ref<{ id: number; file: File; busy: boolean }>()
const editorSyncedId = ref<number | null>(null)
const workflowBusy = ref(false)
const libraryDetails = ref<HTMLDetailsElement>()
const titleInput = ref<HTMLTextAreaElement>()
const readingMode = ref(false)
const focusMode = ref(false)
const showDocInfo = ref(false)
const pageWidth = ref<PageWidth>('standard')
const formatToolbar = ref(true)
const collabStatus = ref({ connected: false, peers: 0, error: '' })
const wordExport = ref<{ id: number; state: 'busy' | 'done' | 'error'; message: string }>()
const wordDownload = shallowRef<{ id: number; title: string; blob: Blob }>()
let noticesTimer: number | undefined
let searchGeneration = 0
let activityGeneration = 0
const attachmentRevisions = ref<Record<number, number>>({})
let collabRequest = 0
let lastAccessRefresh = 0
let lastAccessDoc: number | null = null

/* 弹窗 */
const showCreateSpace = ref(false)
const showMembers = ref(false)
const showChangePwd = ref(false)
const showAdminUsers = ref(false)

/* 侧边栏折叠 */
const sidebarCollapsed = ref(false)

/* ---------- 导航 / 视图 ---------- */

/**
 * 三个产品入口：主页、文档库、知识库。
 * 文档库与知识库的差别只在 space.kind（入口归组），底层仍是同一套空间/文档/权限模型。
 */
type NavKey = 'home' | 'docs' | 'kb'
/** home=主页，doc=文档编辑，search=搜索结果 */
type View = 'home' | 'doc' | 'search'

const view = ref<View>('home')
const searchQuery = ref('')
const searchResults = ref<DocHit[]>([])
const recentDocs = ref<DocHit[]>([])
const hitsLoading = ref(false)
/** 新建空间弹窗默认落在哪个分类：从知识库入口点进来就是 KB */
const spaceKindDraft = ref<'DOC' | 'KB'>('DOC')
let searchTimer: number | undefined

const docSpaces = computed(() => workspaces.value.filter((w) => w.kind === 'DOC'))
const kbSpaces = computed(() => workspaces.value.filter((w) => w.kind === 'KB'))

/** 当前所在分类：主页时按当前空间的分类归属，避免高亮跳来跳去 */
const nav = computed<NavKey>(() => {
  if (view.value === 'home') return 'home'
  return currentSpace.value?.kind === 'KB' ? 'kb' : 'docs'
})

/** 中间栏展示的空间列表：跟着导航分类走 */
const visibleSpaces = computed(() => (nav.value === 'kb' ? kbSpaces.value : docSpaces.value))

const emptySpaceHint = computed(() =>
  nav.value === 'kb' ? '还没有知识库，点右上角「＋」新建一个' : '还没有文档库，点右上角「＋」新建一个',
)

/* ---------- 分栏宽度（可拖拽，记住上次的） ---------- */

const SIDEBAR_MIN = 200
const SIDEBAR_MAX = 560
const SIDEBAR_DEFAULT = 280
const SIDEBAR_KEY = 'scofendoc.sidebarWidth'

const sidebarWidth = ref(Number(localStorage.getItem(SIDEBAR_KEY)) || SIDEBAR_DEFAULT)
const resizing = ref(false)

/** 导航栏实例，用于 Ctrl+K 把焦点丢进搜索框 */
const navRailEl = ref<{ focusSearch: () => void }>()

const sidebarStyle = computed(() =>
  sidebarCollapsed.value
    ? undefined
    : { width: `${sidebarWidth.value}px`, flexBasis: `${sidebarWidth.value}px` },
)

/**
 * 拖动目录树右边界调整宽度。
 * mousemove/mouseup 挂在 window 上而不是元素上：鼠标一快就会拖出元素范围，
 * 只在元素上监听会「拖着拖着断掉」。
 */
function startResize(e: MouseEvent) {
  if (sidebarCollapsed.value) return
  e.preventDefault()
  resizing.value = true
  const startX = e.clientX
  const startW = sidebarWidth.value
  const prevCursor = document.body.style.cursor
  const prevSelect = document.body.style.userSelect
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'

  const onMove = (ev: MouseEvent) => {
    const next = startW + ev.clientX - startX
    sidebarWidth.value = Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, next))
  }
  const onUp = () => {
    resizing.value = false
    document.body.style.cursor = prevCursor
    document.body.style.userSelect = prevSelect
    window.removeEventListener('mousemove', onMove)
    window.removeEventListener('mouseup', onUp)
    localStorage.setItem(SIDEBAR_KEY, String(sidebarWidth.value))
  }
  window.addEventListener('mousemove', onMove)
  window.addEventListener('mouseup', onUp)
}

/** 双击分隔条复位 */
function resetSidebarWidth() {
  sidebarWidth.value = SIDEBAR_DEFAULT
  localStorage.setItem(SIDEBAR_KEY, String(SIDEBAR_DEFAULT))
}

/* 大纲面板：需要拿到正文编辑器实例与滚动容器（.main），标题变化时重扫 */
const mainScroller = ref<HTMLElement | null>(null)
const outlineEditor = shallowRef<Editor | null>(null)
const outlineRefresh = ref(0)
/** 全文查找替换面板：只在文档视图、编辑器就绪时可用 */
const findOpen = ref(false)

function onEditorReady(ed: unknown) {
  outlineEditor.value = (ed as unknown as Editor) ?? null
  // 正文是 Yjs 协同、Tiptap 渲染，Vue 无法感知其标题变化；挂一个轻量 observer
  const dom = (ed as Editor | null)?.view?.dom
  if (dom) {
    const mo = new MutationObserver(() => {
      outlineRefresh.value++
    })
    // attributes 只盯标题编号/折叠这两个属性：编号开关是纯属性变化，
    // 不监听 childList 感知不到；全开 attributes 又会被协同光标等高频 class 刷屏
    mo.observe(dom, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['data-number', 'data-fold', 'data-numbered'],
    })
  }
}

const currentDoc = computed(() => docs.value.find((d) => d.id === currentDocId.value) ?? null)
const currentSpace = computed(() => workspaces.value.find((w) => w.id === currentSpaceId.value) ?? null)

/* ---------- 站内跳转：链接 → 切文档 → 滚到锚点 ---------- */

/**
 * 待定位的锚点文字。
 *
 * Markdown 里的 `#g-语言细节与常用工具（散篇）` 这类锚点，在导出 HTML 时是加在
 * 「整段加粗」上的 id，正文进 Yjs 后并没有 id 属性。所以这里不做 id 查找，
 * 而是按**文字**匹配落点：去掉生成器的 g- 前缀和标点空白后做包含比较。
 * 好处是文档被改写、标题前后加字都不影响跳转。
 */
const pendingAnchor = ref('')
const pendingBlock = ref<{ docId: number; id: string } | null>(null)
function scrollToBlock(docId: number, id: string, tries = 0) {
  if (currentDocId.value !== docId || pendingBlock.value?.id !== id) return
  const target = outlineEditor.value?.view.dom.querySelector<HTMLElement>(`[data-block-id="${id}"]`)
  if (target) {
    target.scrollIntoView({ block: 'center' })
    target.classList.add('linked-block')
    window.setTimeout(() => target.classList.remove('linked-block'), 2500)
  } else if (tries < 20) window.setTimeout(() => scrollToBlock(docId, id, tries + 1), 150)
}

function normAnchor(s: string) {
  return s
    .replace(/^g-/, '')
    .replace(/[\s\u00a0]/g, '')
    .replace(/[·：:，,。.、；;！!？?（）()【】\[\]「」“”"'’‘—\-_/\\|*`~#]/g, '')
}

/** 按文字找落点：标题优先，其次「整段加粗」的分组行 */
function findAnchorNode(dom: HTMLElement, want: string): HTMLElement | null {
  const heads = Array.from(dom.querySelectorAll('h1,h2,h3,h4,h5,h6')) as HTMLElement[]
  const byHead = heads.find((h) => normAnchor(h.textContent || '').includes(want))
  if (byHead) return byHead
  // 分组锚点落在「整段加粗」的段落上，用等值匹配避免命中正文里顺带提到的那一句
  const blocks = Array.from(dom.querySelectorAll('p,li')) as HTMLElement[]
  return (
    blocks.find((b) => normAnchor(b.textContent || '') === want) ??
    blocks.find((b) => {
      const t = normAnchor(b.textContent || '')
      return t.includes(want) && t.length <= want.length + 12
    }) ??
    null
  )
}

/** 高亮落点：协同同步会重渲染节点，class 会掉，所以隔一会儿补一次 */
function markAnchor(want: string, rounds = 3) {
  const dom = outlineEditor.value?.view?.dom ?? null
  if (!dom) return
  const node = findAnchorNode(dom, want)
  if (!node) return
  node.classList.add('anchor-hit')
  setTimeout(() => node.classList.remove('anchor-hit'), 3400)
  if (rounds > 1) setTimeout(() => markAnchor(want, rounds - 1), 1200)
}

/**
 * 二次对齐。
 * 正文里有 mermaid 图、表格，渲染完成会明显改变高度：一次性算好的位置在
 * 图渲染完之后就偏了。这里在图/表格陆续渲染完的时间窗里再校几次，偏差大才动。
 */
function alignAnchor(want: string, rounds = 4) {
  const scroller = mainScroller.value
  const dom = outlineEditor.value?.view?.dom ?? null
  if (!scroller || !dom) return
  const node = findAnchorNode(dom, want)
  if (node) {
    // 落点要避开吸顶格式栏：和 scrollToAnchor 用同一个基准
    const gap = stickyTopGap(scroller)
    const delta = node.getBoundingClientRect().top - scroller.getBoundingClientRect().top - gap
    if (Math.abs(delta) > 40) scroller.scrollTo({ top: Math.max(0, scroller.scrollTop + delta), behavior: 'auto' })
  }
  if (rounds > 1) setTimeout(() => alignAnchor(want, rounds - 1), 700)
}

/** 滚动到锚点；协同正文是异步到达的，没命中就重试（最多约 5 秒） */
function scrollToAnchor(anchor: string, tries = 0) {
  const want = normAnchor(anchor)
  if (!want) return
  const scroller = mainScroller.value
  const dom = outlineEditor.value?.view?.dom ?? null
  if (scroller && dom) {
    const hit = findAnchorNode(dom, want)
    if (hit) {
      const top = scroller.scrollTop + hit.getBoundingClientRect().top - scroller.getBoundingClientRect().top - stickyTopGap(scroller)
      scroller.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
      markAnchor(want)
      alignAnchor(want)
      return
    }
  }
  if (tries < 25) setTimeout(() => scrollToAnchor(anchor, tries + 1), 200)
}

/**
 * 编辑器里点了站内链接。
 * spaceId 与当前不同就先切空间，再按 docId 选文档；同空间直接选，不整页刷新。
 */
async function onNavigate(payload: { spaceId: number; docId: number; anchor: string; block?: string }) {
  const anchor = payload.anchor || ''
  view.value = 'doc'
  searchQuery.value = ''
  searchResults.value = []
  closeNav()

  if (payload.spaceId && payload.spaceId !== currentSpaceId.value
      && workspaces.value.some(space => space.id === payload.spaceId)) {
    sharedMode.value = false
    currentSpaceId.value = payload.spaceId
    currentDocId.value = payload.docId > 0 ? payload.docId : null
    collabToken.value = ''
    collabKeyOfToken.value = ''
    clearUndo()
    await loadDocs(payload.spaceId, payload.docId || null)
  } else if (payload.docId > 0 && payload.docId !== currentDocId.value) {
    const target = docs.value.find((d) => d.id === payload.docId)
    if (target) selectDoc(target)
    else if (currentSpaceId.value) await loadDocs(currentSpaceId.value, payload.docId)
  }

  // 链接上的 space 标错、或干脆没带（有些老文档只写了 ?doc=）：
  // 按 docId 反查真实空间再切一次，别静默停在当前空间的根文档
  if (payload.docId > 0 && !docs.value.some((d) => d.id === payload.docId)) {
    if (!await switchToDocSpace(payload.docId)) await openSharedDoc(payload.docId)
  }

  // selectDoc 会清掉锚点（用户手动选文档时不该带着旧锚点），所以放在它之后设置
  pendingAnchor.value = anchor
  pendingBlock.value = payload.block && /^[a-f0-9]{32}$/.test(payload.block) ? { docId: payload.docId || currentDocId.value!, id: payload.block } : null
  syncUrl()
  if (pendingBlock.value) scrollToBlock(pendingBlock.value.docId, pendingBlock.value.id)
  if (anchor) scrollToAnchor(anchor)
}

/* ---------- 移动端：左栏改为滑出抽屉 ---------- */

/**
 * 768px 以下走手机布局：左栏不再是常驻分栏，而是从左侧滑出的抽屉。
 * 用 matchMedia 而非纯 CSS，是因为「什么时候关抽屉」需要 JS 参与
 * （选完空间/文档、切导航、点遮罩都要关）。
 */
const isMobile = ref(false)
const compactLayout = ref(window.innerWidth <= 1180)
function updateCompactLayout() { compactLayout.value = window.innerWidth <= 1180 }
onMounted(() => window.addEventListener('resize', updateCompactLayout))
onBeforeUnmount(() => window.removeEventListener('resize', updateCompactLayout))
const navOpen = ref(false)
/**
 * 手机上的大纲面板是否展开（桌面忽略）。
 * 桌面是常驻左中栏；手机宽度放不下，改成顶栏「目录」按钮唤起的底部面板，
 * 点条目 / 点遮罩 / 再点按钮收起。
 */
const outlineOpen = ref(false)
let viewportMq: MediaQueryList | undefined

function syncViewport(e?: MediaQueryListEvent) {
  isMobile.value = e ? e.matches : !!viewportMq?.matches
  // 回到桌面宽度时收掉抽屉与大纲面板，避免下次变窄时莫名其妙是开着的
  if (!isMobile.value) {
    navOpen.value = false
    outlineOpen.value = false
  }
}

/** 手机上没有「折叠成窄条」这回事，永远是完整抽屉 */
const railCollapsed = computed(() => sidebarCollapsed.value && !isMobile.value)

/**
 * 文档树：手机抽屉拉开、或侧栏从窄条展开时，让它重新把当前文档指出来。
 * 树一直在 DOM 里（抽屉是靠 transform 藏起来的），滚过的位置会保留，
 * 不主动定位的话拉开来可能正好停在不相关的一段。
 */
const docTreeEl = ref<{ reveal: (id?: number | null, expandAncestors?: boolean) => void } | null>(null)
const docTreeStorageKey = computed(() => `scofendoc.doc-tree.collapsed.${session.value?.user.id}.${currentSpaceId.value}`)
const docsForTree = computed(() => docs.value.filter(doc => doc.workspaceId === currentSpaceId.value))
const restoringTreeDocId = ref<number | null>(null)
watch([navOpen, railCollapsed], ([open, collapsed], [, wasCollapsed]) => {
  if (!open && !(wasCollapsed && !collapsed)) return
  nextTick(() => docTreeEl.value?.reveal(undefined, false))
})

/** 手机顶栏标题：优先当前文档（带章节号），其次空间名 */
const mobileTitle = computed(() => {
  const doc = currentDoc.value
  if (doc) return `${doc.number ? doc.number + ' ' : ''}${doc.title}`
  return currentSpace.value?.name || 'scofenDoc'
})

function closeNav() {
  if (isMobile.value) {
    navOpen.value = false
    // 切文档/切空间后，旧的纲面板不该还挂着（内容已经换了）
    outlineOpen.value = false
  }
}

function onToggleCollapse() {
  if (isMobile.value) navOpen.value = false
  else sidebarCollapsed.value = !sidebarCollapsed.value
}

/** 抽屉/大纲面板打开时锁住背景滚动，否则手指滑的是背后的正文 */
watch([navOpen, outlineOpen], ([n, o]) => {
  document.body.style.overflow = n || o ? 'hidden' : ''
})

/* ---------- 中间栏：文章大纲（宽度可拖） ---------- */

const OUTLINE_MIN = 170
const OUTLINE_MAX = 420
const OUTLINE_DEFAULT = 240
const OUTLINE_KEY = 'scofendoc.outlineWidth'

const outlineWidth = ref(Number(localStorage.getItem(OUTLINE_KEY)) || OUTLINE_DEFAULT)
const outlineCollapsed = ref(false)
const outlineResizing = ref(false)

/** 只有打开某篇文档时才需要大纲；主页/搜索/空态都不占这一栏 */
const hasOutline = computed(() => view.value === 'doc' && !!currentDoc.value)

const outlineStyle = computed(() =>
  outlineCollapsed.value
    ? { width: '32px', flexBasis: '32px' }
    : { width: `${outlineWidth.value}px`, flexBasis: `${outlineWidth.value}px` },
)

function startOutlineResize(e: MouseEvent) {
  if (outlineCollapsed.value) return
  e.preventDefault()
  outlineResizing.value = true
  const startX = e.clientX
  const startW = outlineWidth.value
  const prevCursor = document.body.style.cursor
  const prevSelect = document.body.style.userSelect
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'

  const onMove = (ev: MouseEvent) => {
    const next = startW + ev.clientX - startX
    outlineWidth.value = Math.min(OUTLINE_MAX, Math.max(OUTLINE_MIN, next))
  }
  const onUp = () => {
    outlineResizing.value = false
    document.body.style.cursor = prevCursor
    document.body.style.userSelect = prevSelect
    window.removeEventListener('mousemove', onMove)
    window.removeEventListener('mouseup', onUp)
    localStorage.setItem(OUTLINE_KEY, String(outlineWidth.value))
  }
  window.addEventListener('mousemove', onMove)
  window.addEventListener('mouseup', onUp)
}

function resetOutlineWidth() {
  outlineWidth.value = OUTLINE_DEFAULT
  localStorage.setItem(OUTLINE_KEY, String(OUTLINE_DEFAULT))
}

/**
 * 权限来自「我在这个空间里的角色」：
 *   VIEWER 只能看 —— 隐藏所有写入口、编辑器设为只读、禁用拖拽；
 *   OWNER / EDITOR 可写；只有 OWNER 能管成员。
 * 前端只做体验层的收敛，真正的拦截在后端 Service 层。
 */
const canWrite = computed(() => currentSpace.value?.role === 'OWNER' || currentSpace.value?.role === 'EDITOR')
const canEditDoc = computed(() => collabReady.value && collabWrite.value)
const isTeam = computed(() => currentSpace.value?.type === 'TEAM')

const collabReady = computed(
  () => !!currentDoc.value && collabKeyOfToken.value === currentDoc.value.collabKey && !!collabToken.value,
)

/** 面包屑：从当前文档一路向上找到根，体现父子层级 */
const breadcrumb = computed(() => {
  const path: Doc[] = []
  let node = currentDoc.value
  const byId = new Map(docs.value.map((d) => [d.id, d]))
  let guard = 0
  while (node && guard++ < 50) {
    path.unshift(node)
    node = node.parentId !== null ? byId.get(node.parentId) ?? null : null
  }
  return path
})

function resetState() {
  ++collabRequest
  governance.value = undefined
  shareTarget.value = undefined
  showAttachments.value = false
  showComments.value = false
  focusThread.value = ''
  notices.value = []
  notificationOpen.value = false
  workflow.value = undefined
  pendingImport.value = undefined
  editorSyncedId.value = null
  wordExport.value = undefined
  wordDownload.value = undefined
  readingMode.value = false
  focusMode.value = false
  showDocInfo.value = false
  searchOptions.value = {}
  ++searchGeneration
  ++activityGeneration
  attachmentRevisions.value = {}
  sharedMode.value = false
  workspaces.value = []
  docs.value = []
  currentSpaceId.value = null
  currentDocId.value = null
  titleDraft.value = ''
  collabToken.value = ''
  collabKeyOfToken.value = ''
  // 撤销栈里存的是上个空间的文档 id，跨空间没有任何意义
  clearUndo()
}

/* ---------- 数据加载 ---------- */
async function loadWorkspaces() {
  workspaces.value = await api.listWorkspaces()
  if (workspaces.value.length === 0) {
    currentSpaceId.value = null
    return
  }
  const fromUrl = Number(new URLSearchParams(location.search).get('space'))
  const exists = workspaces.value.some((w) => w.id === fromUrl)
  // 被移出当前空间后，原 id 会失效，这里回落到「当前分类下的第一个空间」
  const stillHasCurrent = workspaces.value.some((w) => w.id === currentSpaceId.value)
  if (!stillHasCurrent) {
    const wantKind = nav.value === 'kb' ? 'KB' : 'DOC'
    const fallback = workspaces.value.find((w) => w.kind === wantKind) ?? workspaces.value[0]
    currentSpaceId.value = exists ? fromUrl : fallback.id
  }
}

async function loadDocs(spaceId: number, preferDocId?: number | null) {
  docs.value = await api.listDocs(spaceId)
  const fromUrl = Number(new URLSearchParams(location.search).get('doc'))
  const candidates = [preferDocId, fromUrl, currentDocId.value]
  let next: Doc | undefined
  for (const c of candidates) {
    if (c && docs.value.some((d) => d.id === c)) {
      next = docs.value.find((d) => d.id === c)
      break
    }
  }
  // 优先选根文档，避免一进来就停在某个深层子文档
  currentDocId.value = next?.id ?? docs.value.find((d) => d.parentId === null)?.id ?? null
  titleDraft.value = currentDoc.value?.title ?? ''
  syncUrl()
  // 搜索结果 / 主页最近文档也带派生编号，树结构变了要一起刷新
  void refreshHits()
}

/**
 * 分享链接里可能只带 doc id，或带的 space 并不是这篇文档真正的空间
 * （链接被转发、或自己先切到别的空间再粘链接）。
 * 这时按 doc id 反查它所属空间：在自己的空间列表里就跟着切过去；
 * 查不到（已删除 / 无权访问）就返回 null，交给上层走原有回落，
 * 不要因为一条坏链接把人甩到别的空间去。
 */
async function resolveDocSpace(docId: number): Promise<number | null> {
  try {
    const d = await api.getDoc(docId)
    return workspaces.value.some((w) => w.id === d.workspaceId) ? d.workspaceId : null
  } catch {
    return null
  }
}

/**
 * 当前空间里没有这篇文档（链接只带了 doc id，或 space 参数是错的）时，
 * 反查它真正的空间并切过去，返回是否真的切了。
 * 切空间要连带清掉协同 token 与撤销栈 —— 它们都绑定在上一个空间的文档上。
 */
async function switchToDocSpace(docId: number): Promise<boolean> {
  const spaceId = await resolveDocSpace(docId)
  if (!spaceId || spaceId === currentSpaceId.value) return false
  sharedMode.value = false
  currentSpaceId.value = spaceId
  currentDocId.value = null
  collabToken.value = ''
  collabKeyOfToken.value = ''
  clearUndo()
  await loadDocs(spaceId, docId)
  return true
}

/**
 * 列表里的编号同样是派生的：新建、拖动、删除、撤销之后重拉一次，
 * 免得搜索页/主页还挂着上一次算出来的旧号。
 */
async function refreshHits() {
  if (view.value === 'home') {
    loadRecent()
    return
  }
  if (view.value !== 'search') return
  const kw = searchQuery.value.trim()
  if (!kw) return
  try {
    const generation = searchGeneration
    const res = await api.searchDocs(kw, 30, searchOptions.value)
    if (searchQuery.value.trim() === kw && generation === searchGeneration) searchResults.value = res
  } catch (e) {
    showError(e)
  }
}

/* ---------- URL 同步（可分享、可刷新） ---------- */
function syncUrl() {
  const params = new URLSearchParams()
  if (sharedMode.value && currentDocId.value && view.value === 'doc') params.set('shared', String(currentDocId.value))
  if (currentSpaceId.value) params.set('space', String(currentSpaceId.value))
  // 主页不带 doc 参数：否则刷新一下就又跳回某篇文档，回不到主页
  if (!sharedMode.value && currentDocId.value && view.value !== 'home') params.set('doc', String(currentDocId.value))
  // 锚点只在「从别处跳进来」时带上，方便把定位结果整条链接发出去
  if (pendingAnchor.value && view.value !== 'home') params.set('h', pendingAnchor.value)
  if (view.value === 'doc' && pendingBlock.value?.docId === currentDocId.value) params.set('block', pendingBlock.value.id)
  const qs = params.toString()
  const hash = shareToken.value ? `#${new URLSearchParams({ share: shareToken.value })}` : ''
  history.replaceState(null, '', location.pathname + (qs ? `?${qs}` : '') + hash)
}

/* ---------- 协同 token ---------- */
async function ensureCollabToken(doc: Doc | null) {
  if (doc && collabKeyOfToken.value === doc.collabKey && collabToken.value) return
  const request = ++collabRequest
  collabToken.value = ''
  collabKeyOfToken.value = ''
  collabWrite.value = false
  collabDenied.value = false
  docPermissions.value = null
  if (!doc) return
  try {
    const [res, permissions] = await Promise.all([api.collabToken(doc.id), api.docPermissions(doc.id)])
    if (request !== collabRequest || currentDoc.value?.collabKey !== doc.collabKey) return
    collabToken.value = res.token
    collabKeyOfToken.value = doc.collabKey
    docPermissions.value = permissions
  } catch (e) {
    if (request === collabRequest) {
      collabDenied.value = true
      showError(e)
    }
  }
}

async function refreshCurrentDoc() {
  const id = currentDocId.value
  const request = ++collabRequest
  collabToken.value = ''
  collabKeyOfToken.value = ''
  collabWrite.value = false
  docPermissions.value = null
  collabDenied.value = false
  if (!id) return
  try {
    const doc = await api.getDoc(id)
    if (request !== collabRequest || currentDocId.value !== id) return
    docs.value = docs.value.map(item => item.id === id ? doc : item)
  } catch (e) {
    if (request === collabRequest) {
      collabDenied.value = true
      showError(e)
    }
  }
}

function onCollabAccessLost() {
  collabWrite.value = false
  if (governance.value === 'versions') governance.value = undefined
  if (shareTarget.value?.id === currentDocId.value) shareTarget.value = undefined
  showAttachments.value = false
  showComments.value = false
  editorSyncedId.value = null
  const now = Date.now()
  if (lastAccessDoc === currentDocId.value && now - lastAccessRefresh < 5000) {
    collabToken.value = ''
    collabDenied.value = true
    docPermissions.value = null
    return
  }
  lastAccessDoc = currentDocId.value
  lastAccessRefresh = now
  void refreshCurrentDoc()
}

async function openSharedDoc(id: number) {
  try {
    const doc = await api.getDoc(id)
    shareToken.value = ''
    governance.value = undefined
    sharedMode.value = true
    currentSpaceId.value = null
    docs.value = [doc]
    clearUndo()
    selectDoc(doc)
  } catch (e) {
    showError(e)
  }
}

async function onGovernanceChanged(id: number) {
  if (governance.value === 'trash') {
    if (currentSpaceId.value) await loadDocs(currentSpaceId.value, id).catch(showError)
  } else if (currentDocId.value === id) await refreshCurrentDoc()
}

function openDocumentShare(doc: Doc) {
  closeNav()
  shareTarget.value = doc
}

function updateAttachmentCount(id: number, count: number) {
  const doc = docs.value.find(item => item.id === id)
  if (doc && doc.attachmentCount !== count) doc.attachmentCount = count
}

function onAttachmentsUploaded(id: number, count: number) {
  const doc = docs.value.find(item => item.id === id)
  if (doc) updateAttachmentCount(id, (doc.attachmentCount ?? 0) + count)
  attachmentRevisions.value[id] = (attachmentRevisions.value[id] ?? 0) + 1
}

function onAttachmentsRemoved(id: number) {
  const doc = docs.value.find(item => item.id === id)
  if (doc) updateAttachmentCount(id, Math.max(0, (doc.attachmentCount ?? 0) - 1))
  attachmentRevisions.value[id] = (attachmentRevisions.value[id] ?? 0) + 1
}

async function refreshNotices() {
  const user = session.value?.user.id
  if (!user) return
  try {
    const list = await api.notices()
    if (user === session.value?.user.id) notices.value = list
  } catch { /* The notification list can be retried without blocking work. */ }
}

async function openNotice(notice: CommentNotice) {
  try {
    const doc = await api.getDoc(notice.docId)
    await api.readNotice(notice.id)
    notificationOpen.value = false
    if (currentDocId.value !== doc.id || view.value !== 'doc') {
      if (!await switchToDocSpace(doc.id)) {
        const row = docs.value.find(item => item.id === doc.id)
        if (row) selectDoc(row)
        else await openSharedDoc(doc.id)
      } else {
        selectDoc(docs.value.find(item => item.id === doc.id) ?? doc)
      }
    }
    await nextTick()
    if (currentDocId.value === doc.id) {
      focusThread.value = ''
      await nextTick()
      focusThread.value = notice.threadId
      showComments.value = true
    }
    void refreshNotices()
  } catch (e) {
    showError(e)
    void refreshNotices()
  }
}

async function toggleFavorite() {
  const id = currentDocId.value
  if (!id || workflowBusy.value) return
  workflowBusy.value = true
  try {
    const result = await api.setFavorite(id, !favorite.value)
    if (currentDocId.value === id) favorite.value = result.favorite
  } catch (e) { showError(e) }
  finally { workflowBusy.value = false }
}

async function toggleTemplate() {
  const id = currentDocId.value
  if (!id || workflowBusy.value) return
  const enabled = !isTemplate.value
  workflowBusy.value = true
  try {
    await api.setTemplate(id, enabled)
    if (currentDocId.value === id) isTemplate.value = enabled
    flash(enabled ? '已加入空间模板' : '已从空间模板移除')
  } catch (e) { showError(e) }
  finally { workflowBusy.value = false }
}

function openWorkflow(mode: NonNullable<typeof workflow.value>, source?: Doc) {
  closeNav()
  workflowSource.value = source
  workflow.value = mode
}

async function onTransferCompleted(doc: Doc, mode: 'copy' | 'move', count: number) {
  workflow.value = undefined
  if (mode === 'move') clearUndo()
  try {
    await openHit({ ...doc, workspaceName: '', snippet: null })
    flash(`${mode === 'copy' ? '已复制' : '已移动'} ${count} 篇文档`)
  } catch (error) { showError(error) }
}

async function onWorkflowCreated(doc: Doc, file?: File) {
  workflow.value = undefined
  if (file) pendingImport.value = { id: doc.id, file, busy: false }
  try { await openHit({ ...doc, workspaceName: '', snippet: null }) }
  catch (e) { showError(e) }
}

async function onEditorSynced(id: number, editor: Editor) {
  if (id !== currentDocId.value) return
  editorSyncedId.value = id
  if (pendingBlock.value?.docId === id) { await nextTick(); scrollToBlock(id, pendingBlock.value.id) }
  const job = pendingImport.value
  if (!job || job.id !== id || job.busy) return
  await nextTick()
  if (!editor.isEditable || editor.isDestroyed || currentDocId.value !== id || job.busy) return
  job.busy = true
  try {
    await importMarkdown(job.file, editor, id, false)
    if (pendingImport.value === job) pendingImport.value = undefined
    flash('Markdown 已导入')
  } catch (e) { showError(e) }
  finally { job.busy = false }
}

// Authentication and initial Yjs sync can arrive in either order. Resume an import
// once both permissions and the synced editor are ready, without requiring a retry click.
watch([canEditDoc, editorSyncedId], ([editable, id]) => {
  const job = pendingImport.value
  const editor = outlineEditor.value
  if (editable && job && !job.busy && job.id === id && editor && !editor.isDestroyed) void onEditorSynced(id!, editor)
})

async function exportFile(format: 'markdown' | 'pdf' | 'word') {
  const doc = currentDoc.value
  const editor = outlineEditor.value
  const exportSession = session.value
  if (!doc || !editor || editorSyncedId.value !== doc.id || workflowBusy.value) return
  workflowBusy.value = true
  if (format === 'word') {
    wordDownload.value = undefined
    wordExport.value = { id: doc.id, state: 'busy', message: '正在准备 Word 导出…' }
  }
  try {
    if (format === 'word') {
      const { exportWord } = await import('./documentWord')
      const { blob, warning } = await exportWord(editor, doc.id, doc.title, message => {
        if (session.value === exportSession) wordExport.value = { id: doc.id, state: 'busy', message }
      })
      if (session.value !== exportSession) return
      wordDownload.value = { id: doc.id, title: doc.title, blob }
      downloadDocument(blob, doc.title, 'docx')
      wordExport.value = { id: doc.id, state: 'done', message: 'Word 已生成，请查看浏览器下载。' + warning }
    } else if (format === 'markdown') await exportMarkdown(editor, doc.id, doc.title)
    else await printDocument(editor, doc.id, doc.title)
  } catch (e) {
    if (format === 'word') {
      if (session.value === exportSession) wordExport.value = { id: doc.id, state: 'error', message: 'Word 导出失败：' + (e instanceof Error ? e.message : String(e)) }
    } else showError(e)
  }
  finally { workflowBusy.value = false }
}

function modifiedAt(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '暂无修改时间' : new Intl.DateTimeFormat('zh-CN', {
    month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(date)
}

function openLibrary(action: 'import' | 'templates' | 'trash') {
  if (libraryDetails.value) libraryDetails.value.open = false
  if (action === 'trash') governance.value = 'trash'
  else openWorkflow(action)
}

function documentAction(action: DocumentAction) {
  const doc = currentDoc.value
  if (!doc) return
  switch (action) {
    case 'focus': outlineOpen.value = false; focusMode.value = !focusMode.value; break
    case 'outline':
      if (compactLayout.value) outlineOpen.value = !outlineOpen.value
      else outlineCollapsed.value = !outlineCollapsed.value
      break
    case 'toolbar':
      formatToolbar.value = !formatToolbar.value
      if (session.value) localStorage.setItem(`scofendoc.formatToolbar.${session.value.user.id}`, String(formatToolbar.value))
      break
    case 'find': findOpen.value = true; break
    case 'favorite': void toggleFavorite(); break
    case 'attachments': showAttachments.value = true; break
    case 'comments': showComments.value = !showComments.value; break
    case 'child': void createDoc(doc.id); break
    case 'copy': openWorkflow('copy', doc); break
    case 'move': openWorkflow('move', doc); break
    case 'template': void toggleTemplate(); break
    case 'word': case 'markdown': case 'pdf': void exportFile(action); break
    case 'versions': governance.value = 'versions'; break
    case 'share': openDocumentShare(doc); break
    case 'members': showMembers.value = true; break
    case 'info': showDocInfo.value = true; break
  }
}

function setPageWidth(width: PageWidth) {
  pageWidth.value = width
  if (session.value) localStorage.setItem(`scofendoc.pageWidth.${session.value.user.id}`, width)
}

watch(() => session.value?.user.id, user => {
  const width = user ? localStorage.getItem(`scofendoc.pageWidth.${user}`) : null
  formatToolbar.value = !user || localStorage.getItem(`scofendoc.formatToolbar.${user}`) !== 'false'
  pageWidth.value = width === 'wide' || width === 'narrow' || width === 'full' ? width : 'standard'
}, { immediate: true })

watch(titleInput, (input, _, onCleanup) => {
  if (!input) return
  const resize = () => { input.style.height = 'auto'; input.style.height = input.scrollHeight + 'px' }
  const observer = new ResizeObserver(resize)
  observer.observe(input.parentElement!)
  resize()
  onCleanup(() => observer.disconnect())
})
watch(titleDraft, () => nextTick(() => {
  if (titleInput.value) { titleInput.value.style.height = 'auto'; titleInput.value.style.height = titleInput.value.scrollHeight + 'px' }
}))

const documentStats = computed(() => {
  void outlineRefresh.value
  const doc = outlineEditor.value?.state.doc
  let images = 0, tables = 0
  doc?.descendants(node => { if (node.type.name === 'image') images++; if (node.type.name === 'table') tables++ })
  return { characters: doc?.textContent.replace(/\s/g, '').length ?? 0, images, tables }
})

/* ---------- 交互 ---------- */
function selectSpace(id: number) {
  sharedMode.value = false
  closeNav()
  view.value = 'doc'
  searchQuery.value = ''
  searchResults.value = []
  if (id === currentSpaceId.value) return
  currentSpaceId.value = id
  currentDocId.value = null
  collabToken.value = ''
  collabKeyOfToken.value = ''
  clearUndo()
  loadDocs(id)
}

function selectDoc(doc: Doc) {
  closeNav()
  currentDocId.value = doc.id
  titleDraft.value = doc.title
  // 手动点树选文档时不该带着上一跳的锚点
  pendingAnchor.value = ''
  pendingBlock.value = null
  // 从搜索/主页点进来时，要回到文档视图
  view.value = 'doc'
  searchQuery.value = ''
  searchResults.value = []
  syncUrl()
}

/* ---------- 导航切换 ---------- */

function goNav(target: NavKey) {
  if (sharedMode.value) {
    sharedMode.value = false
    docs.value = []
    currentDocId.value = null
  }
  closeNav()
  searchQuery.value = ''
  searchResults.value = []
  if (target === 'home') {
    view.value = 'home'
    loadRecent()
    syncUrl()
    return
  }
  const wantKind: 'DOC' | 'KB' = target === 'kb' ? 'KB' : 'DOC'
  spaceKindDraft.value = wantKind
  view.value = 'doc'
  const list = wantKind === 'KB' ? kbSpaces.value : docSpaces.value
  if (list.length === 0) {
    // 该分类下还没有空间：清空中间栏，主区给引导文案
    currentSpaceId.value = null
    currentDocId.value = null
    docs.value = []
    return
  }
  if (currentSpace.value?.kind !== wantKind) selectSpace(list[0].id)
  else syncUrl()
}

/* ---------- 搜索 ---------- */

/**
 * 输入即搜（220ms 防抖）。
 * 关键词一清空就退回文档视图 —— 空搜索框还停在结果页会让人以为卡住了。
 */
function onSearchInput(value: string) {
  const generation = ++searchGeneration
  searchQuery.value = value
  window.clearTimeout(searchTimer)
  const kw = value.trim()
  if (!kw) {
    searchResults.value = []
    if (view.value === 'search') view.value = 'doc'
    return
  }
  view.value = 'search'
  hitsLoading.value = true
  searchTimer = window.setTimeout(async () => {
    const res = await api.searchDocs(kw, 30, searchOptions.value).catch((e) => {
      if (generation === searchGeneration) showError(e)
      return [] as DocHit[]
    })
    // 期间可能又输入了新词，丢弃过期结果
    if (generation === searchGeneration && searchQuery.value.trim() === kw) {
      searchResults.value = res
      hitsLoading.value = false
    }
  }, 220)
}

function updateSearchOptions(options: SearchOptions) {
  searchOptions.value = options
  onSearchInput(searchQuery.value)
}

/* ---------- 主页 ---------- */

async function loadRecent() {
  const generation = ++activityGeneration
  hitsLoading.value = true
  try {
    const list = await api.searchDocs('', 30, { scope: activityScope.value })
    if (generation === activityGeneration && view.value === 'home') recentDocs.value = list
  } catch (e) {
    if (generation === activityGeneration) showError(e)
  } finally {
    if (generation === activityGeneration && view.value === 'home') hitsLoading.value = false
  }
}

/** 从搜索结果 / 最近更新打开一篇文档 */
async function openHit(hit: DocHit) {
  if (hit.workspaceId === null) {
    await openSharedDoc(hit.id)
    return
  }
  sharedMode.value = false
  closeNav()
  view.value = 'doc'
  searchQuery.value = ''
  searchResults.value = []
  if (currentSpaceId.value !== hit.workspaceId) {
    currentSpaceId.value = hit.workspaceId
    collabToken.value = ''
    collabKeyOfToken.value = ''
    clearUndo()
  }
  await loadDocs(hit.workspaceId, hit.id)
}

function changeActivity(scope: 'recent' | 'favorites') {
  if (activityScope.value === scope) return
  activityScope.value = scope
  void loadRecent()
}

/** 新建空间：带上当前导航分类，知识库入口建出来的就是知识库 */
function newSpace(kind: 'DOC' | 'KB') {
  spaceKindDraft.value = kind
  showCreateSpace.value = true
}

function onSpaceCreated(space: Workspace) {
  showCreateSpace.value = false
  workspaces.value = [...workspaces.value, space]
  selectSpace(space.id)
}

/** 成员变动后刷新空间列表：角色和"共 N 人"都可能变 */
async function onMembersChanged() {
  await loadWorkspaces()
  // 自己被移出当前空间时，上面的 loadWorkspaces 会回落，但文档列表要重拉
  if (currentSpaceId.value) await loadDocs(currentSpaceId.value, currentDocId.value)
}

function openMembers(space: Workspace) {
  currentSpaceId.value = space.id
  showMembers.value = true
}

async function createDoc(parentId: number | null) {
  if (!currentSpaceId.value || !canWrite.value) return
  try {
    const doc = await api.createDoc({
      workspaceId: currentSpaceId.value,
      parentId,
      title: parentId === null ? '无标题文档' : '无标题子文档',
    })
    await loadDocs(currentSpaceId.value, doc.id)
    titleDraft.value = doc.title
  } catch (e) {
    showError(e)
  }
}

async function renameDoc(doc: Doc, title: string) {
  const oldTitle = doc.title
  try {
    await applyRename(doc.id, title)
    pushUndo({
      label: `重命名「${oldTitle}」→「${title}」`,
      undo: () => applyRename(doc.id, oldTitle),
      redo: () => applyRename(doc.id, title),
    })
  } catch (e) {
    showError(e)
  }
}

/** 落库改标题并同步本地状态（撤销/重做复用） */
async function applyRename(id: number, title: string) {
  const updated = await api.renameDoc(id, title)
  docs.value = docs.value.map((d) => (d.id === updated.id ? updated : d))
  if (currentDocId.value === updated.id) titleDraft.value = updated.title
}

async function saveTitle() {
  const doc = currentDoc.value
  const title = titleDraft.value.trim()
  if (!doc || !canEditDoc.value || !title || title === doc.title) {
    titleDraft.value = doc?.title ?? ''
    return
  }
  await renameDoc(doc, title)
}

/* ---------- 删除后的落点：上一篇 / 下一篇 ---------- */

/**
 * 整棵树的阅读顺序：父在前、子紧随，然后才是下一个兄弟。
 * 列表按 sort_order,id 返回，同层顺序就是数组顺序，所以按 parentId 分组做一次
 * DFS 得到的就是目录树从上到下的顺序 —— 也是「上一篇 / 下一篇」该用的顺序。
 */
function readingOrder(list: Doc[]): Doc[] {
  const byParent = new Map<number | null, Doc[]>()
  for (const d of list) {
    const key = d.parentId ?? null
    const arr = byParent.get(key)
    if (arr) arr.push(d)
    else byParent.set(key, [d])
  }
  const out: Doc[] = []
  const seen = new Set<number>()
  const walk = (pid: number | null) => {
    for (const d of byParent.get(pid) ?? []) {
      if (seen.has(d.id)) continue
      seen.add(d.id)
      out.push(d)
      walk(d.id)
    }
  }
  walk(null)
  // parentId 指向已删父级的孤儿（撤销时可能出现）挂在末尾，别静默丢掉
  for (const d of list) if (!seen.has(d.id)) out.push(d)
  return out
}

/** 被删文档连同整棵子树：后端 deleteDoc 是递归软删，算邻居时范围要对齐 */
function withSubtrees(list: Doc[], ids: number[]): Set<number> {
  const kids = new Map<number, number[]>()
  for (const d of list) {
    if (d.parentId == null) continue
    const arr = kids.get(d.parentId)
    if (arr) arr.push(d.id)
    else kids.set(d.parentId, [d.id])
  }
  const out = new Set<number>()
  const stack = [...ids]
  while (stack.length) {
    const cur = stack.pop()!
    if (out.has(cur)) continue
    out.add(cur)
    for (const k of kids.get(cur) ?? []) stack.push(k)
  }
  return out
}

/**
 * 删除后停在哪：先找「下一篇」（继续往下读最贴合阅读习惯），没有下一篇再回退
 * 「上一篇」；整个空间被删空时返回 null，外层回落到空状态。
 */
function neighborAfterDelete(list: Doc[], removed: Set<number>): Doc | null {
  const order = readingOrder(list)
  const at = order.findIndex((d) => removed.has(d.id))
  if (at < 0) return null
  for (let i = at + 1; i < order.length; i++) if (!removed.has(order[i].id)) return order[i]
  for (let i = at - 1; i >= 0; i--) if (!removed.has(order[i].id)) return order[i]
  return null
}

/**
 * 删除一批文档，并把视图挪到邻居（下一篇优先，其次上一篇）。
 * 单篇删除 / 批量删除 / 重做删除共用，落点逻辑只写一遍。
 */
async function applyDelete(ids: number[]): Promise<{ next: Doc | null }> {
  const order = readingOrder(docs.value)
  const removed = withSubtrees(docs.value, ids)
  // 后端会把子树一起软删，所以「当前是否被删」要按子树范围判断：
  // 停在子文档上删它的父级时，当前文档同样会消失
  const hitsCurrent = currentDocId.value != null && removed.has(currentDocId.value)
  const next = hitsCurrent ? neighborAfterDelete(docs.value, removed) : null
  // 选中的可能互为父子：先删父会把子一起带走，再删子就报「文档不存在」打断整批。
  // 按阅读顺序倒序删（深的、靠后的先走），父子同选也不会踩到自己。
  const idx = new Map(order.map((d, i) => [d.id, i]))
  const seq = [...ids].sort((a, b) => (idx.get(b) ?? -1) - (idx.get(a) ?? -1))
  for (const id of seq) {
    await api.deleteDoc(id)
  }
  await loadDocs(currentSpaceId.value!, hitsCurrent ? (next?.id ?? null) : currentDocId.value)
  return { next: hitsCurrent ? next : null }
}

async function removeDoc(doc: Doc) {
  if (!canWrite.value) return
  const hasChildren = docs.value.some((d) => d.parentId === doc.id)
  const tip = hasChildren
    ? `删除「${doc.title}」会连同其子文档一起删除，确定吗？`
    : `确定删除「${doc.title}」吗？`
  if (!confirm(tip)) return
  try {
    const { next } = await applyDelete([doc.id])
    if (next) flash(`已删除「${doc.title}」，定位到「${next.title}」`)
    // 后端是软删除，撤销就是把 deleted 标记翻回去，正文原样保留
    pushUndo({
      label: `删除「${doc.title}」`,
      undo: () => restoreDocs([doc.id]),
      redo: () => deleteDocs([doc.id]),
    })
  } catch (e) {
    showError(e)
  }
}

/** 批量删除：逐篇调用删除接口，失败即中止并提示 */
async function removeManyDocs(list: Doc[]) {
  if (!canWrite.value || list.length === 0) return
  const names = list.slice(0, 8).map((d) => d.title).join('、')
  const suffix = list.length > 8 ? ` 等 ${list.length} 篇` : ''
  if (!confirm(`确定删除选中的 ${list.length} 篇文档吗？（${names}${suffix}）\n其中含子文档的会连同子文档一起删除。删错了可以按 Ctrl+Z 撤销。`)) return
  moving.value = true
  // One delete batch per selected root keeps the original tree intact on undo.
  const selected = new Set(list.map(d => d.id))
  const byId = new Map(docs.value.map(d => [d.id, d]))
  const ids = list.filter(doc => {
    let parent = doc.parentId
    const visited = new Set<number>()
    while (parent != null && !visited.has(parent)) {
      if (selected.has(parent)) return false
      visited.add(parent)
      parent = byId.get(parent)?.parentId ?? null
    }
    return true
  }).map(doc => doc.id)
  try {
    const { next } = await applyDelete(ids)
    if (next) flash(`已删除所选文档，定位到「${next.title}」`)
    pushUndo({
      label: `删除 ${list.length} 篇所选文档`,
      undo: () => restoreDocs(ids),
      redo: () => deleteDocs(ids),
    })
  } catch (e) {
    showError(e)
    await loadDocs(currentSpaceId.value!, null)
  } finally {
    moving.value = false
  }
}

/* ---------- 撤销 / 重做 ---------- */

/** 撤销/重做的即时反馈（和错误提示分开，颜色不同） */
const notice = ref('')
let noticeTimer: number | undefined

function flash(msg: string) {
  notice.value = msg
  window.clearTimeout(noticeTimer)
  noticeTimer = window.setTimeout(() => (notice.value = ''), 2600)
}

async function reloadDocs() {
  if (currentSpaceId.value) await loadDocs(currentSpaceId.value, currentDocId.value)
}

/** 文档在「当前父级下」排第几 —— 撤销移动时要原样放回去 */
function siblingIndexOf(doc: Doc): number {
  const sibs = docs.value.filter((d) => d.parentId === doc.parentId)
  const at = sibs.findIndex((d) => d.id === doc.id)
  return at < 0 ? 0 : at
}

/**
 * 按计划逐条落库。
 * 同一个父级下要按 index 升序插入：拖 3 篇到第 2 位，就是 2、3、4，
 * 顺序反了会把整批的先后倒过来。
 */
async function applyMovePlan(plan: { id: number; parentId: number | null; index: number }[]) {
  const sorted = [...plan].sort((a, b) => a.index - b.index)
  for (const step of sorted) {
    await api.moveDoc(step.id, step.parentId, step.index)
  }
  await reloadDocs()
}

async function restoreDocs(ids: number[]) {
  for (const id of ids) await api.restoreDoc(id)
  // 恢复后直接停在被恢复的那篇：删错了按 Ctrl+Z，就该回到原来的位置接着看，
  // 而不是留在删除时跳过去的那篇上再手动找回来
  await loadDocs(currentSpaceId.value!, ids[0] ?? currentDocId.value)
}

async function deleteDocs(ids: number[]) {
  await applyDelete(ids)
}

/** 拖拽改层级 / 改顺序，支持整批（多选后直接拖） */
async function moveDocs(payload: { docs: Doc[]; parentId: number | null; index: number | null }) {
  if (!currentSpaceId.value || !canWrite.value || payload.docs.length === 0) return
  // 撤销用：记下每篇原来的父级与位置（必须在请求前取，请求后 docs 就变了）
  const before = payload.docs.map((d) => ({
    id: d.id,
    parentId: d.parentId,
    index: siblingIndexOf(d),
  }))
  // 目标位置：index 为 null 表示放到末尾
  const movingIds = new Set(payload.docs.map((d) => d.id))
  const restCount = docs.value.filter(
    (d) => d.parentId === payload.parentId && !movingIds.has(d.id),
  ).length
  const base = payload.index ?? restCount
  const after = payload.docs.map((d, i) => ({
    id: d.id,
    parentId: payload.parentId,
    index: base + i,
  }))

  moving.value = true
  try {
    await applyMovePlan(after)
    pushUndo({
      label:
        payload.docs.length > 1
          ? `移动 ${payload.docs.length} 篇文档`
          : `移动「${payload.docs[0].title}」`,
      undo: () => applyMovePlan(before),
      redo: () => applyMovePlan(after),
    })
  } catch (e) {
    showError(e)
    // 失败后重新拉一次，避免界面上留着"看起来已经移动"的假象
    await reloadDocs()
  } finally {
    moving.value = false
  }
}

/** 焦点在正文编辑器或输入框里时，Ctrl+Z 交给它们自己处理 */
function isTypingTarget(el: EventTarget | null): boolean {
  const node = el as HTMLElement | null
  if (!node || !node.tagName) return false
  if (node.tagName === 'INPUT' || node.tagName === 'TEXTAREA') return true
  if (node.isContentEditable) return true
  return !!node.closest?.('.ProseMirror')
}

function onGlobalKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && focusMode.value && !e.defaultPrevented) { focusMode.value = false; return }
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return
  const key = e.key.toLowerCase()

  // Ctrl/Cmd+K 聚焦搜索框（业界惯例，用户会本能去按）
  if (key === 'k') {
    e.preventDefault()
    focusMode.value = false
    sidebarCollapsed.value = false
    if (isMobile.value) navOpen.value = true
    void nextTick(() => navRailEl.value?.focusSearch())
    return
  }

  // Ctrl/Cmd+F 全文查找替换：浏览器原生查找在长文里只能滚到可见处、不能替换
  if (key === 'f' && !e.shiftKey) {
    if (view.value !== 'doc' || !outlineEditor.value) return
    e.preventDefault()
    findOpen.value = true
    return
  }

  if (key !== 'z' && key !== 'y') return
  // 正文有 Yjs 自己的撤销栈（按文档、跨端一致），这里只管文档树这类元数据操作
  if (isTypingTarget(e.target)) return
  if (undoState.busy) return

  e.preventDefault()
  const wantRedo = key === 'y' || e.shiftKey
  const run = wantRedo ? redoOnce() : undoOnce()
  run
    .then((label) => {
      if (label) flash(`${wantRedo ? '已重做' : '已撤销'}：${label}`)
      else flash(wantRedo ? '没有可重做的操作' : '没有可撤销的操作')
    })
    .catch((err) => {
      showError(err)
      reloadDocs()
    })
}

onMounted(() => {
  noticesTimer = window.setInterval(() => { if (!document.hidden) void refreshNotices() }, 30000)
  window.addEventListener('keydown', onGlobalKeydown)
  viewportMq = window.matchMedia('(max-width: 768px)')
  syncViewport()
  viewportMq.addEventListener('change', syncViewport)
})
onBeforeUnmount(() => {
  window.clearInterval(noticesTimer)
  window.removeEventListener('keydown', onGlobalKeydown)
  viewportMq?.removeEventListener('change', syncViewport)
  window.clearTimeout(noticeTimer)
  // 抽屉锁滚动是直接写 body 上的，卸载时得还回去，否则整页再也滚不动
  document.body.style.overflow = ''
})

function showError(e: unknown) {
  error.value = e instanceof Error ? e.message : String(e)
}

/* ---------- 会话动作 ---------- */
function onLoggedIn(next: Session) {
  session.value = next
  boot()
}

function onPasswordChanged(next: Session) {
  session.value = next
  showChangePwd.value = false
  error.value = '密码已修改，其它设备需要重新登录'
  void refreshCurrentDoc()
}

function logout() {
  clearSession()
  session.value = null
  resetState()
}

/* ---------- 启动 ---------- */
async function boot() {
  if (!session.value) return
  const bootParams = new URLSearchParams(location.search)
  const bootDocId = Number(bootParams.get('doc'))
  const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
  if (bootDocId > 0 && (navigation?.type === 'reload' || navigation?.type === 'back_forward')) {
    restoringTreeDocId.value = bootDocId
  }
  // 先按 URL 定视图，再加载数据：loadDocs 里的 syncUrl 会看当前 view 决定是否保留 doc 参数，
  // 顺序反了会把 ?doc= 冲掉，分享链接就退回主页了
  const wantsDoc = !!bootParams.get('doc')
  // 锚点同样要提前存下来：loadDocs → selectDoc → syncUrl 会重写地址栏，
  // 等到末尾再读 location.search 时 &h= 已经被清掉，带锚点的链接就再也不会定位
  const bootAnchor = bootParams.get('h') || ''
  const block = bootParams.get('block') || ''
  const linkedDoc = bootDocId || Number(bootParams.get('shared'))
  pendingBlock.value = linkedDoc > 0 && /^[a-f0-9]{32}$/.test(block) ? { docId: linkedDoc, id: block } : null
  view.value = wantsDoc ? 'doc' : 'home'
  try {
    loading.value = true
    // 校验本地 token 是否还有效，同时拿到最新用户信息（含 admin 标识）
    session.value = { ...session.value, user: await api.me() }
    await loadWorkspaces()
    void refreshNotices()
    if (shareToken.value) {
      if (currentSpaceId.value) await loadDocs(currentSpaceId.value)
      governance.value = 'redeem'
      return
    }
    const sharedId = Number(bootParams.get('shared'))
    if (sharedId > 0) {
      await openSharedDoc(sharedId)
      return
    }
    const urlDocId = Number(new URLSearchParams(location.search).get('doc'))
    if (currentSpaceId.value) await loadDocs(currentSpaceId.value)
    // 分享链接里的文档不在当前空间：反查它真正的空间，切过去再加载一次。
    // 否则 loadDocs 会静默回落到根文档，看着像"链接失效了"
    if (wantsDoc && urlDocId && !docs.value.some((d) => d.id === urlDocId)) {
      await switchToDocSpace(urlDocId)
      if (!docs.value.some((d) => d.id === urlDocId)) {
        await openSharedDoc(urlDocId)
      }
    }
    if (!wantsDoc) {
      syncUrl()
      loadRecent()
    } else {
      // 分享链接里带了锚点：等编辑器把协同正文拉回来再定位（scrollToAnchor 内部会重试）
      const anchor = bootAnchor || pendingAnchor.value || ''
      if (anchor) {
        pendingAnchor.value = anchor
        syncUrl()
        scrollToAnchor(anchor)
      }
    }
  } catch (e) {
    if (session.value) showError(e)
  } finally {
    loading.value = false
    await nextTick()
    restoringTreeDocId.value = null
  }
}

watch(
  () => currentDoc.value,
  (doc) => ensureCollabToken(doc),
  { immediate: true },
)

// 切文档 / 切视图时收起面板：命中位置属于上一份正文，留着会跳到错误的地方
watch([currentDocId, view], () => {
  findOpen.value = false
  if (governance.value === 'versions') governance.value = undefined
  showAttachments.value = false
  showComments.value = false
  focusThread.value = ''
  editorSyncedId.value = null
  collabStatus.value = { connected: false, peers: 0, error: '' }
  showDocInfo.value = false
})

watch([currentDocId, view, () => session.value?.user.id], ([id, mode, user], _, onCleanup) => {
  favorite.value = false
  isTemplate.value = false
  if (id === null || mode !== 'doc' || !user) return
  let active = true
  onCleanup(() => { active = false })
  void api.recordVisit(id).catch(() => {})
  void api.favorite(id).then(result => { if (active) favorite.value = result.favorite }).catch(() => {})
  void api.template(id).then(result => { if (active) isTemplate.value = result.enabled }).catch(() => {})
})

watch(error, (v) => {
  if (v) setTimeout(() => (error.value = ''), 6000)
})

boot()
</script>

<template>
  <!-- 未登录：只显示登录页 -->
  <LoginView v-if="!session" @success="onLoggedIn" />

  <div v-else class="app" :class="{ 'focus-mode': focusMode }">
    <!-- 手机顶栏：只在 768px 以下出现，桌面端由 CSS 隐藏 -->
    <header class="m-topbar">
      <button class="m-menu" title="打开菜单" @click="focusMode = false; navOpen = true">☰</button>
      <span class="m-title">{{ mobileTitle }}</span>
      <!-- 手机上大纲不常驻，靠这个按钮唤出底部面板 -->
      <button
        v-if="hasOutline"
        :class="['m-outline', { on: outlineOpen }]"
        :title="outlineOpen ? '收起大纲' : '文章大纲'"
        @click="outlineOpen = !outlineOpen"
      >
        目录
      </button>
      <button
        v-if="canWrite && view === 'doc' && currentSpace"
        class="m-new"
        title="新建根文档"
        @click="createDoc(null)"
      >
        ＋
      </button>
    </header>

    <div class="layout">
      <!-- 抽屉遮罩：点一下收菜单 -->
      <div v-if="navOpen" class="nav-mask" @click="navOpen = false" />

      <!-- 最左：导航 + 空间 + 当前空间的文档树（飞书式的单栏导航） -->
      <NavRail
        ref="navRailEl"
        :class="{ resizing, 'drawer-open': navOpen }"
        :style="isMobile ? undefined : sidebarStyle"
        :active="nav"
        :user="session.user"
        :search="searchQuery"
        :spaces="workspaces"
        :current-space-id="currentSpaceId"
        :unread-notices="unreadNotices"
        :collapsed="railCollapsed"
        :drawer="isMobile"
        @navigate="goNav"
        @shared="closeNav(); governance = 'shared'"
        @notifications="closeNav(); notificationOpen = true; refreshNotices()"
        @select-space="selectSpace($event.id)"
        @new-space="newSpace"
        @open-members="openMembers"
        @toggle-collapse="onToggleCollapse"
        @search="onSearchInput"
        @change-password="showChangePwd = true"
        @admin-users="showAdminUsers = true"
        @logout="logout"
      >
        <template #tree>
          <div class="tree-head">
            <span>空间目录</span>
            <details v-if="canWrite && currentSpace" ref="libraryDetails" class="library-menu">
              <summary title="目录操作" aria-label="目录操作"><AppIcon name="more" :size="18" /></summary>
              <div class="library-menu-popup">
                <button type="button" @click="openLibrary('import')"><AppIcon name="import" :size="16" />导入 Markdown</button>
                <button type="button" @click="openLibrary('templates')"><AppIcon name="template" :size="16" />使用空间模板</button>
                <button type="button" @click="openLibrary('trash')"><AppIcon name="trash" :size="16" />回收站</button>
              </div>
            </details>
            <button
              v-if="canWrite && currentSpace"
              class="mini"
              title="新建根文档"
              @click="createDoc(null)"
            >
              <AppIcon name="plus" :size="17" />
            </button>
          </div>
          <DocTree
            ref="docTreeEl"
            :key="docTreeStorageKey"
            :storage-key="docTreeStorageKey"
            :restore-initial-folds="restoringTreeDocId !== null && restoringTreeDocId === currentDocId"
            :docs="docsForTree"
            :current-id="currentDocId"
            :disabled="moving"
            :readonly="!canWrite"
            :attachment-revisions="attachmentRevisions"
            @select="selectDoc"
            @create-child="createDoc($event.id)"
            @rename="renameDoc"
            @share="openDocumentShare"
            @copy="openWorkflow('copy', $event)"
            @move-to="openWorkflow('move', $event)"
            @attachments-loaded="updateAttachmentCount"
            @attachments-uploaded="onAttachmentsUploaded"
            @attachments-removed="onAttachmentsRemoved"
            @remove="removeDoc"
            @remove-many="removeManyDocs"
            @move="moveDocs"
          />
          <div class="tree-tip">
            <template v-if="canWrite">拖动调整层级 · 右键文档可新建/重命名/删除 · Ctrl+Z 撤销</template>
            <template v-else>你在此空间只有查看权限</template>
          </div>
        </template>
      </NavRail>

      <!-- 左栏右边界：hover 变双向箭头，拖动调宽，双击复位 -->
      <div
        v-if="!sidebarCollapsed && !isMobile"
        :class="['resize-handle', { active: resizing }]"
        title="拖动调整宽度，双击复位"
        @mousedown="startResize"
        @dblclick="resetSidebarWidth"
      />

      <section class="document-workspace" :class="['page-' + pageWidth, { 'is-reading': readingMode || (view === 'doc' && !canEditDoc) }]">
        <header v-if="currentDoc && view === 'doc' && !loading" class="workspace-topbar">
          <div class="workspace-location">
            <nav class="crumb" aria-label="文档路径">
              <button class="crumb-link" @click="breadcrumb.length ? selectDoc(breadcrumb[0]) : null">{{ currentSpace?.name || '共享文档' }}</button>
              <template v-for="node in breadcrumb" :key="node.id">
                <AppIcon class="crumb-chevron" name="chevron" :size="13" />
                <button class="crumb-link" :class="{ last: node.id === currentDoc.id }" :disabled="node.id === currentDoc.id" @click="selectDoc(node)">{{ node.title }}</button>
              </template>
            </nav>
            <span class="workspace-modified">最近修改：{{ modifiedAt(currentDoc.updatedAt) }}</span>
          </div>
          <div class="workspace-actions">
            <button v-if="focusMode" type="button" class="topbar-button exit-focus" @click="focusMode = false"><AppIcon name="focus" :size="17" /><span>退出专注</span></button>
            <button v-if="docPermissions" type="button" class="topbar-button share-primary" @click="openDocumentShare(currentDoc)"><AppIcon name="share" :size="17" /><span>分享</span></button>
            <label class="document-mode" :class="{ disabled: !canEditDoc }">
              <AppIcon :name="!canEditDoc || readingMode ? 'eye' : 'edit'" :size="18" />
              <select v-model="readingMode" aria-label="文档模式" :disabled="!canEditDoc">
                <option v-if="canEditDoc" :value="false">编辑</option>
                <option :value="true">阅读</option>
                <option v-if="!canEditDoc" :value="false">仅查看</option>
              </select>
              <AppIcon name="down" :size="13" />
            </label>
            <button v-if="collabReady" type="button" class="icon-button doc-comment-trigger" title="文档评论" aria-label="文档评论" :aria-expanded="showComments" @click="showComments = !showComments"><AppIcon name="comment" /></button>
            <button type="button" class="icon-button doc-notice-trigger" title="文档消息" aria-label="文档消息" @click="notificationOpen = true; refreshNotices()"><AppIcon name="bell" /><span v-if="unreadNotices" class="notification-dot" /></button>
            <DocumentMenu v-if="docPermissions" :key="currentDoc.id" :favorite="favorite" :template="isTemplate" :can-manage="docPermissions.canManage"
              :can-edit="canEditDoc" :can-create="canWrite" :is-team="isTeam" :busy="workflowBusy" :export-ready="editorSyncedId === currentDoc.id"
              :attachment-count="currentDoc.attachmentCount || 0" :toolbar-visible="formatToolbar" :page-width="pageWidth" :focused="focusMode" :outline-collapsed="compactLayout ? !outlineOpen : outlineCollapsed"
              @action="documentAction" @width="setPageWidth" @open="findOpen = false" />
            <span class="topbar-divider" />
            <button type="button" class="icon-button doc-find-trigger" title="查找和替换 (Ctrl F)" aria-label="查找和替换" :disabled="!outlineEditor" @click="findOpen = true"><AppIcon name="search" /></button>
            <button v-if="canWrite" type="button" class="icon-button doc-new-trigger" title="新建子文档" aria-label="新建子文档" @click="createDoc(currentDoc.id)"><AppIcon name="plus" /></button>
            <span class="doc-user-avatar" :style="{ background: session.user.color }" :title="session.user.displayName">{{ session.user.displayName.slice(0, 1) }}</span>
          </div>
        </header>
        <div class="workspace-panes">
      <!-- 手机大纲面板的遮罩：点空白处收起 -->
      <div v-if="outlineOpen" class="outline-mask" @click="outlineOpen = false" />

      <!-- 中间：当前文档的文章大纲（桌面常驻；手机是顶栏「目录」唤出的底部面板） -->
      <aside
        v-if="hasOutline"
        :class="['outline-col', { mini: outlineCollapsed, resizing: outlineResizing, 'm-open': outlineOpen, 'outline-peek': outlineOpen }]"
        :style="isMobile ? undefined : outlineStyle"
      >
        <div class="outline-col-head">
          <span v-if="!outlineCollapsed || isMobile" class="outline-col-title">文档大纲</span>
          <button
            v-if="!isMobile"
            class="outline-toggle"
            :title="outlineCollapsed ? '展开大纲' : '收起大纲'"
            @click="outlineOpen ? outlineOpen = false : outlineCollapsed = !outlineCollapsed"
          >
            <AppIcon :name="outlineCollapsed ? 'expand' : 'sidebar'" :size="18" />
          </button>
          <button v-else class="outline-toggle" title="收起大纲" @click="outlineOpen = false">✕</button>
        </div>
        <div v-if="outlineCollapsed && !isMobile" class="outline-mini-label">大纲</div>
        <OutlinePanel
          v-else
          :scroller="mainScroller"
          :editor="outlineEditor"
          :refresh="outlineRefresh"
          @select="outlineOpen = false"
        />
      </aside>

      <div
        v-if="hasOutline && !outlineCollapsed && !isMobile"
        :class="['resize-handle', { active: outlineResizing }]"
        title="拖动调整大纲宽度，双击复位"
        @mousedown="startOutlineResize"
        @dblclick="resetOutlineWidth"
      />

      <main ref="mainScroller" class="main" :class="{ 'document-main': view === 'doc' && currentDoc }">
        <!-- 主页 -->
        <HomeView
          v-if="view === 'home'"
          :user="session.user"
          :workspaces="workspaces"
          :hits="recentDocs"
          :loading="hitsLoading"
          :scope="activityScope"
          :current-doc-count="docs.length"
          @open="openHit"
          @new-space="newSpace"
          @activity="changeActivity"
        />

        <!-- 搜索结果 -->
        <SearchView
          v-else-if="view === 'search'"
          :keyword="searchQuery"
          :hits="searchResults"
          :loading="hitsLoading"
          :options="searchOptions"
          :workspaces="workspaces"
          @open="openHit"
          @clear="onSearchInput('')"
          @filters="updateSearchOptions"
        />

        <!-- 文档编辑 -->
        <template v-else>
          <div v-if="loading" class="hint">加载中…</div>

          <template v-else-if="currentDoc">
            <div class="doc-head">
              <div class="title-line">
                <span v-if="currentDoc.number" class="doc-no doc-no-lg">{{ currentDoc.number }}</span>
                <textarea
                  ref="titleInput"
                  v-model="titleDraft"
                  class="title-input"
                  rows="1"
                  aria-label="文档标题"
                  placeholder="无标题文档"
                  :disabled="!canEditDoc || readingMode"
                  @blur="saveTitle"
                  @keydown="if ($event.key === 'Enter' && !$event.isComposing) { $event.preventDefault(); ($event.target as HTMLTextAreaElement).blur() }"
                />
              </div>
              <div class="document-meta">
                <span class="meta-avatar" :style="{ background: session.user.color }">{{ session.user.displayName.slice(0, 1) }}</span>
                <span>{{ session.user.displayName }}</span>
                <span class="meta-divider" />
                <span class="connection-state"><i :class="{ connected: collabStatus.connected }" />{{ collabStatus.error || (collabStatus.connected ? '协同已连接' : '连接协同中…') }}</span>
                <span v-if="collabStatus.connected && collabStatus.peers > 0" class="meta-peers">{{ collabStatus.peers + 1 }} 人在线</span>
                <span v-if="!canEditDoc || readingMode" class="meta-reading">阅读模式</span>
              </div>
              <p v-if="wordExport?.id === currentDoc.id" class="word-export-status" :class="{ 'is-error': wordExport.state === 'error' }" role="status" aria-live="polite">
                {{ wordExport.message }}
                <button v-if="wordExport.state === 'done' && wordDownload?.id === currentDoc.id" type="button"
                  @click="downloadDocument(wordDownload.blob, wordDownload.title, 'docx')">重新下载</button>
              </p>
              <p v-if="pendingImport?.id === currentDoc.id" class="import-progress">
                {{ pendingImport.busy ? '正在导入 Markdown…' : 'Markdown 等待导入' }}
                <button v-if="!pendingImport.busy && canEditDoc && outlineEditor" type="button" @click="onEditorSynced(currentDoc.id, outlineEditor)">导入</button>
              </p>
            </div>

            <!-- 拿到协同 token 后才挂载编辑器：provider 需要它完成握手 -->
            <div v-if="collabDenied" class="collab-skeleton">
              无法连接此文档。<button @click="refreshCurrentDoc">重试</button>
            </div>
            <div v-else-if="!collabReady" class="collab-skeleton">正在申请协同权限…</div>
            <!-- key 用 collabKey：切文档时销毁旧 provider，接入新房间 -->
            <CollabEditor
              v-else
              :key="currentDoc.collabKey"
              :doc-name="currentDoc.collabKey"
              :doc-id="currentDoc.id"
              :collab-token="collabToken"
              :user-name="session.user.displayName"
              :user-color="session.user.color"
              :editable="canEditDoc && !readingMode"
              :toolbar-visible="formatToolbar"
              :space-id="currentSpaceId ?? 0"
              :comments-open="showComments"
              :focus-thread="focusThread"
              @editor-ready="onEditorReady"
              @navigate="onNavigate"
              @access-lost="onCollabAccessLost"
              @authorized="collabWrite = $event"
              @attachments-uploaded="onAttachmentsUploaded"
              @synced="onEditorSynced"
              @close-comments="showComments = false"
              @connection-state="collabStatus = $event"
            />
          </template>

          <div v-else class="hint">
            <template v-if="visibleSpaces.length === 0">
              {{ emptySpaceHint }}<br />
              建好空间后，就能在里面写第一篇文档了。
            </template>
            <template v-else>
              左侧选择一篇文档，或点「＋」新建。<br />
              同一篇文档的链接复制给他人，即可实时同编。
            </template>
          </div>
        </template>
      </main>
        </div>
      </section>
    </div>

    <!-- 弹窗 -->
    <ModalShell v-if="showDocInfo && currentDoc" title="文档信息" @close="showDocInfo = false">
      <dl class="document-info">
        <div><dt>文档名称</dt><dd>{{ currentDoc.title }}</dd></div>
        <div><dt>所在空间</dt><dd>{{ currentSpace?.name || '共享文档' }}</dd></div>
        <div><dt>最近修改</dt><dd>{{ modifiedAt(currentDoc.updatedAt) }}</dd></div>
        <div><dt>正文字符</dt><dd>{{ documentStats.characters.toLocaleString() }}</dd></div>
        <div><dt>表格 / 图片</dt><dd>{{ documentStats.tables }} / {{ documentStats.images }}</dd></div>
        <div><dt>附件</dt><dd>{{ currentDoc.attachmentCount || 0 }}</dd></div>
        <div><dt>当前权限</dt><dd>{{ docPermissions?.canManage ? '可管理' : canEditDoc ? '可编辑' : '仅查看' }}</dd></div>
      </dl>
    </ModalShell>
    <DocumentTransferModal v-if="(workflow === 'copy' || workflow === 'move') && workflowSource" :key="workflow + workflowSource.id" :mode="workflow" :source="workflowSource" :spaces="workspaces"
      @close="workflow = undefined" @completed="onTransferCompleted" />
    <DocumentWorkflowModal v-if="workflow && workflow !== 'copy' && workflow !== 'move'" :key="workflow" :mode="workflow" :source="workflowSource"
      :spaces="workspaces" :workspace-id="currentSpaceId" @close="workflow = undefined" @created="onWorkflowCreated" />
    <ModalShell v-if="notificationOpen" title="文档消息" @close="notificationOpen = false">
      <div class="notification-list">
        <p v-if="!notices.length">暂无文档消息。</p>
        <button v-for="notice in notices" :key="notice.id" type="button" @click="openNotice(notice)">
          <strong>{{ notice.read ? '' : '● ' }}{{ notice.actor }} 提及了你</strong>
          <span>{{ notice.title }}</span>
          <small>{{ new Date(notice.createdAt).toLocaleString() }}</small>
        </button>
      </div>
    </ModalShell>
    <DocumentShareModal v-if="shareTarget" :key="shareTarget.id" :doc="shareTarget" @close="shareTarget = undefined" />
    <ModalShell v-if="showAttachments && currentDoc" title="文档附件" :subtitle="currentDoc.title" @close="showAttachments = false">
      <DocumentAttachments
        :key="currentDoc.id"
        :doc-id="currentDoc.id"
        :revision="attachmentRevisions[currentDoc.id]"
        @loaded="updateAttachmentCount"
        @uploaded="onAttachmentsUploaded"
        @removed="onAttachmentsRemoved"
      />
    </ModalShell>
    <DocumentGovernanceModal
      v-if="governance"
      :key="governance + ':' + currentDocId"
      :mode="governance"
      :doc-id="currentDocId ?? undefined"
      :workspace-id="currentSpaceId ?? undefined"
      :can-manage="governance === 'trash' ? currentSpace?.role === 'OWNER' : docPermissions?.canManage"
      :link-token="shareToken"
      @open="openSharedDoc"
      @changed="onGovernanceChanged"
      @close="governance = undefined"
    />
    <CreateSpaceModal
      v-if="showCreateSpace"
      :default-kind="spaceKindDraft"
      @close="showCreateSpace = false"
      @created="onSpaceCreated"
    />

    <MembersModal
      v-if="showMembers && currentSpace"
      :workspace="currentSpace"
      :current-user-id="session.user.id"
      @close="showMembers = false"
      @changed="onMembersChanged"
    />

    <ChangePasswordModal
      v-if="showChangePwd"
      @close="showChangePwd = false"
      @updated="onPasswordChanged"
    />

    <AdminUsersModal
      v-if="showAdminUsers"
      :current-user-id="session.user.id"
      @close="showAdminUsers = false"
    />

    <FindReplacePanel
      v-if="findOpen && view === 'doc' && outlineEditor"
      :editor="outlineEditor"
      @close="findOpen = false"
    />

    <div v-if="error" class="toast error">{{ error }}</div>
    <div v-if="notice" class="toast notice">{{ notice }}</div>
  </div>
</template>
