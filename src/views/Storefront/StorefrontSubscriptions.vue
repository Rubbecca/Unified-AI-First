<script setup lang="ts">
import { computed, inject, nextTick, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { useCommerceStore } from '@/stores/useCommerce'
import { track, useSellingPlansStore } from '@/stores/useSellingPlans'
import type { ShopperSubscription } from '@/stores/useSellingPlans'
import StorefrontAccountNav from './StorefrontAccountNav.vue'
import StorefrontAnchor from './StorefrontAnchor.vue'
import { STOREFRONT } from './storefrontContext'
import { CATEGORY_ICONS, productHandle } from './storefrontCatalog'
import SubscriptionActionSheet from './subscriptions/SubscriptionActionSheet.vue'
import SubscriptionCard from './subscriptions/SubscriptionCard.vue'
import { actionsFor, entryPointFrom, frequencyOptions, isAvailable } from './subscriptions/subscriptionView'
import type { SubscriptionAction } from './subscriptions/subscriptionView'

// My subscriptions (/account/subscriptions): the signed-in shopper's subscribe-
// and-save subscriptions and the changes the merchant lets them make themselves
// (self-service settings). Recurring billing and the emails are Checkout and
// Billing's; the prototype simulates both.
// P4-8 — out of system on purpose, like the rest of the storefront.

const route = useRoute()
const storefront = inject(STOREFRONT)!
const commerce = useCommerceStore()
const plans = useSellingPlansStore()

const currency = computed(() => storefront.currency.value)

onMounted(() => {
  track('subscription_portal_viewed', { entry_point: entryPointFrom(route.query.from) })
})

const productFor = (sub: ShopperSubscription) => commerce.products.find((p) => p.id === sub.productId)

const current = computed(() => plans.shopperSubscriptions
  .filter((s) => s.status !== 'cancelled')
  .slice()
  .sort((a, b) => a.nextOrderDate.localeCompare(b.nextOrderDate)))
const past = computed(() => plans.shopperSubscriptions
  .filter((s) => s.status === 'cancelled')
  .slice()
  .sort((a, b) => (b.cancelledAt ?? '').localeCompare(a.cancelledAt ?? '')))

function cardProps(sub: ShopperSubscription) {
  const product = productFor(sub)
  const available = isAvailable(product)
  const options = frequencyOptions(sub, plans.planById(sub.planId))
  return {
    icon: (product && CATEGORY_ICONS[product.category]) || 'package',
    productHref: available && product ? `/products/${productHandle(product)}` : null,
    actions: actionsFor(sub, available, plans.selfService, options),
    detailHref: `/account/subscriptions/${sub.id}`,
  }
}

// ── Sheet ──
const open = ref<{ id: string; action: SubscriptionAction } | null>(null)
const openSub = computed(() => (open.value ? plans.subscriptionById(open.value.id) : undefined))
const notices = ref<Record<string, string>>({})
const pastOpen = ref(false)

function act(sub: ShopperSubscription, action: SubscriptionAction): void {
  open.value = { id: sub.id, action }
}

function switchAction(action: SubscriptionAction): void {
  if (open.value) open.value = { id: open.value.id, action }
}

function done(message: string): void {
  if (!open.value) return
  const id = open.value.id
  notices.value = { ...notices.value, [id]: message }
  open.value = null
  if (plans.subscriptionById(id)?.status === 'cancelled') pastOpen.value = true
  void nextTick(() => document.getElementById(`sub-notice-${id}`)?.focus())
}
</script>

<template>
  <div class="sf-account">
    <StorefrontAccountNav active="subscriptions" />

    <section aria-labelledby="sf-subs-heading" class="sf-account__section">
      <h2 id="sf-subs-heading" class="sf-account__h2 sf-heading-font">My subscriptions</h2>

      <div v-if="!current.length" class="sf-account__empty">
        <v-icon size="40" aria-hidden="true">repeat</v-icon>
        <p class="sf-account__empty-title">You don’t have any subscriptions</p>
        <p class="sf-muted">
          Subscribe to the products you use most and save on every delivery. You can skip, pause or cancel any time.
        </p>
        <StorefrontAnchor href="/collections/supplements" class="sf-button">Shop supplements</StorefrontAnchor>
      </div>

      <ul v-else class="sf-account__list">
        <li v-for="sub in current" :key="sub.id">
          <SubscriptionCard :sub="sub" :currency="currency" v-bind="cardProps(sub)" :notice="notices[sub.id]" @act="act(sub, $event)" />
        </li>
      </ul>

      <details v-if="past.length" class="sf-account__past" :open="pastOpen" @toggle="pastOpen = ($event.target as HTMLDetailsElement).open">
        <summary>Past subscriptions ({{ past.length }})</summary>
        <ul class="sf-account__list">
          <li v-for="sub in past" :key="sub.id">
            <SubscriptionCard :sub="sub" :currency="currency" v-bind="cardProps(sub)" :notice="notices[sub.id]" />
          </li>
        </ul>
      </details>
    </section>

    <SubscriptionActionSheet
      v-if="open && openSub"
      :key="`${open.id}-${open.action}`"
      :sub="openSub"
      :action="open.action"
      :currency="currency"
      @close="open = null"
      @done="done"
      @switch="switchAction"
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
  margin: 0 0 20px;
  font-size: 22px;
  font-weight: 700;
}

.sf-account__list {
  display: flex;
  flex-direction: column;
  gap: 16px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.sf-account__empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  max-width: 440px;
  margin: 0 auto;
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

.sf-account__past {
  margin-top: 32px;
}

.sf-account__past summary {
  width: fit-content;
  margin-bottom: 16px;
  font-weight: 600;
  cursor: pointer;
}

.sf-account__past summary:focus-visible {
  outline: 2px solid var(--sf-accent, #2563eb);
  outline-offset: 2px;
}

</style>
