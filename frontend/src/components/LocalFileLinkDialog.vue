<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

const props = defineProps<{ url: URL }>()
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement>()
const address = ref<HTMLInputElement>()
const chooser = ref<HTMLInputElement>()
const preview = ref('')
const status = ref('')
const error = ref('')
const name = computed(() => decodeURIComponent(props.url.pathname.slice(props.url.pathname.lastIndexOf('/') + 1)))
const canPreview = computed(() => /\.html?$/i.test(name.value))
let objectUrl = ''
let selection = 0

onMounted(() => dialog.value?.showModal())
onBeforeUnmount(() => {
  selection++
  if (objectUrl) URL.revokeObjectURL(objectUrl)
})

async function copyAddress() {
  const input = address.value
  if (!input) return
  input.focus()
  input.select()
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(input.value)
      status.value = '地址已复制'
      return
    }
  } catch { /* Use the selected field on HTTP deployments. */ }
  let copied = false
  try { copied = document.execCommand('copy') } catch { /* The address stays selected. */ }
  status.value = copied ? '地址已复制' : '地址已选中，可手动复制'
}

async function chooseHtml(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  input.value = ''
  const request = ++selection
  error.value = ''
  if (file.name.toLowerCase() !== name.value.toLowerCase()) {
    error.value = `请选择 ${name.value}`
    return
  }
  try {
    // A template keeps the chosen HTML inert before it is placed in the sandbox.
    const template = document.createElement('template')
    template.innerHTML = await file.text()
    if (request !== selection) return
    template.content.querySelectorAll('base, meta, link, script, iframe, frame, object, embed').forEach(node => node.remove())
    template.content.querySelectorAll('a[href], area[href]').forEach(node => {
      if (!node.getAttribute('href')?.startsWith('#')) node.removeAttribute('href')
    })
    const csp = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'"
    const html = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}">${template.innerHTML}`
    if (objectUrl) URL.revokeObjectURL(objectUrl)
    objectUrl = URL.createObjectURL(new Blob([html], { type: 'text/html' }))
    preview.value = objectUrl + props.url.hash
  } catch {
    if (request === selection) error.value = '无法读取选中的文件'
  }
}
</script>

<template>
  <Teleport to="body">
    <dialog ref="dialog" class="local-file-dialog" aria-label="本地文件" @close="emit('close')">
      <header>
        <h3>本地文件</h3>
        <button type="button" aria-label="关闭" @click="dialog?.close()">×</button>
      </header>
      <p>将地址粘贴到浏览器地址栏，可打开本机原文件。</p>
      <input ref="address" class="local-file-address" :value="url.href" aria-label="本地文件地址" readonly>
      <div class="local-file-actions">
        <button type="button" @click="copyAddress">复制地址</button>
        <button v-if="canPreview" type="button" @click="chooser?.click()">选择 HTML 文件预览</button>
        <input v-if="canPreview" ref="chooser" type="file" accept=".html,.htm" hidden @change="chooseHtml">
      </div>
      <p v-if="status" role="status">{{ status }}</p>
      <p v-if="error" class="local-file-error" role="alert">{{ error }}</p>
      <iframe v-if="preview" :src="preview" :title="name" sandbox="" referrerpolicy="no-referrer" />
    </dialog>
  </Teleport>
</template>

<style scoped>
.local-file-dialog {
  width: min(840px, calc(100vw - 32px)); max-width: none; padding: 20px;
  border: 1px solid var(--line, #dbe1ed); border-radius: 12px;
  background: var(--card, white); color: var(--ink, #202532);
}
.local-file-dialog::backdrop { background: rgb(20 29 49 / 42%); }
header, .local-file-actions { display: flex; align-items: center; gap: 8px; }
header { justify-content: space-between; }
h3 { margin: 0; font-size: 17px; }
p { margin: 10px 0; }
.local-file-address { width: 100%; box-sizing: border-box; padding: 8px; }
.local-file-actions { flex-wrap: wrap; margin-top: 12px; }
.local-file-error { color: #b42318; }
iframe { display: block; width: 100%; height: 54vh; margin-top: 12px; border: 1px solid var(--line, #dbe1ed); }
</style>
