<script setup lang="ts">
import { computed, inject, nextTick, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { formatMoney, money, parseDecimal } from '@/maropay/money'
import { useCommerceStore } from '@/stores/useCommerce'
import { useMaropayStore } from '@/stores/useMaropay'
import { daysUntil, formatDate, track, useSellingPlansStore } from '@/stores/useSellingPlans'
import { useSubscriptionOpsStore } from '@/stores/useSubscriptionOps'
import StorefrontAccountNav from './StorefrontAccountNav.vue'
import StorefrontAnchor from './StorefrontAnchor.vue'
import { STOREFRONT } from './storefrontContext'
import { CATEGORY_ICONS, productHandle } from './storefrontCatalog'
import SubscriptionActionSheet from './subscriptions/SubscriptionActionSheet.vue'
import SubscriptionCard from './subscriptions/SubscriptionCard.vue'
import { actionsFor, entryPointFrom, frequencyOptions, isAvailable } from './subscriptions/subscriptionView'
import type { SubscriptionAction } from './subscriptions/subscriptionView'

// One subscription (/account/subscriptions/:subscriptionId): the same summary
// and actions as its card on My subscriptions, plus what's coming (the next few
// orders and what a change would touch) and every order it has placed. Order
// history reads the order lines in Commerce that carry this subscription's id.
// P4-8 — out of system on purpose, like the rest of the storefront.

const route = useRoute()
const storefront = inject(STOREFRONT)!
const commerce = useCommerceStore()
useMaropayStore() // rebuilds checkout-created orders after a reload
const plans = useSellingPlansStore()
const ops = useSubscriptionOpsStore()

const currency = computed(() => storefront.currency.value)
const id = computed(() => String(route.params.subscriptionId ?? ''))
const sub = computed(() => plans.subscriptionById(id.value))
const isMine = computed(() => !!sub.value && plans.shopperSubscriptions.some((s) => s.id === sub.value!.id))

onMounted(() => {
  if (isMine.value) track('subscription_portal_viewed', { entry_point: entryPointFrom(route.query.from), subscription_id: id.value })
  // The card update link in the failed-payment emails lands here and opens the card form.
  if (isMine.value && route.query.update_card) open.value = 'payment'
})

const product = computed(() => (sub.value ? commerce.products.find((p) => p.id === sub.value!.productId) : undefined))
const card = computed(() => {
  const s = sub.value!
  const available = isAvailable(product.value)
  return {
    icon: (product.value && CATEGORY_ICONS[product.value.category]) || 'package',
    productHref: available && product.value ? `/products/${productHandle(product.value)}` : null,
    actions: actionsFor(s, available, plans.selfService, frequencyOptions(s, plans.planById(s.planId))),
  }
})

// ── Upcoming orders ──
const upcoming = computed(() => {
  const s = sub.value
  if (!s) return []
  const cutoff = plans.selfService.cutoffDays
  // After the renewal rules: what each future order will hold (e.g. the can, then refills).
  return ops.project(s, 4).map((o, i) => ({
    date: o.date,
    label: i === 0 ? (s.status === 'paused' ? 'Resumes' : 'Next order') : 'Then',
    preparing: i === 0 && s.status !== 'paused' && daysUntil(o.date) <= cutoff,
    contents: o.contents,
    ruleNote: o.ruleNote,
    addOns: o.addOns,
    amount: formatMoney(o.total),
    shipping: formatMoney(o.shipping),
  }))
})

// ── Order history: Commerce order lines that carry this subscription ──
const history = computed(() => commerce.orders
  .flatMap((o) => o.lineItems
    .filter((li) => li.subscription?.subscriptionId === id.value)
    .map((li) => {
      const unit = parseDecimal(li.price, o.currency) ?? money(0, o.currency)
      return {
        key: `${o.id}-${li.sku}`,
        orderId: o.id,
        orderNumber: o.orderNumber,
        date: o.date,
        status: o.fulfillmentStatus === 'Shipped' ? 'Delivered' : o.status === 'Cancelled' ? 'Cancelled' : 'Processing',
        what: li.subscription!.sequence === 1 ? 'First order' : `Delivery ${li.subscription!.sequence}`,
        qty: li.qty,
        amount: formatMoney(money(unit.amount * li.qty, o.currency)),
      }
    }))
  .sort((a, b) => b.date.localeCompare(a.date)))

// ── Action sheet (as on My subscriptions) ──
const open = ref<SubscriptionAction | null>(null)
const notice = ref('')

function done(message: string): void {
  notice.value = message
  open.value = null
  void nextTick(() => document.getElementById(`sub-notice-${id.value}`)?.focus())
}
</script>

<template>
  <div class="sf-account">
    <StorefrontAccountNav active="subscriptions" />

    <StorefrontAnchor href="/account/subscriptions" class="sf-subd__back">
      <v-icon size="16" aria-hidden="true">arrow-left</v-icon> All subscriptions
    </StorefrontAnchor>

    <div v-if="!sub || !isMine" class="sf-account__empty">
      <p class="sf-account__empty-title">We couldn’t find that subscription</p>
      <p class="sf-muted">It may belong to another account. Your subscriptions are listed on My subscriptions.</p>
    </div>

    <template v-else>
      <h2 class="sf-account__h2 sf-heading-font">{{ sub.productName }}<template v-if="sub.variantTitle">, {{ sub.variantTitle }}</template></h2>

      <SubscriptionCard :sub="sub" :currency="currency" v-bind="card" :notice="notice" @act="open = $event" />

      <section v-if="upcoming.length" class="sf-subd__section" aria-labelledby="sf-subd-upcoming">
        <h3 id="sf-subd-upcoming" class="sf-subd__h3">Upcoming orders</h3>
        <ol class="sf-subd__rows">
          <li v-for="u in upcoming" :key="u.date" class="sf-subd__row">
            <span class="sf-subd__date">
              <strong>{{ formatDate(u.date) }}</strong>
              <span class="sf-muted">{{ u.label }}</span>
            </span>
            <span class="sf-subd__what">
              {{ u.contents }}<template v-for="a in u.addOns" :key="a"> + {{ a }}</template>
              <span v-if="u.ruleNote" class="sf-subd__rule">Switches to refills from this order</span>
              <span v-if="u.preparing" class="sf-subd__tag">Being prepared · changes apply to the order after</span>
            </span>
            <span class="sf-subd__amount">{{ u.amount }}<span class="sf-muted sf-subd__ship">incl. {{ u.shipping }} shipping</span></span>
          </li>
        </ol>
        <p class="sf-muted sf-subd__note">
          Changes made {{ plans.selfService.cutoffDays }} days or less before an order apply to the order after it.
          Charged in {{ sub.currency ?? 'SEK' }} to {{ sub.paymentMethod }} on each order date. Shipping to {{ sub.address }} ({{ ops.shippingLabel(sub.country) }}). Prices include VAT.
        </p>
      </section>

      <section class="sf-subd__section" aria-labelledby="sf-subd-history">
        <h3 id="sf-subd-history" class="sf-subd__h3">Order history</h3>
        <p v-if="!history.length" class="sf-muted">No orders yet. Your first order shows here once it’s placed.</p>
        <ol v-else class="sf-subd__rows">
          <li v-for="h in history" :key="h.key" class="sf-subd__row">
            <span class="sf-subd__date">
              <strong>{{ formatDate(h.date) }}</strong>
              <span class="sf-muted">{{ h.what }}</span>
            </span>
            <span class="sf-subd__what">
              <StorefrontAnchor :href="`/account/orders#order-${h.orderId}`" class="sf-subd__link">Order {{ h.orderNumber }}</StorefrontAnchor>
              <span class="sf-subd__status" :class="`sf-subd__status--${h.status.toLowerCase()}`">{{ h.status }}</span>
            </span>
            <span class="sf-subd__amount">{{ h.amount }}</span>
          </li>
        </ol>
      </section>
    </template>

    <SubscriptionActionSheet
      v-if="open && sub"
      :key="`${sub.id}-${open}`"
      :sub="sub"
      :action="open"
      :currency="currency"
      @close="open = null"
      @done="done"
      @switch="open = $event"
    />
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

.sf-account__h2 {
  margin: 12px 0 20px;
  font-size: 22px;
  font-weight: 700;
}

.sf-account__empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 32px 0;
  text-align: center;
}

