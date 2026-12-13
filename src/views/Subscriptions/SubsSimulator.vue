<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import MpAlert from '@/components/MpAlert.vue'
import ScopeBadge from '@/components/sellingPlans/ScopeBadge.vue'
import SubStatusChip from '@/components/sellingPlans/SubStatusChip.vue'
import { useToast } from '@/composables/useToast'
import { formatMoney } from '@/maropay/money'
import { formatDate, today, useSellingPlansStore } from '@/stores/useSellingPlans'
import { EVENT_LABELS, useSubscriptionOpsStore } from '@/stores/useSubscriptionOps'
import type { OpsEventKind } from '@/stores/useSubscriptionOps'
import type { ShopperSubscription } from '@/stores/useSellingPlans'

// Run renewals / advance time: the demo control for automation. Pick
// subscribers, set what their next charge will do, and process it. The clock
// moves to each charge date. Every action lands in the event log below.

const ops = useSubscriptionOpsStore()
const plans = useSellingPlansStore()
const toast = useToast()
const route = useRoute()
const base = computed(() => `/commerce/${route.params.accountId}/subscriptions`)

const search = ref('')
const onlyDue = ref(false)
const selected = ref<string[]>([])

const rows = computed(() => {
  const term = search.value.trim().toLowerCase()
  return plans.subscriptions
    .filter((s) => s.status !== 'cancelled')
    .filter((s) => !term || s.customerName.toLowerCase().includes(term) || s.id.includes(term))
    .filter((s) => !onlyDue.value || (ops.nextAttemptDate(s) && ops.nextAttemptDate(s) <= today()))
    .map((s) => ({ s, next: ops.project(s, 1)[0] }))
    .sort((a, b) => ops.nextAttemptDate(a.s).localeCompare(ops.nextAttemptDate(b.s)))
})

const outcomes = [
  { title: 'Succeeds', value: 'success' },
  { title: 'Soft decline (retry)', value: 'soft_decline' },
  { title: 'Hard decline', value: 'hard_decline' },
]

function ruleStep(s: ShopperSubscription): string {
  if (!s.ruleId) return 'No rule'
  const r = ops.ruleById(s.ruleId)
  if (s.ruleEnded) return `${r?.name ?? s.ruleId}: ended (${s.ruleEnded})`
  return `${r?.name ?? s.ruleId} v${s.ruleVersion ?? 1}: ${s.ruleStepsDone ?? 0} step(s) done`
}

const lastResults = ref<string[]>([])

function processSelected(): void {
  if (!selected.value.length) return
  const ids = [...selected.value].sort((a, b) => ops.nextAttemptDate(plans.subscriptionById(a)!).localeCompare(ops.nextAttemptDate(plans.subscriptionById(b)!)))
  lastResults.value = ids.map((id) => ops.processCharge(id))
  toast.success(`Processed ${ids.length} charge(s)`)
  selected.value = []
}

function runDue(): void {
  lastResults.value = ops.runDue()
  toast.success(lastResults.value.length ? `Ran ${lastResults.value.length} due renewal(s)` : 'Nothing due today')
}

const customDays = ref(30)

// ── Event log ──
const kindFilter = ref<OpsEventKind | 'all'>('all')
const kindItems = computed(() => [{ title: 'All events', value: 'all' }, ...Object.entries(EVENT_LABELS).map(([value, title]) => ({ title, value }))])
const shownEvents = computed(() => ops.events.filter((e) => kindFilter.value === 'all' || e.kind === kindFilter.value).slice(0, 120))
const openAlerts = computed(() => ops.alerts.filter((a) => !a.resolved))

function tone(kind: OpsEventKind): string {
  if (['payment_failed', 'hard_decline', 'blocked', 'retries_exhausted', 'cancelled'].includes(kind)) return 'danger'
  if (['rule_applied', 'rule_version', 'rule_ended'].includes(kind)) return 'brand'
  if (['payment_recovered', 'charged', 'minimum_reached', 'reactivated'].includes(kind)) return 'success'
  return 'neutral'
}
</script>

