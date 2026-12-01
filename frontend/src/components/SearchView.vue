<script setup lang="ts">
import DocHitList from './DocHitList.vue'
import type { DocHit, SearchOptions, Workspace } from '../api'

/**
 * 搜索结果视图。搜索框在导航栏，结果显示在正文区 ——
 * 这样搜到一半还能继续看结果，不会被弹窗挡住。
 */
const props = defineProps<{
  keyword: string
  hits: DocHit[]
  loading: boolean
  options: SearchOptions
  workspaces: Workspace[]
}>()

const emit = defineEmits<{
  (e: 'open', hit: DocHit): void
  (e: 'clear'): void
  (e: 'filters', options: SearchOptions): void
}>()
</script>

<template>
  <div class="search-view">
    <div class="search-head">
      <h2>搜索「{{ props.keyword }}」</h2>
      <span class="search-count">
        {{ props.loading ? '搜索中…' : `共 ${props.hits.length} 条结果` }}
      </span>
      <button class="search-clear" @click="emit('clear')">退出搜索</button>
    </div>
    <div class="workflow-actions search-filters">
      <label>空间
        <select :value="options.workspaceId || 0" @change="emit('filters', { ...options, workspaceId: Number(($event.target as HTMLSelectElement).value) || undefined })">
          <option :value="0">全部可见文档</option>
          <option v-for="space in workspaces" :key="space.id" :value="space.id">{{ space.name }}</option>
        </select>
      </label>
      <label>更新时间
        <select :value="options.days || 0" @change="emit('filters', { ...options, days: Number(($event.target as HTMLSelectElement).value) || undefined })">
          <option :value="0">不限</option><option :value="7">最近 7 天</option><option :value="30">最近 30 天</option><option :value="90">最近 90 天</option>
        </select>
      </label>
    </div>

    <div v-if="props.loading" class="home-empty">搜索中…</div>
    <DocHitList v-else-if="props.hits.length" :hits="props.hits" :keyword="props.keyword" @open="emit('open', $event)" />
    <div v-else class="home-empty">没有匹配的文档，换个关键词试试</div>

    <p class="search-tip">同时搜索文档标题与正文内容；正文命中会显示关键词所在的上下文片段</p>
  </div>
</template>