.sf-account__empty p {
  margin: 0;
}

.sf-account__empty-title {
  font-size: 18px;
  font-weight: 600;
}

.sf-subd__back {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 14px;
}

.sf-subd__section {
  margin-top: 32px;
}

.sf-subd__h3 {
  margin: 0 0 12px;
  font-size: 17px;
  font-weight: 700;
}

.sf-subd__rows {
  margin: 0;
  padding: 0;
  list-style: none;
  border: 1px solid var(--sf-divider, #e6e6e3);
  border-radius: 10px;
}

.sf-subd__row {
  display: grid;
  grid-template-columns: 150px 1fr auto;
  align-items: center;
  gap: 16px;
  padding: 14px 16px;
  font-size: 14px;
}

.sf-subd__row + .sf-subd__row {
  border-top: 1px solid var(--sf-divider, #e6e6e3);
}

.sf-subd__date,
.sf-subd__what {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.sf-subd__what {
  flex-direction: row;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.sf-subd__date .sf-muted {
  font-size: 12px;
}

.sf-subd__amount {
  font-weight: 600;
  white-space: nowrap;
}

.sf-subd__tag,
.sf-subd__status {
  padding: 2px 8px;
  border-radius: 999px;
  background: #fef0c7;
  color: #93370d;
  font-size: 12px;
  font-weight: 600;
}

.sf-subd__status--delivered {
  background: #dcfae6;
  color: #067647;
}

.sf-subd__status--processing {
  background: #e0eaff;
  color: #1d4ed8;
}

.sf-subd__status--cancelled {
  background: #ececea;
  color: #5f5f5f;
}

.sf-subd__link {
  font-weight: 600;
  text-decoration: underline !important;
}

.sf-subd__rule {
  padding: 2px 8px;
  border-radius: 999px;
  background: #e0eaff;
  color: #1d4ed8;
  font-size: 12px;
  font-weight: 600;
}

.sf-subd__ship {
  display: block;
  font-size: 11px;
  font-weight: 400;
  text-align: right;
}

.sf-subd__note {
  margin: 10px 0 0;
  font-size: 13px;
}

@media (max-width: 600px) {
  .sf-subd__row {
    grid-template-columns: 1fr auto;
  }

  .sf-subd__what {
    grid-column: 1 / -1;
    grid-row: 2;
  }
}
</style>
