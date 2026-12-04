<script setup lang="ts">
import { computed, inject, watch } from 'vue'
import { formatMoney } from '@/maropay/money'
import { deliveredLabel, useSellingPlansStore } from '@/stores/useSellingPlans'
import { fromBase } from '@/stores/subscriptions/currency'
import { lineKey, lineTotal, useStorefrontCartStore } from '@/stores/useStorefrontCart'
import type { CartLine } from '@/stores/useStorefrontCart'
import { useSubscriptionOpsStore } from '@/stores/useSubscriptionOps'
import StorefrontAnchor from './StorefrontAnchor.vue'
import { cartDrawerOpen } from './cartDrawer'
import { STOREFRONT } from './storefrontContext'

// Cart drawer: opens after add to cart. A one-time line can switch to a
// subscription in place (and back), with its "Renews as" line. P2 polish;
// P4-8 — out of system on purpose, like the rest of the storefront.

const storefront = inject(STOREFRONT)!
const cart = useStorefrontCartStore()
const plans = useSellingPlansStore()
const ops = useSubscriptionOpsStore()

const channelId = computed(() => storefront.channel.value.id)
const currency = computed(() => storefront.currency.value)
const lines = computed(() => cart.linesFor(channelId.value))
const subtotal = computed(() => cart.subtotal(channelId.value, currency.value))

function plansFor(line: CartLine) {
  return plans.activePlansFor(line.productId, line.variantId)
}

function current(line: CartLine): string {
  return line.subscription ? line.subscription.planId : 'once'
}

function choose(line: CartLine, value: string): void {
  if (value === current(line)) return
  const key = lineKey(line)
  if (value === 'once') {
    const sek = ops.unitPriceOf(line.productId, line.variantId)
    cart.setSubscription(channelId.value, key, undefined, fromBase(sek, currency.value))
    return
  }
  const plan = plans.planById(value)
  if (!plan) return
  cart.setSubscription(channelId.value, key, ops.subscriptionLineFor(line.productId, line.variantId, plan, currency.value))
}

function optionText(planId: string): string {
  const p = plans.planById(planId)
  const pct = p?.options[0]?.discountPct
  return `Subscribe: ${p?.shopperLabel ?? planId}${pct ? ` (save ${pct}%)` : ''}`
}

function close(): void {
  cartDrawerOpen.value = false
}

watch(cartDrawerOpen, (open) => {
  if (open) document.addEventListener('keydown', onKey)
  else document.removeEventListener('keydown', onKey)
})
function onKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') close()
}
</script>

<template>
  <div v-if="cartDrawerOpen" class="sf-drawer" role="dialog" aria-modal="true" aria-labelledby="sf-drawer-title">
    <button type="button" class="sf-drawer__scrim" aria-label="Close cart" @click="close" />
    <aside class="sf-drawer__panel">
      <header class="sf-drawer__head">
        <h2 id="sf-drawer-title">Your cart</h2>
        <button type="button" class="sf-icon-btn" aria-label="Close cart" @click="close"><v-icon size="20">x</v-icon></button>
      </header>

      <p v-if="!lines.length" class="sf-muted sf-drawer__empty">Your cart is empty.</p>
      <ul v-else class="sf-drawer__lines">
        <li v-for="line in lines" :key="lineKey(line)" class="sf-drawer__line">
          <div class="sf-drawer__row">
            <span class="sf-drawer__name">{{ line.name }}<template v-if="line.variantTitle"> · {{ line.variantTitle }}</template></span>
            <span class="sf-drawer__price">{{ formatMoney(lineTotal(line, currency)) }}</span>
          </div>
          <div class="sf-muted sf-drawer__meta">
            <template v-if="line.subscription">{{ deliveredLabel(line.subscription.frequency) }} · {{ line.subscription.deliveryPrice ? '1 delivery' : `Qty ${line.qty}` }}</template>
            <template v-else>One-time · Qty {{ line.qty }}</template>
          </div>
          <label v-if="plansFor(line).length" class="sf-drawer__switch">
            <span class="d-sr-only">Purchase option for {{ line.name }}</span>
            <select class="sf-input" :value="current(line)" @change="choose(line, ($event.target as HTMLSelectElement).value)">
              <option value="once">One-time purchase</option>
              <option v-for="p in plansFor(line)" :key="p.id" :value="p.id">{{ optionText(p.id) }}</option>
            </select>
          </label>
          <p v-if="line.subscription?.renewsAs" class="sf-drawer__renews"><strong>Renews as:</strong> {{ line.subscription.renewsAs }}</p>
          <button type="button" class="sf-drawer__remove" @click="cart.remove(channelId, lineKey(line))">Remove</button>
        </li>
      </ul>

      <footer class="sf-drawer__foot">
        <div class="sf-drawer__row"><strong>Subtotal</strong><strong>{{ formatMoney(subtotal) }}</strong></div>
        <p class="sf-muted sf-drawer__note">Prices include VAT. Shipping is calculated at checkout.</p>
        <StorefrontAnchor href="/checkout" class="sf-button sf-drawer__go" @click="close">Checkout</StorefrontAnchor>
        <StorefrontAnchor href="/cart-page" class="sf-drawer__view" @click="close">View cart</StorefrontAnchor>
      </footer>
    </aside>
  </div>
</template>

<style scoped src="./storefront-controls.css"></style>
<style scoped>
/* P4-8 — out of system on purpose: see StorefrontLayout.vue. */
.sf-drawer {
  position: fixed;
  inset: 0;
  z-index: 2000;
  display: flex;
  justify-content: flex-end;
}
.sf-drawer__scrim {
  position: absolute;
  inset: 0;
  border: 0;
  background: rgba(0, 0, 0, 0.35);
  cursor: pointer;
}
.sf-drawer__panel {
  position: relative;
  display: flex;
  flex-direction: column;
  width: min(420px, 100vw);
  height: 100%;
  background: #fff;
  box-shadow: -8px 0 24px rgba(0, 0, 0, 0.12);
}
.sf-drawer__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 20px;
  border-bottom: 1px solid #e6e6e3;
}
.sf-drawer__head h2 {
  margin: 0;
  font-size: 18px;
}
.sf-drawer__empty {
  padding: 20px;
}
.sf-drawer__lines {
  flex: 1;
  margin: 0;
  padding: 0 20px;
  overflow-y: auto;
  list-style: none;
}
.sf-drawer__line {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 16px 0;
  border-bottom: 1px solid #f0f0ee;
}
.sf-drawer__row {
  display: flex;
  justify-content: space-between;
  gap: 12px;
}
.sf-drawer__name {
  font-weight: 600;
}
.sf-drawer__price {
  white-space: nowrap;
  font-weight: 600;
}
.sf-drawer__meta {
  font-size: 13px;
}
.sf-drawer__renews {
  margin: 0;
  padding: 8px 10px;
  border-radius: 6px;
  background: #f1f5ff;
  color: #1e3a8a;
  font-size: 12px;
}
.sf-drawer__remove {
  align-self: flex-start;
  padding: 0;
  border: 0;
  background: none;
  color: #5f5f5f;
  font-size: 12px;
  text-decoration: underline;
  cursor: pointer;
}
.sf-drawer__foot {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px 20px 20px;
  border-top: 1px solid #e6e6e3;
}
.sf-drawer__note {
  margin: 0;
  font-size: 12px;
}
.sf-drawer__go {
  justify-content: center;
  text-align: center;
}
.sf-drawer__view {
  text-align: center;
  font-size: 14px;
}
</style>
