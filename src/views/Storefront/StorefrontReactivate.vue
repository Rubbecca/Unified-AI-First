<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import { formatMoney } from '@/maropay/money'
import { formatDate, today, useSellingPlansStore } from '@/stores/useSellingPlans'
import { useSubscriptionOpsStore } from '@/stores/useSubscriptionOps'
import StorefrontAccountNav from './StorefrontAccountNav.vue'
import StorefrontAnchor from './StorefrontAnchor.vue'

// Win-back (P2): a cancelled subscriber restarts their subscription, from the
// win-back email (?offer=winback25) or from My subscriptions. Same plan, same
// refills; the offer takes 25% off the first order back.
// P4-8 — out of system on purpose, like the rest of the storefront.

const route = useRoute()
const plans = useSellingPlansStore()
const ops = useSubscriptionOpsStore()

const id = computed(() => String(route.params.subscriptionId ?? ''))
const sub = computed(() => plans.subscriptionById(id.value))
const isMine = computed(() => !!sub.value && plans.shopperSubscriptions.some((s) => s.id === sub.value!.id))
const fromEmail = computed(() => route.query.offer === 'winback25')
const OFFER = { pct: 25, orders: 1 }
const done = ref(false)

const preview = computed(() => {
  const s = sub.value
  if (!s) return null
  // What the first order back would be, with the offer.
  const draft = { ...s, status: 'active' as const, nextOrderDate: s.nextOrderDate || today(), saveOffer: fromEmail.value ? { pct: OFFER.pct, ordersLeft: OFFER.orders } : undefined }
  return ops.project(draft, 2)
})

function restart(): void {
  if (!sub.value) return
  ops.reactivate(sub.value.id, 'shopper', fromEmail.value ? { pct: OFFER.pct, orders: OFFER.orders } : undefined)
  done.value = true
}
</script>

<template>
  <div class="sf-account">
    <StorefrontAccountNav active="subscriptions" />

    <div v-if="!sub || !isMine" class="sf-react__empty">
      <p class="sf-react__title">We couldn’t find that subscription</p>
      <StorefrontAnchor href="/account/subscriptions" class="sf-button">My subscriptions</StorefrontAnchor>
    </div>

    <div v-else-if="done" class="sf-react">
      <p class="sf-react__eyebrow">Welcome back</p>
      <h2 class="sf-react__h2 sf-heading-font">Your {{ sub.planLabel }} is back on</h2>
      <p>Your next order is on <strong>{{ formatDate(sub.nextOrderDate) }}</strong>.<template v-if="fromEmail"> It’s {{ OFFER.pct }}% off.</template> We’ve emailed you a confirmation.</p>
      <StorefrontAnchor :href="`/account/subscriptions/${sub.id}`" class="sf-button">View subscription</StorefrontAnchor>
    </div>

    <div v-else-if="sub.status !== 'cancelled'" class="sf-react">
      <h2 class="sf-react__h2 sf-heading-font">This subscription is already active</h2>
      <StorefrontAnchor :href="`/account/subscriptions/${sub.id}`" class="sf-button">View subscription</StorefrontAnchor>
    </div>

    <div v-else class="sf-react">
      <p class="sf-react__eyebrow">{{ fromEmail ? 'A welcome-back offer for you' : 'Restart your subscription' }}</p>
      <h2 class="sf-react__h2 sf-heading-font">
        {{ fromEmail ? `Come back to ${sub.productName} for ${OFFER.pct}% off` : `Restart ${sub.productName}` }}
      </h2>
      <p class="sf-muted">You cancelled on {{ sub.cancelledAt ? formatDate(sub.cancelledAt.slice(0, 10)) : '—' }}. Pick up where you left off: same plan, same price, no new can needed.</p>

      <dl v-if="preview?.length" class="sf-react__facts">
        <div><dt>Plan</dt><dd>{{ sub.planLabel }} · {{ sub.discountPct }}% off</dd></div>
        <div><dt>First order back</dt><dd>{{ preview[0]!.contents }} · {{ formatMoney(preview[0]!.total) }} incl. shipping<template v-if="fromEmail"> <span class="sf-react__offer">{{ OFFER.pct }}% off applied</span></template></dd></div>
        <div v-if="preview[1]"><dt>Then</dt><dd>{{ preview[1].contents }} · {{ formatMoney(preview[1].total) }}</dd></div>
        <div><dt>Pay with</dt><dd>{{ sub.paymentMethod }}</dd></div>
      </dl>

      <button type="button" class="sf-button" @click="restart">Restart subscription</button>
      <p class="sf-muted sf-react__small">Skip, pause or cancel later from My subscriptions.</p>
    </div>
  </div>
</template>

<style scoped src="./storefront-controls.css"></style>
<style scoped>
/* P4-8 — out of system on purpose: see StorefrontLayout.vue. */
.sf-account {
  max-width: 880px;
  margin: 0 auto;
  padding: 40px 24px 0;
}
.sf-react {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 12px;
  max-width: 560px;
  margin-top: 24px;
}
.sf-react__eyebrow {
  margin: 0;
  color: #5b21b6;
  font-size: 13px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
}
.sf-react__h2 {
  margin: 0;
  font-size: 26px;
  font-weight: 700;
}
.sf-react p {
  margin: 0;
}
.sf-react__facts {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
  margin: 8px 0;
  padding: 16px;
  border: 1px solid #e6e6e3;
  border-radius: 10px;
}
.sf-react__facts div {
  display: grid;
  grid-template-columns: 140px 1fr;
  gap: 12px;
  font-size: 14px;
}
.sf-react__facts dt {
  color: #5f5f5f;
}
.sf-react__facts dd {
  margin: 0;
}
.sf-react__offer {
  padding: 1px 8px;
  border-radius: 999px;
  background: #ede9fe;
  color: #5b21b6;
  font-size: 12px;
  font-weight: 600;
}
.sf-react__small {
  font-size: 13px;
}
.sf-react__empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 32px 0;
}
.sf-react__title {
  font-size: 18px;
  font-weight: 600;
}
</style>
