<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import MpPageHeader from '@/components/MpPageHeader.vue'
import MpRowActionsMenu from '@/components/MpRowActionsMenu.vue'
import MpMenuItem from '@/components/MpMenuItem.vue'
import { useToast } from '@/composables/useToast'
import { formatDate, today } from '@/stores/useSellingPlans'
import { useSubscriptionOpsStore } from '@/stores/useSubscriptionOps'
import { clockOffsetDays } from '@/stores/subscriptions/clock'

// Subscriptions hub (pilot merchant / Recharge parity build): every merchant screen for
// running subscriptions sits under one header with tabs. Plans stay on
// Products › Subscription plans; this is the operations side.

const route = useRoute()
const ops = useSubscriptionOpsStore()
const toast = useToast()
const base = computed(() => `/commerce/${route.params.accountId}/subscriptions`)

const tabs = computed(() => [
  { label: 'Overview', to: base.value, exact: true },
  { label: 'Subscribers', to: `${base.value}/subscribers` },
  { label: 'Rules', to: `${base.value}/rules` },
  { label: 'Run renewals', to: `${base.value}/simulator` },
  { label: 'Messages', to: `${base.value}/messages` },
  { label: 'Migration', to: `${base.value}/migration` },
  { label: 'Settings', to: `${base.value}/settings` },
  { label: 'More', to: `${base.value}/more` },
])

const simulated = computed(() => clockOffsetDays.value !== 0)

function reset(): void {
  ops.resetAll()
  toast.success('Demo data reset to the pilot seed')
}
</script>

<template>
  <div class="d-flex flex-column ga-5">
    <MpPageHeader
      eyebrow="Commerce · Subscriptions"
      title="Subscriptions"
      subtitle="Run subscriptions for Northleaf Nutrition: renewal rules, subscribers, failed payments, messages and migration from Recharge."
    >
      <template #actions>
        <span class="text-caption text-medium-emphasis hub-clock" :class="{ 'hub-clock--sim': simulated }">
          <v-icon size="14" icon="calendar-clock" /> Today: {{ formatDate(today()) }}<template v-if="simulated"> (simulated, +{{ clockOffsetDays }} days)</template>
        </span>
        <v-btn variant="outlined" class="text-none" prepend-icon="layers" :to="`/commerce/${route.params.accountId}/subscription-plans`">Plans</v-btn>
        <MpRowActionsMenu ariaLabel="More actions">
          <MpMenuItem title="Reset demo to pilot seed" icon="rotate-ccw" @click="reset" />
        </MpRowActionsMenu>
      </template>
      <template #tabs>
        <v-tabs density="compact" color="primary" show-arrows aria-label="Subscriptions sections">
          <v-tab v-for="t in tabs" :key="t.to" :to="t.to" :exact="t.exact" class="text-none">{{ t.label }}</v-tab>
        </v-tabs>
      </template>
    </MpPageHeader>

    <router-view />
  </div>
</template>

<style scoped>
.hub-clock {
  display: inline-flex;
  align-items: center;
  gap: var(--mp-space-4);
}
.hub-clock--sim {
  color: rgb(var(--v-theme-warning)) !important;
  font-weight: 600;
}
</style>
