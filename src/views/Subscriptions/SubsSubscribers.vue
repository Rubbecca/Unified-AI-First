<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import ScopeBadge from '@/components/sellingPlans/ScopeBadge.vue'
import SubStatusChip from '@/components/sellingPlans/SubStatusChip.vue'
import { formatMoney } from '@/maropay/money'
import { formatDate, useSellingPlansStore } from '@/stores/useSellingPlans'
import type { ShopperSubscription } from '@/stores/useSellingPlans'
import { countryName } from '@/stores/subscriptions/currency'
import { useSubscriptionOpsStore } from '@/stores/useSubscriptionOps'

// Subscriber list: search and filter by plan, status, rule step and country.

const plans = useSellingPlansStore()
const ops = useSubscriptionOpsStore()
const route = useRoute()
const router = useRouter()
const base = computed(() => `/commerce/${route.params.accountId}/subscriptions`)

const search = ref('')
const plan = ref<string | null>(null)
const status = ref<string | null>(null)
const step = ref<string | null>(null)
const country = ref<string | null>(null)

function statusKey(s: ShopperSubscription): string {
  if (s.blockedReason && s.status !== 'cancelled') return 'blocked'
  return s.status
}

function stepKey(s: ShopperSubscription): string {
  if (!s.ruleId) return 'none'
  if (s.ruleEnded) return s.ruleEnded === 'Sequence complete' ? 'done' : 'ended'
  return (s.ruleStepsDone ?? 0) > 0 ? 'mid' : 'starter'
}

const STEP_LABELS: Record<string, string> = {
  none: 'No rule', starter: 'Before first swap (on starter)', mid: 'Mid sequence', done: 'On refills (rule finished)', ended: 'Rule ended early',
}

const planItems = computed(() => plans.plans.map((p) => ({ title: p.name, value: p.id })))
const statusItems = [
  { title: 'Active', value: 'active' }, { title: 'Paused', value: 'paused' }, { title: 'Payment issue', value: 'payment_issue' },
  { title: 'Blocked', value: 'blocked' }, { title: 'Cancelled', value: 'cancelled' },
]
const stepItems = Object.entries(STEP_LABELS).map(([value, title]) => ({ title, value }))
const countryItems = computed(() => [...new Set(plans.subscriptions.map((s) => s.country ?? 'SE'))].map((c) => ({ title: countryName(c), value: c })))

const rows = computed(() => {
  const term = search.value.trim().toLowerCase()
  return plans.subscriptions.filter((s) => {
    if (term && !`${s.customerName} ${s.customerEmail} ${s.id}`.toLowerCase().includes(term)) return false
    if (plan.value && s.planId !== plan.value) return false
    if (status.value && statusKey(s) !== status.value) return false
    if (step.value && stepKey(s) !== step.value) return false
    if (country.value && (s.country ?? 'SE') !== country.value) return false
    return true
  }).map((s) => ({
    ...s,
    contents: s.status === 'cancelled' ? ops.contentsOf(s.productId, s.variantId, s.qty) : ops.project(s, 1)[0]?.contents ?? '',
    price: s.status === 'cancelled' ? '—' : formatMoney(ops.project(s, 1)[0]?.total ?? { amount: 0, currency: s.currency ?? 'SEK' }),
    step: STEP_LABELS[stepKey(s)],
  }))
})

const hasFilters = computed(() => !!(search.value || plan.value || status.value || step.value || country.value))
function clear(): void {
  search.value = ''
  plan.value = status.value = step.value = country.value = null
}

const headers = [
  { title: 'Subscriber', key: 'customerName', sortable: true },
  { title: 'Plan', key: 'planLabel', sortable: true },
  { title: 'Next order', key: 'contents', sortable: false },
  { title: 'Next date', key: 'nextOrderDate', sortable: true },
  { title: 'Per order', key: 'price', sortable: false, align: 'end' as const },
  { title: 'Rule step', key: 'step', sortable: true },
  { title: 'Country', key: 'country', sortable: true },
  { title: 'Status', key: 'status', sortable: true },
]
</script>

<template>
  <v-card variant="flat" border rounded="lg">
    <div class="d-flex flex-wrap align-center ga-2 pa-4">
      <h2 class="text-h6 font-weight-bold mr-2">Subscribers</h2>
      <ScopeBadge scope="P0" />
      <span class="text-body-2 text-medium-emphasis">{{ rows.length }} of {{ plans.subscriptions.length }}</span>
    </div>
    <div class="filters px-4 pb-3">
      <v-text-field v-model="search" prepend-inner-icon="search" placeholder="Search name, email or id" density="compact" hide-details clearable aria-label="Search subscribers" />
      <v-select v-model="plan" :items="planItems" placeholder="All plans" density="compact" hide-details clearable aria-label="Filter by plan" />
      <v-select v-model="status" :items="statusItems" placeholder="All statuses" density="compact" hide-details clearable aria-label="Filter by status" />
      <v-select v-model="step" :items="stepItems" placeholder="Any rule step" density="compact" hide-details clearable aria-label="Filter by rule step" />
      <v-select v-model="country" :items="countryItems" placeholder="All countries" density="compact" hide-details clearable aria-label="Filter by country" />
      <v-btn v-if="hasFilters" variant="text" class="text-none" @click="clear">Clear</v-btn>
    </div>
    <v-data-table :headers="headers" :items="rows" item-value="id" hover density="comfortable" :items-per-page="25" @click:row="(_: unknown, { item }: { item: { id: string } }) => router.push(`${base}/subscribers/${item.id}`)">
      <template #item.customerName="{ item }">
        <div class="py-2">
          <div class="text-body-2 font-weight-medium text-primary">{{ item.customerName }}</div>
          <div class="text-caption text-medium-emphasis">{{ item.customerEmail }}<template v-if="item.source === 'recharge_import'"> · imported</template></div>
        </div>
      </template>
      <template #item.nextOrderDate="{ item }">{{ formatDate(item.nextOrderDate) }}</template>
      <template #item.country="{ item }">{{ countryName(item.country) }} · {{ item.currency }}</template>
      <template #item.status="{ item }"><SubStatusChip :sub="item" /></template>
    </v-data-table>
  </v-card>
</template>

<style scoped>
.filters {
  display: grid;
  grid-template-columns: 2fr repeat(4, 1fr) auto;
  gap: var(--mp-space-8);
}
@media (max-width: 1000px) {
  .filters { grid-template-columns: 1fr 1fr; }
}
</style>
