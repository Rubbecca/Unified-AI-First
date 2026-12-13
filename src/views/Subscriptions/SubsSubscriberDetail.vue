<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import MpAlert from '@/components/MpAlert.vue'
import MpDialog from '@/components/MpDialog.vue'
import ScopeBadge from '@/components/sellingPlans/ScopeBadge.vue'
import SubStatusChip from '@/components/sellingPlans/SubStatusChip.vue'
import { useToast } from '@/composables/useToast'
import { formatMoney } from '@/maropay/money'
import { useCommerceStore } from '@/stores/useCommerce'
import { DEMO_SHOPPER, STARTER_KIT_ID, CALM_ID, formatDate, frequencyLabel, useSellingPlansStore } from '@/stores/useSellingPlans'
import { countryName } from '@/stores/subscriptions/currency'
import { useSubscriptionOpsStore } from '@/stores/useSubscriptionOps'

// Subscriber detail (merchant): timeline of orders and rule steps, the next
// orders after rules, and every change a merchant makes by hand today in
// Recharge — next date (with one-click "move a month ahead"), product,
// quantity, frequency, pause, cancel, reactivate — plus payment status.

const route = useRoute()
const plans = useSellingPlansStore()
const ops = useSubscriptionOpsStore()
const commerce = useCommerceStore()
const toast = useToast()
const base = computed(() => `/commerce/${route.params.accountId}/subscriptions`)

const id = computed(() => String(route.params.subscriptionId ?? ''))
const sub = computed(() => plans.subscriptionById(id.value))
const rule = computed(() => ops.ruleById(sub.value?.ruleId))
const upcoming = computed(() => (sub.value ? ops.project(sub.value, 4) : []))
const renewsAs = computed(() => (sub.value ? ops.renewsAsFor(sub.value) : ''))
const blockedUntil = computed(() => (sub.value ? ops.cancelBlockedUntil(sub.value) : null))

const timeline = computed(() => {
  const s = sub.value
  if (!s) return []
  const orders = commerce.orders.flatMap((o) => o.lineItems
    .filter((li) => li.subscription?.subscriptionId === s.id)
    .map((li) => ({ at: `${o.date}T12:00:00.000Z`, kind: 'order' as const, title: `Order ${o.orderNumber}: ${li.product} × ${li.qty}`, detail: `${o.total} ${o.currency} incl. ${o.shipping} shipping · ${o.fulfillmentStatus}`, actor: 'system' })))
  const acts = s.activity.map((a) => ({ at: a.at, kind: a.action.toLowerCase().includes('rule') ? ('rule' as const) : ('activity' as const), title: a.action, detail: a.detail ?? '', actor: a.actor }))
  return [...orders, ...acts].sort((a, b) => b.at.localeCompare(a.at))
})

// ── Edits ──
const nextDate = ref('')
const productChoice = ref('')
const qty = ref(1)
const freq = ref('1-month')
watch(sub, (s) => {
  if (!s) return
  nextDate.value = s.nextOrderDate
  productChoice.value = `${s.productId}:${s.variantId ?? ''}`
  qty.value = s.qty
  freq.value = `${s.frequency.count}-${s.frequency.unit}`
}, { immediate: true })

const productItems = computed(() => [
  { title: 'Calm Blend (Can)', value: `${CALM_ID}:1` },
  { title: 'Calm Blend (Bag (refill))', value: `${CALM_ID}:2` },
  { title: 'Calm Blend Starter Kit', value: `${STARTER_KIT_ID}:` },
])
const freqItems = [
  { title: 'Every month', value: '1-month' }, { title: 'Every 2 months', value: '2-month' }, { title: 'Every 3 months', value: '3-month' },
]

function saveDate(): void {
  if (!sub.value || nextDate.value === sub.value.nextOrderDate) return
  ops.moveDate(sub.value.id, nextDate.value)
  toast.success(`Next order moved to ${formatDate(nextDate.value)}`)
}
function monthAhead(): void {
  if (!sub.value) return
  ops.moveMonthAhead(sub.value.id)
  toast.success(`Next order moved to ${formatDate(sub.value.nextOrderDate)}`)
}
function saveProduct(): void {
  if (!sub.value) return
  const [p, v] = productChoice.value.split(':')
  const variantId = v ? Number(v) : undefined
  if (Number(p) === sub.value.productId && variantId === sub.value.variantId) return
  const hadRule = !!sub.value.ruleId && !sub.value.ruleEnded
  ops.changeProduct(sub.value.id, Number(p), variantId, 'merchant')
  toast.success(hadRule ? 'Product changed. The renewal rule ended for this subscriber.' : 'Product changed')
}
function saveQty(): void {
  if (sub.value) ops.merchantQuantity(sub.value.id, qty.value)
}
function saveFreq(): void {
  if (!sub.value) return
  const [count, unit] = freq.value.split('-')
  ops.merchantFrequency(sub.value.id, { count: Number(count), unit: unit as 'month' | 'week' })
}

