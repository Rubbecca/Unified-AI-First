<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import MpEmptyState from '@/components/MpEmptyState.vue'
import ScopeBadge from '@/components/sellingPlans/ScopeBadge.vue'
import { formatDate } from '@/stores/useSellingPlans'
import { EVENT_LABELS, useSubscriptionOpsStore } from '@/stores/useSubscriptionOps'
import type { OpsEventKind } from '@/stores/useSubscriptionOps'

// Automation › Errors: what the renewal automation could not do. "Open now" is
// every live subscription stuck on a failed or blocked charge, plus alerts the
// merchant hasn't dismissed. "History" is the error events from the log.

const ops = useSubscriptionOpsStore()
const route = useRoute()
const base = computed(() => `/commerce/${route.params.accountId}/subscriptions`)

const ERROR_KINDS: OpsEventKind[] = ['payment_failed', 'hard_decline', 'retries_exhausted', 'blocked']
const openAlerts = computed(() => ops.alerts.filter((a) => !a.resolved))
const history = computed(() => ops.events.filter((e) => ERROR_KINDS.includes(e.kind)).slice(0, 100))

function when(iso: string): string {
  return `${formatDate(iso.slice(0, 10))}, ${iso.slice(11, 16)}`
}
</script>

<template>
  <div class="d-flex flex-column ga-5">
    <v-card variant="flat" border rounded="lg">
      <div class="d-flex align-center ga-2 pa-4">
        <h2 class="text-h6 font-weight-bold">Open now</h2>
        <ScopeBadge scope="P0" />
        <span class="text-body-2 text-medium-emphasis">{{ ops.automationErrors.length }} subscription(s) need a fix or are waiting on the customer</span>
      </div>
      <v-table v-if="ops.automationErrors.length" density="comfortable">
        <thead>
          <tr>
            <th class="text-left">Subscriber</th>
            <th class="text-left">Problem</th>
            <th class="text-left">Reason</th>
            <th class="text-left">What happens next</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="e in ops.automationErrors" :key="`${e.subscriptionId}-${e.kind}`">
            <td class="py-2"><router-link :to="`${base}/subscribers/${e.subscriptionId}`" class="text-primary font-weight-medium">{{ e.customer }}</router-link></td>
            <td><v-chip size="small" label color="error" variant="tonal">{{ e.label }}</v-chip></td>
            <td class="text-body-2">{{ e.detail || '—' }}</td>
            <td class="text-body-2">{{ e.nextStep }}<template v-if="e.retryDate"> Next retry {{ formatDate(e.retryDate) }}.</template></td>
          </tr>
        </tbody>
      </v-table>
      <MpEmptyState v-else icon="circle-check" title="Nothing failing" description="Every live subscription renewed or is due to renew normally." />
    </v-card>

    <v-card v-if="openAlerts.length" variant="flat" border rounded="lg">
      <div class="d-flex align-center ga-2 pa-4">
        <h2 class="text-h6 font-weight-bold">Alerts</h2>
        <span class="text-body-2 text-medium-emphasis">Sent to the merchant when a renewal couldn’t run</span>
      </div>
      <v-table density="comfortable">
        <tbody>
          <tr v-for="a in openAlerts" :key="a.id">
            <td class="py-2 text-body-2" style="width: 160px">{{ when(a.at) }}</td>
            <td class="text-body-2">{{ a.text }}</td>
            <td class="text-right">
              <v-btn size="small" variant="text" class="text-none" :to="`${base}/subscribers/${a.subscriptionId}`">Open subscriber</v-btn>
              <v-btn size="small" variant="text" class="text-none" @click="a.resolved = true">Dismiss</v-btn>
            </td>
          </tr>
        </tbody>
      </v-table>
    </v-card>

    <v-card variant="flat" border rounded="lg">
      <div class="d-flex align-center ga-2 pa-4">
        <h2 class="text-h6 font-weight-bold">History</h2>
        <span class="text-body-2 text-medium-emphasis">Failed and blocked charges from the event log</span>
      </div>
      <v-table v-if="history.length" density="comfortable">
        <thead>
          <tr>
            <th class="text-left">When</th>
            <th class="text-left">Event</th>
            <th class="text-left">Subscriber</th>
            <th class="text-left">Detail</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="e in history" :key="e.id">
            <td class="py-2 text-body-2">{{ when(e.at) }}</td>
            <td><v-chip size="small" label variant="tonal">{{ EVENT_LABELS[e.kind] }}</v-chip></td>
            <td class="text-body-2">
              <router-link v-if="e.subscriptionId" :to="`${base}/subscribers/${e.subscriptionId}`">{{ e.customer }}</router-link>
            </td>
            <td class="text-body-2">{{ e.title }}<template v-if="e.detail"> · {{ e.detail }}</template></td>
          </tr>
        </tbody>
      </v-table>
      <p v-else class="text-body-2 text-medium-emphasis px-4 pb-4">No failed charges in the log yet. Set a subscriber’s next charge to decline on Run renewals and process it.</p>
    </v-card>
  </div>
</template>
