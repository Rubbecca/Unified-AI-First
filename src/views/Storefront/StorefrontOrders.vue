<script setup lang="ts">
import { computed, inject, nextTick, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import { formatMoney, money, parseDecimal } from '@/maropay/money'
import { useCommerceStore } from '@/stores/useCommerce'
import type { OrderLineItem } from '@/stores/useCommerce'
import { useMaropayStore } from '@/stores/useMaropay'
import { DEMO_SHOPPER, deliveredLabel, formatDate } from '@/stores/useSellingPlans'
import StorefrontAccountNav from './StorefrontAccountNav.vue'
import StorefrontAnchor from './StorefrontAnchor.vue'
import { STOREFRONT } from './storefrontContext'
import { CATEGORY_ICONS } from './storefrontCatalog'

// The shopper's orders (/account/orders), newest first. A line that started or
// renewed a subscription says so and links to it (PRD: "a subscription order
// links to the subscription it belongs to"). `#order-<id>` opens one order.
// P4-8 — out of system on purpose, like the rest of the storefront.

const route = useRoute()
const storefront = inject(STOREFRONT)!
const commerce = useCommerceStore()
useMaropayStore() // rebuilds checkout-created orders after a reload

const orders = computed(() => commerce.ordersForCustomer(DEMO_SHOPPER.email))
const target = computed(() => route.hash.replace('#order-', ''))

onMounted(async () => {
  if (!target.value) return
  await nextTick()
  document.getElementById(`order-${target.value}`)?.scrollIntoView({ block: 'start' })
})

function iconFor(li: OrderLineItem): string {
  const category = commerce.products.find((p) => p.sku === li.sku)?.category
  return (category && CATEGORY_ICONS[category]) || 'package'
}

function lineAmount(li: OrderLineItem, currency: string): string {
  const unit = parseDecimal(li.price, currency) ?? money(0, currency)
  return formatMoney(money(Math.round(unit.amount * li.qty * (1 - li.discountPct / 100)), currency))
}

function total(amount: string, currency: string): string {
  return formatMoney(parseDecimal(amount, currency) ?? money(0, currency))
}

function statusOf(fulfillment: string, status: string): string {
  if (status === 'Cancelled') return 'Cancelled'
  if (status === 'Refunded') return 'Refunded'
  return fulfillment === 'Shipped' ? 'Delivered' : 'Processing'
}

const currency = computed(() => storefront.currency.value)
</script>

<template>
  <div class="sf-account">
    <StorefrontAccountNav active="orders" />

    <section aria-labelledby="sf-orders-heading">
      <h2 id="sf-orders-heading" class="sf-account__h2 sf-heading-font">Orders</h2>

      <div v-if="!orders.length" class="sf-account__empty">
        <p class="sf-account__empty-title">No orders yet</p>
        <StorefrontAnchor href="/" class="sf-button">Start shopping</StorefrontAnchor>
      </div>

      <ul v-else class="sf-orders">
        <li v-for="o in orders" :id="`order-${o.id}`" :key="o.id">
          <details class="sf-order" :open="String(o.id) === target || undefined">
            <summary class="sf-order__head">
              <span class="sf-order__num"><strong>Order {{ o.orderNumber }}</strong><span class="sf-muted">{{ formatDate(o.date) }}</span></span>
              <span v-if="o.lineItems.some((li) => li.subscription)" class="sf-order__subtag"><v-icon size="12" aria-hidden="true">repeat</v-icon> Subscription</span>
              <span class="sf-order__status" :class="`sf-order__status--${statusOf(o.fulfillmentStatus, o.status).toLowerCase()}`">{{ statusOf(o.fulfillmentStatus, o.status) }}</span>
              <span class="sf-order__total">{{ total(o.total, o.currency || currency) }}</span>
              <v-icon class="sf-order__chev" size="18" aria-hidden="true">chevron-down</v-icon>
            </summary>

            <ul class="sf-order__lines">
              <li v-for="li in o.lineItems" :key="li.sku + li.product" class="sf-order__line">
                <span class="sf-order__thumb" aria-hidden="true"><v-icon size="20">{{ iconFor(li) }}</v-icon></span>
                <span class="sf-order__what">
                  <span>{{ li.product }} <span class="sf-muted">× {{ li.qty }}</span></span>
                  <span v-if="li.subscription" class="sf-order__sub">
                    {{ li.subscription.sequence === 1 ? 'Started a subscription' : `Subscription delivery ${li.subscription.sequence}` }}
                    · {{ deliveredLabel(li.subscription.frequency) }} · {{ li.subscription.discountPct }}% off ·
                    <StorefrontAnchor :href="`/account/subscriptions/${li.subscription.subscriptionId}?from=order_page`" class="sf-order__link">Manage subscription</StorefrontAnchor>
                  </span>
                  <span v-else class="sf-muted sf-order__once">One-time purchase</span>
                </span>
                <span class="sf-order__amount">{{ lineAmount(li, o.currency || currency) }}</span>
              </li>
            </ul>
            <dl class="sf-order__facts">
              <div><dt>Delivered to</dt><dd>{{ o.shippingAddress.line1 }}, {{ o.shippingAddress.city }}</dd></div>
              <div><dt>Paid with</dt><dd>{{ o.paymentMethod }}</dd></div>
              <div v-if="o.trackingNumber"><dt>Tracking</dt><dd>{{ o.courier }} {{ o.trackingNumber }}</dd></div>
            </dl>
          </details>
        </li>
      </ul>
    </section>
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
  margin: 0 0 20px;
  font-size: 22px;
  font-weight: 700;
}

