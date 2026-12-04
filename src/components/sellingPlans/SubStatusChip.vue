<script setup lang="ts">
import { computed } from 'vue'
import type { ShopperSubscription } from '@/stores/useSellingPlans'

// Subscription status for merchant tables: status, plus a blocked charge or recovery state.
const props = defineProps<{ sub: Pick<ShopperSubscription, 'status' | 'blockedReason' | 'recovery'> }>()

const view = computed(() => {
  const s = props.sub
  if (s.blockedReason && s.status !== 'cancelled') return { label: s.blockedReason, tone: 'danger' }
  if (s.status === 'payment_issue') return s.recovery?.state === 'hard_decline' ? { label: 'Hard decline', tone: 'danger' } : { label: `Retrying${s.recovery?.attempts ? ` (${s.recovery.attempts})` : ''}`, tone: 'warning' }
  return ({ active: { label: 'Active', tone: 'success' }, paused: { label: 'Paused', tone: 'warning' }, cancelled: { label: 'Cancelled', tone: 'neutral' } } as Record<string, { label: string; tone: string }>)[s.status] ?? { label: s.status, tone: 'neutral' }
})
</script>

<template>
  <span class="sub-chip" :class="`sub-chip--${view.tone}`">{{ view.label }}</span>
</template>

<style scoped>
.sub-chip {
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 var(--mp-space-8);
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}
.sub-chip--success { background: rgb(var(--v-theme-success), 0.12); color: rgb(var(--v-theme-success)); }
.sub-chip--warning { background: rgb(var(--v-theme-warning), 0.16); color: rgb(var(--v-theme-on-surface)); }
.sub-chip--danger { background: rgb(var(--v-theme-error), 0.12); color: rgb(var(--v-theme-error)); }
.sub-chip--neutral { background: rgb(var(--v-theme-on-surface), 0.08); color: rgb(var(--v-theme-on-surface), 0.75); }
</style>