const confirmCancel = ref(false)
const cancelReason = ref('Customer asked by email')
function doCancel(): void {
  if (!sub.value) return
  ops.merchantCancel(sub.value.id, cancelReason.value)
  confirmCancel.value = false
  toast.success('Subscription cancelled')
}
function sendCardLink(): void {
  if (!sub.value) return
  ops.emit('email', 'Card update link sent (Maropost Marketing)', sub.value, { detail: 'Link opens the payment method in the shopper portal' })
  toast.success('Card update link sent (mock email)')
}

const portalLink = computed(() => (sub.value?.customerEmail === DEMO_SHOPPER.email
  ? `/accounts/${route.params.accountId}/sales_channels/neelam-store/storefront/account/subscriptions/${sub.value.id}`
  : null))
</script>

<template>
  <div v-if="!sub" class="pa-6">
    <p>We couldn’t find that subscriber.</p>
    <v-btn variant="text" :to="`${base}/subscribers`">Back to subscribers</v-btn>
  </div>

  <div v-else class="d-flex flex-column ga-5">
    <div class="d-flex flex-wrap align-center ga-3">
      <v-btn icon="arrow-left" variant="text" :to="`${base}/subscribers`" aria-label="Back to subscribers" />
      <div class="flex-grow-1">
        <div class="d-flex align-center ga-2">
          <h2 class="text-h6 font-weight-bold">{{ sub.customerName }}</h2>
          <SubStatusChip :sub="sub" />
          <ScopeBadge scope="P0" />
        </div>
        <div class="text-body-2 text-medium-emphasis">
          {{ sub.customerEmail }} · {{ countryName(sub.country) }} · charges in {{ sub.currency ?? 'SEK' }} · {{ sub.id }}<template v-if="sub.source === 'recharge_import'"> · imported from Recharge</template>
        </div>
      </div>
      <v-btn v-if="portalLink" variant="outlined" class="text-none" prepend-icon="external-link" :href="portalLink" target="_blank">Open shopper portal</v-btn>
    </div>

    <MpAlert v-if="sub.blockedReason && sub.status !== 'cancelled'" tone="error" :title="`Renewal blocked: ${sub.blockedReason}`">
      {{ sub.variantTitle ?? 'The variant' }} is no longer in the catalogue, so the next charge won’t run. Change the product below to unblock it.
    </MpAlert>

    <div class="cards">
      <v-card variant="flat" border rounded="lg" class="pa-4">
        <div class="text-overline">Next order</div>
        <template v-if="upcoming[0]">
          <div class="text-h6">{{ formatDate(upcoming[0].date) }}</div>
          <div class="text-body-2">{{ upcoming[0].contents }}</div>
          <div class="text-body-2 text-medium-emphasis">{{ formatMoney(upcoming[0].total) }} incl. {{ formatMoney(upcoming[0].shipping) }} shipping</div>
          <div class="text-caption text-medium-emphasis">{{ ops.shippingLabel(sub.country) }}</div>
        </template>
        <div v-else class="text-body-2 text-medium-emphasis">No upcoming orders</div>
      </v-card>

      <v-card variant="flat" border rounded="lg" class="pa-4">
        <div class="text-overline">Renews as <ScopeBadge scope="P0" /></div>
        <div class="text-body-2">{{ renewsAs || '—' }}</div>
        <div class="text-caption text-medium-emphasis mt-1">{{ sub.planLabel }} · {{ frequencyLabel(sub.frequency) }} · {{ sub.discountPct }}% off<template v-if="sub.segment"> · segment {{ sub.segment }} (+{{ ops.segmentPct(sub) }}%)</template></div>
        <div v-if="sub.saveOffer?.ordersLeft" class="text-caption text-success">Save offer: {{ sub.saveOffer.pct }}% off {{ sub.saveOffer.ordersLeft }} more order(s)</div>
      </v-card>

      <v-card variant="flat" border rounded="lg" class="pa-4">
        <div class="text-overline">Renewal rule</div>
        <template v-if="rule">
          <router-link :to="`${base}/automation/rules/${rule.id}`" class="text-body-2 font-weight-medium text-primary">{{ rule.name }}</router-link>
          <div class="text-body-2">Version {{ sub.ruleVersion ?? 1 }} · {{ sub.ruleStepsDone ?? 0 }} step(s) applied</div>
          <div class="text-caption" :class="sub.ruleEnded ? 'text-medium-emphasis' : 'text-primary'">
            {{ sub.ruleEnded ? `Ended: ${sub.ruleEnded}` : `Next rule order count: ${ops.ruleOrderCount(sub)}` }}
          </div>
          <div v-if="sub.skippedOrders" class="text-caption text-medium-emphasis">{{ sub.skippedOrders }} skip(s): {{ ops.ruleSettings.skipDoesNotAdvance ? 'not counted' : 'counted' }} for the step</div>
        </template>
        <div v-else class="text-body-2 text-medium-emphasis">No rule</div>
      </v-card>

      <v-card variant="flat" border rounded="lg" class="pa-4">
        <div class="text-overline">Payment <ScopeBadge scope="P0" /></div>
        <div class="text-body-2">{{ sub.paymentMethod }} <span class="text-caption text-medium-emphasis">(saved card, mock)</span></div>
        <template v-if="sub.recovery">
          <div class="text-body-2" :class="sub.recovery.state === 'recovered' ? 'text-success' : 'text-error'">
            {{ { retrying: 'Retrying', hard_decline: 'Hard decline: no retry', recovered: 'Recovered', exhausted: 'Retries used up' }[sub.recovery.state] }}
            <template v-if="sub.recovery.state !== 'recovered'"> · {{ sub.recovery.attempts }} failed attempt(s)</template>
          </div>
          <div v-if="sub.recovery.declineReason && sub.recovery.state !== 'recovered'" class="text-caption text-medium-emphasis">{{ sub.recovery.declineReason }}</div>
          <div v-if="sub.recovery.nextRetryDate && sub.recovery.state === 'retrying'" class="text-caption">Next retry {{ formatDate(sub.recovery.nextRetryDate) }}</div>
          <v-btn v-if="sub.status === 'payment_issue'" size="small" variant="tonal" class="text-none mt-2" @click="sendCardLink">Send card update link</v-btn>
        </template>
        <div v-else class="text-caption text-success">No failed payments</div>
        <div class="text-caption text-medium-emphasis mt-1">
          Minimum commitment:
          <template v-if="!sub.minimumMonths">none</template>
          <template v-else-if="blockedUntil">{{ sub.minimumMonths }} months, cancel allowed from {{ formatDate(blockedUntil) }}</template>
          <template v-else>{{ sub.minimumMonths }} months, reached</template>
        </div>
      </v-card>
    </div>

    <v-card variant="flat" border rounded="lg" class="pa-5">
      <h3 class="text-subtitle-1 font-weight-bold mb-3">Change this subscription</h3>
      <div class="edits">
        <div class="edit">
          <v-text-field v-model="nextDate" type="date" label="Next order date" hide-details density="compact" :disabled="sub.status === 'cancelled'" />
          <v-btn variant="outlined" class="text-none" :disabled="nextDate === sub.nextOrderDate" @click="saveDate">Save date</v-btn>
          <v-btn color="primary" variant="tonal" class="text-none" prepend-icon="calendar-plus" :disabled="sub.status === 'cancelled'" @click="monthAhead">Move a month ahead</v-btn>
        </div>
        <div class="edit">
          <v-select v-model="productChoice" :items="productItems" label="Product" hide-details density="compact" />
          <v-btn variant="outlined" class="text-none" @click="saveProduct">Change product</v-btn>
          <span v-if="sub.ruleId && !sub.ruleEnded" class="text-caption text-medium-emphasis">Ends the renewal rule for this subscriber.</span>
        </div>
        <div class="edit">
          <v-text-field v-model.number="qty" type="number" min="1" label="Quantity per delivery" hide-details density="compact" />
          <v-btn variant="outlined" class="text-none" :disabled="qty === sub.qty" @click="saveQty">Change quantity</v-btn>
        </div>
        <div class="edit">
          <v-select v-model="freq" :items="freqItems" label="Frequency" hide-details density="compact" />
          <v-btn variant="outlined" class="text-none" @click="saveFreq">Change frequency</v-btn>
        </div>
      </div>
      <v-divider class="my-4" />
      <div class="d-flex flex-wrap ga-2">
        <v-btn v-if="sub.status === 'paused'" variant="outlined" class="text-none" prepend-icon="play" @click="ops.merchantResume(sub.id)">Resume</v-btn>
        <v-btn v-else-if="sub.status !== 'cancelled'" variant="outlined" class="text-none" prepend-icon="pause" @click="ops.merchantPause(sub.id, 1)">Pause 1 delivery</v-btn>
        <v-btn v-if="sub.status !== 'cancelled'" variant="outlined" color="error" class="text-none" prepend-icon="x-circle" @click="confirmCancel = true">Cancel subscription</v-btn>
        <v-btn v-else color="primary" variant="flat" class="text-none" prepend-icon="rotate-ccw" @click="ops.reactivate(sub.id, 'merchant')">Reactivate</v-btn>
        <v-btn variant="text" class="text-none" prepend-icon="fast-forward" :disabled="sub.status === 'cancelled'" @click="ops.processCharge(sub.id)">Process next charge now (demo)</v-btn>
      </div>
    </v-card>

    <v-card variant="flat" border rounded="lg" class="pa-5">
      <h3 class="text-subtitle-1 font-weight-bold mb-2">Upcoming orders, after rules</h3>
      <v-table density="compact">
        <thead><tr><th class="text-left">Date</th><th class="text-left">Order</th><th class="text-left">Contents</th><th class="text-right">Total</th></tr></thead>
        <tbody>
          <tr v-for="u in upcoming" :key="u.date">
            <td>{{ formatDate(u.date) }}</td>
            <td>#{{ u.orderNumber }}</td>
            <td>{{ u.contents }}<span v-for="a in u.addOns" :key="a" class="text-caption"> + {{ a }}</span><div v-if="u.ruleNote" class="text-caption text-primary">{{ u.ruleNote }}</div></td>
            <td class="text-right">{{ formatMoney(u.total) }}</td>
          </tr>
        </tbody>
      </v-table>
    </v-card>

    <v-card variant="flat" border rounded="lg" class="pa-5">
      <h3 class="text-subtitle-1 font-weight-bold mb-2">Timeline</h3>
      <ol class="timeline">
        <li v-for="(t, i) in timeline" :key="i" :class="`timeline__item--${t.kind}`">
          <span class="text-caption text-medium-emphasis timeline__when">{{ formatDate(t.at.slice(0, 10)) }}</span>
          <span>
            <strong class="text-body-2">{{ t.title }}</strong>
            <span class="text-caption text-medium-emphasis"> · {{ t.actor }}</span>
            <div v-if="t.detail" class="text-caption text-medium-emphasis">{{ t.detail }}</div>
          </span>
        </li>
      </ol>
    </v-card>

    <MpDialog v-model="confirmCancel" title="Cancel this subscription?" size="sm">
      <MpAlert v-if="blockedUntil" tone="warning" class="mb-3">
        The minimum commitment runs until {{ formatDate(blockedUntil) }}. Shoppers can’t cancel before then; as the merchant you can override it.
      </MpAlert>
      <v-text-field v-model="cancelReason" label="Reason" hide-details />
      <template #footer>
        <v-btn variant="text" class="text-none" @click="confirmCancel = false">Keep it</v-btn>
        <v-btn color="error" variant="flat" class="text-none" @click="doCancel">Cancel subscription</v-btn>
      </template>
    </MpDialog>
  </div>
</template>

<style scoped>
.cards {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: var(--mp-space-12);
}
.edits {
  display: flex;
  flex-direction: column;
  gap: var(--mp-space-12);
}
.edit {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--mp-space-8);
}
.edit > .v-input {
  max-width: 260px;
}
.timeline {
  list-style: none;
  margin: 0;
  padding: 0;
}
.timeline li {
  display: grid;
  grid-template-columns: 110px 1fr;
  gap: var(--mp-space-12);
  padding: var(--mp-space-8) 0 var(--mp-space-8) var(--mp-space-12);
  border-left: 3px solid rgb(var(--v-theme-on-surface), 0.12);
}
.timeline__item--order {
  border-left-color: rgb(var(--v-theme-success)) !important;
}
.timeline__item--rule {
  border-left-color: rgb(var(--v-theme-primary)) !important;
}
</style>
