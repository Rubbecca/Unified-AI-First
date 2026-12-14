<script setup lang="ts">
import { computed } from 'vue'
import type { ScopeTag } from '@/stores/useSubscriptionOps'

// Scope badge for the subscriptions prototype: P0 / P1 / P2.
const props = defineProps<{ scope: ScopeTag }>()
const tone = computed(() => ({ P0: 'p0', P1: 'p1', P2: 'p2' } as const)[props.scope])
const title = computed(() => ({
  P0: 'P0: needed for launch',
  P1: 'P1: soon after launch',
  P2: 'P2: later',
})[props.scope])
</script>

<template>
  <span class="scope-badge" :class="`scope-badge--${tone}`" :title="title">{{ scope }}</span>
</template>

<style scoped>
.scope-badge {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 var(--mp-space-8);
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.02em;
  white-space: nowrap;
  vertical-align: middle;
}
.scope-badge--p0 { background: rgb(var(--v-theme-error), 0.12); color: rgb(var(--v-theme-error)); }
.scope-badge--p1 { background: rgb(var(--v-theme-warning), 0.16); color: rgb(var(--v-theme-on-surface)); }
.scope-badge--p2 { background: rgb(var(--v-theme-info), 0.12); color: rgb(var(--v-theme-info)); }
</style>
