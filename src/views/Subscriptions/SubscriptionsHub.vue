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

// Commerce › Subscriptions module. One hub, two shells picked by route meta:
// "Subscriptions" (overview + subscribers) and "Automation" (renewal rules,
// renewal runs and automation errors). Plans have their own page; settings live
// in app Settings and the emails in Marketing › Transactional Email.

const route = useRoute()
const ops = useSubscriptionOpsStore()
const toast = useToast()
const base = computed(() => `/commerce/${route.params.accountId}/subscriptions`)
const shell = computed(() => (route.meta.subsShell === 'automation' ? 'automation' : 'subscriptions'))
const errorCount = computed(() => ops.automationErrors.length)

const tabs = computed(() => shell.value === 'automation'
  ? [
      { label: 'Rules', to: `${base.value}/automation/rules` },
      { label: 'Run renewals', to: `${base.value}/automation/renewals` },
      { label: errorCount.value ? `Errors (${errorCount.value})` : 'Errors', to: `${base.value}/automation/errors` },
    ]
  : [
      { label: 'Overview', to: base.value, exact: true },
      { label: 'Subscribers', to: `${base.value}/subscribers` },
    ])

const header = computed(() => shell.value === 'automation'
  ? { title: 'Automation', subtitle: 'Renewal rules, renewal runs and anything that failed along the way.' }
  : { title: 'Subscriptions', subtitle: 'Who is subscribed, what they get next and what needs attention.' })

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
      :title="header.title"
      :subtitle="header.subtitle"
    >
      <template #actions>
        <span class="text-caption text-medium-emphasis hub-clock" :class="{ 'hub-clock--sim': simulated }">
          <v-icon size="14" icon="calendar-clock" /> Today: {{ formatDate(today()) }}<template v-if="simulated"> (simulated, +{{ clockOffsetDays }} days)</template>
        </span>
        <v-btn variant="text" class="text-none" prepend-icon="settings" :to="`/accounts/${route.params.accountId}/settings/subscriptions`">Settings</v-btn>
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
