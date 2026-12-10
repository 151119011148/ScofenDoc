<script setup lang="ts">
withDefaults(defineProps<{ name: string; size?: number }>(), { size: 20 })
const paths: Record<string, string> = {
  home: 'M3 10.5 12 3l9 7.5V21h-6v-7H9v7H3z',
  library: 'M4 4h12v16H4z M8 8h5M8 12h5M19 6h2v16H7',
  knowledge: 'M12 5C9 2 4 3 3 7v12c3-2 6-2 9 0 3-2 6-2 9 0V7c-1-4-6-5-9-2Zm0 0v14',
  search: 'M21 21l-5-5 M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
  shared: 'M14 3h7v7 M21 3 10 14 M10 5H4v15h15v-6',
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9 M10 21h4',
  sidebar: 'M3 4h18v16H3z M9 4v16 M15 9l-3 3 3 3',
  expand: 'M3 4h18v16H3z M9 4v16 M13 9l3 3-3 3',
  close: 'm6 6 12 12 M6 18 18 6',
  plus: 'M12 4v16 M4 12h16',
  more: 'M5 12h.01 M12 12h.01 M19 12h.01',
  chevron: 'm9 5 7 7-7 7',
  down: 'm6 9 6 6 6-6',
  edit: 'm14 5 5 5 M4 20l5-1L21 7l-5-5L4 14z M13 21h8',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12 M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  share: 'M12 16V3 M7 8l5-5 5 5 M4 12v9h16v-9',
  comment: 'M21 16H8l-5 5V3h18z M7 8h10 M7 12h7',
  attachment: 'm8 13 6-6a3 3 0 0 1 4 4l-8 8a5 5 0 0 1-7-7l9-9a4 4 0 0 1 6 6l-8 8a1 1 0 0 1-2-2l7-7',
  star: 'm12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9z',
  history: 'M3 11a9 9 0 1 1 2 7 M3 4v7h7 M12 7v6l4 2',
  move: 'M3 5h7l2 3h9v13H3z M12 12h7 M16 9l3 3-3 3',
  copy: 'M8 8h13v13H8z M16 4V2H2v14h2',
  link: 'm10 13 4-4 M8 16l-2 2a4 4 0 0 1-6-6l5-5a4 4 0 0 1 6 0 M16 8l2-2a4 4 0 0 1 6 6l-5 5a4 4 0 0 1-6 0',
  template: 'M3 3h18v18H3z M3 9h18 M9 9v12',
  download: 'M12 3v12 M7 10l5 5 5-5 M4 16v5h16v-5',
  print: 'M6 8V3h12v5 M6 17H3V9h18v8h-3 M6 14h12v8H6z M17 11h1',
  width: 'M3 6h18 M3 18h18 M7 10l-3 2 3 2 M17 10l3 2-3 2 M4 12h16',
  focus: 'M8 3H3v5 M16 3h5v5 M3 16v5h5 M21 16v5h-5',
  info: 'M12 11v6 M12 7h.01 M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',
  check: 'm5 12 4 4L19 6',
  import: 'M14 3h6v18H4v-5 M3 9h12 M10 4l5 5-5 5',
  trash: 'M3 6h18 M9 6V3h6v3 M5 6l1 15h12l1-15 M10 10v7 M14 10v7',
  users: 'M16 21v-3a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v3 M9 10a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M17 3a4 4 0 0 1 0 7 M22 21v-3a4 4 0 0 0-3-4',
}
</script>

<template>
  <svg class="app-icon" :width="size" :height="size" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    :stroke-width="name === 'more' ? 3.5 : 1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <template v-if="name === 'document'">
      <rect x="4" y="2" width="16" height="20" rx="3" fill="currentColor" stroke="none" />
      <path d="M8 8h8M8 12h8M8 16h5" stroke="white" stroke-width="1.5" />
    </template>
    <path v-else :d="paths[name] || paths.info" />
  </svg>
</template>