.sf-account__empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 32px 0;
}

.sf-account__empty-title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
}

.sf-orders {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.sf-orders > li {
  scroll-margin-top: 96px;
}

.sf-order {
  border: 1px solid var(--sf-divider, #e6e6e3);
  border-radius: 10px;
}

.sf-order__head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 16px;
  list-style: none;
  cursor: pointer;
}

.sf-order__head::-webkit-details-marker {
  display: none;
}

.sf-order__head:focus-visible {
  outline: 2px solid var(--sf-accent, #2563eb);
  outline-offset: 2px;
}

.sf-order[open] .sf-order__chev {
  transform: rotate(180deg);
}

.sf-order__num {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  font-size: 14px;
}

.sf-order__num .sf-muted {
  font-size: 12px;
}

.sf-order__subtag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  background: #ede9fe;
  color: #5b21b6;
  font-size: 12px;
  font-weight: 600;
}

.sf-order__status {
  padding: 2px 8px;
  border-radius: 999px;
  background: #e0eaff;
  color: #1d4ed8;
  font-size: 12px;
  font-weight: 600;
}

.sf-order__status--delivered {
  background: #dcfae6;
  color: #067647;
}

.sf-order__status--cancelled,
.sf-order__status--refunded {
  background: #ececea;
  color: #5f5f5f;
}

.sf-order__total {
  min-width: 80px;
  font-weight: 700;
  text-align: right;
}

.sf-order__lines {
  margin: 0;
  padding: 0 16px;
  list-style: none;
  border-top: 1px solid var(--sf-divider, #e6e6e3);
}

.sf-order__line {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 0;
  font-size: 14px;
}

.sf-order__line + .sf-order__line {
  border-top: 1px solid var(--sf-divider, #f0f0ee);
}

.sf-order__thumb {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border-radius: 8px;
  background: #f3f3f1;
}

.sf-order__what {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
}

.sf-order__sub {
  color: #5b21b6;
  font-size: 12px;
}

.sf-order__once {
  font-size: 12px;
}

.sf-order__link {
  font-weight: 600;
  text-decoration: underline !important;
}

.sf-order__amount {
  font-weight: 600;
  white-space: nowrap;
}

.sf-order__facts {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 24px;
  margin: 0;
  padding: 12px 16px 14px;
  border-top: 1px solid var(--sf-divider, #e6e6e3);
  font-size: 13px;
}

.sf-order__facts div {
  display: flex;
  gap: 6px;
}

.sf-order__facts dt {
  color: var(--sf-muted, #5f5f5f);
}

.sf-order__facts dd {
  margin: 0;
}

@media (max-width: 600px) {
  .sf-order__head {
    flex-wrap: wrap;
  }
}
</style>