<template>
  <div class="d-flex flex-column ga-5">
    <MpAlert v-if="ops.automationErrors.length || openAlerts.length" tone="error" title="Automation errors">
      {{ ops.automationErrors.length }} subscription(s) can’t renew as planned. <router-link :to="`${base}/automation/errors`">View errors</router-link>
    </MpAlert>

    <v-card variant="flat" border rounded="lg" class="pa-5">
      <div class="d-flex flex-wrap align-center ga-3">
        <div class="flex-grow-1">
          <div class="d-flex align-center ga-2">
            <h2 class="text-h6 font-weight-bold">Run renewals / advance time</h2>
            <ScopeBadge scope="P0" />
          </div>
          <p class="text-body-2 text-medium-emphasis mb-0">
            Demo control. Today is <strong>{{ formatDate(today()) }}</strong>. Processing a charge moves the clock to its date, charges it (mock), creates the renewal order and runs the renewal rule.
          </p>
        </div>
        <v-btn-group variant="outlined" density="comfortable" divided>
          <v-btn class="text-none" @click="ops.advanceDays(1)">+1 day</v-btn>
          <v-btn class="text-none" @click="ops.advanceDays(7)">+1 week</v-btn>
          <v-btn class="text-none" @click="ops.advanceDays(30)">+30 days</v-btn>
        </v-btn-group>
        <div class="d-flex align-center ga-1">
          <v-text-field v-model.number="customDays" type="number" min="1" density="compact" hide-details style="width: 88px" aria-label="Days to advance" />
          <v-btn variant="outlined" class="text-none" @click="ops.advanceDays(customDays)">Advance</v-btn>
        </div>
        <v-btn variant="tonal" color="primary" class="text-none" prepend-icon="play" @click="runDue">Run all due today</v-btn>
      </div>
    </v-card>

    <v-card variant="flat" border rounded="lg">
      <div class="d-flex flex-wrap align-center ga-3 pa-4">
        <v-text-field v-model="search" prepend-inner-icon="search" placeholder="Search subscribers" density="compact" hide-details style="max-width: 280px" aria-label="Search subscribers" />
        <v-checkbox v-model="onlyDue" label="Only due by today" hide-details density="compact" />
        <v-spacer />
        <span class="text-body-2">{{ selected.length }} selected</span>
        <v-btn color="primary" variant="flat" class="text-none" prepend-icon="fast-forward" :disabled="!selected.length" @click="processSelected">
          Process next charge for selected
        </v-btn>
      </div>
      <MpAlert v-if="lastResults.length" tone="success" class="mx-4 mb-3" dismissible @dismiss="lastResults = []">
        <div v-for="r in lastResults" :key="r">{{ r }}</div>
      </MpAlert>
      <v-table density="comfortable">
        <thead>
          <tr>
            <th style="width: 48px"><span class="d-sr-only">Select</span></th>
            <th class="text-left">Subscriber</th>
            <th class="text-left">Next order</th>
            <th class="text-left">Next charge</th>
            <th class="text-left">Renewal rule</th>
            <th class="text-left">Status</th>
            <th class="text-left" style="width: 210px">Next charge will</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="{ s, next } in rows" :key="s.id">
            <td><v-checkbox-btn v-model="selected" :value="s.id" :aria-label="`Select ${s.customerName}`" /></td>
            <td class="py-2">
              <router-link :to="`${base}/subscribers/${s.id}`" class="text-primary text-decoration-none font-weight-medium">{{ s.customerName }}</router-link>
              <div class="text-caption text-medium-emphasis">{{ s.planLabel }} · {{ s.country }} · {{ s.currency }}</div>
            </td>
            <td class="text-body-2">
              {{ next?.contents ?? '—' }}
              <div v-if="next?.ruleNote" class="text-caption text-primary">{{ next.ruleNote }}</div>
            </td>
            <td class="text-body-2">
              {{ formatDate(ops.nextAttemptDate(s)) }}
              <div class="text-caption text-medium-emphasis"><template v-if="next">{{ formatMoney(next.total) }} incl. shipping</template><template v-if="s.recovery?.state === 'retrying'"> · retry {{ s.recovery.attempts }}</template></div>
            </td>
            <td class="text-caption">{{ ruleStep(s) }}</td>
            <td><SubStatusChip :sub="s" /></td>
            <td>
              <v-select v-model="s.nextChargeOutcome" :items="outcomes" density="compact" hide-details :aria-label="`Next charge outcome for ${s.customerName}`" />
            </td>
          </tr>
        </tbody>
      </v-table>
    </v-card>

    <v-card variant="flat" border rounded="lg">
      <div class="d-flex flex-wrap align-center ga-3 pa-4">
        <h2 class="text-h6 font-weight-bold flex-grow-1">Event log</h2>
        <v-select v-model="kindFilter" :items="kindItems" density="compact" hide-details style="max-width: 220px" aria-label="Filter events" />
      </div>
      <p v-if="!shownEvents.length" class="px-4 pb-4 text-body-2 text-medium-emphasis">
        No events yet. Process a charge above, or buy a subscription on the storefront.
      </p>
      <ol v-else class="log">
        <li v-for="e in shownEvents" :key="e.id" class="log__row">
          <span class="log__when text-caption text-medium-emphasis">{{ formatDate(e.at.slice(0, 10)) }}</span>
          <span class="log__kind" :class="`log__kind--${tone(e.kind)}`">{{ EVENT_LABELS[e.kind] }}</span>
          <span class="log__what">
            <strong class="text-body-2">{{ e.title }}</strong>
            <span v-if="e.customer" class="text-body-2"> · <router-link :to="`${base}/subscribers/${e.subscriptionId}`" class="text-primary">{{ e.customer }}</router-link></span>
            <span v-if="e.orderNumber" class="text-body-2 text-medium-emphasis"> · Order {{ e.orderNumber }}</span>
            <div v-if="e.detail" class="text-caption text-medium-emphasis">{{ e.detail }}</div>
          </span>
        </li>
      </ol>
    </v-card>
  </div>
</template>

<style scoped>
.log {
  list-style: none;
  margin: 0;
  padding: 0 var(--mp-space-16) var(--mp-space-16);
}
.log__row {
  display: grid;
  grid-template-columns: 96px 140px 1fr;
  gap: var(--mp-space-12);
  align-items: start;
  padding: var(--mp-space-8) 0;
  border-top: 1px solid rgb(var(--v-theme-on-surface), 0.08);
}
.log__kind {
  justify-self: start;
  padding: 1px var(--mp-space-8);
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  background: rgb(var(--v-theme-on-surface), 0.08);
}
.log__kind--danger { background: rgb(var(--v-theme-error), 0.12); color: rgb(var(--v-theme-error)); }
.log__kind--brand { background: rgb(var(--v-theme-primary), 0.12); color: rgb(var(--v-theme-primary)); }
.log__kind--success { background: rgb(var(--v-theme-success), 0.12); color: rgb(var(--v-theme-success)); }
</style>
