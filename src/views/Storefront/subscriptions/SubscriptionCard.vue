<script setup lang="ts">
import { computed } from 'vue'
import { formatMoney } from '@/maropay/money'
import { formatDate, frequencyLabel, pricePerDelivery } from '@/stores/useSellingPlans'
import type { ShopperSubscription } from '@/stores/useSellingPlans'
import { useSubscriptionOpsStore } from '@/stores/useSubscriptionOps'
import StorefrontAnchor from '../StorefrontAnchor.vue'
import { ACTION_LABELS, STATUS_LABELS } from './subscriptionView'
import type { SubscriptionAction } from './subscriptionView'

// One subscription on My subscriptions: what arrives, when, for how much, its
// status, the changes the merchant allows, and its recent activity.

const props = defineProps<{
  sub: ShopperSubscription
  currency: string
  icon: string
  /** Product page path, when the product is still sold. */
  productHref: string | null
  actions: SubscriptionAction[]
  /** Confirmation of the last change, shown on the card. */
  notice?: string
  /** The subscription's own page (upcoming orders, order history). Omitted on that page. */
  detailHref?: string
}>()
const emit = defineEmits<{ act: [action: SubscriptionAction] }>()
const ops = useSubscriptionOpsStore()
const renewsAs = computed(() => ops.renewsAsFor(props.sub))
const nextOrder = computed(() => (props.sub.status === 'cancelled' ? undefined : ops.project(props.sub, 1)[0]))
const blockedUntil = computed(() => ops.cancelBlockedUntil(props.sub))

const available = computed(() => props.productHref !== null)
const titleId = computed(() => `sub-title-${props.sub.id}`)
const statusText = computed(() => {
  if (props.sub.status === 'paused') return `Paused · resumes ${formatDate(props.sub.nextOrderDate)}`
  return STATUS_LABELS[props.sub.status]
})
const primary = computed(() => props.actions.find((a) => (a === 'payment' && props.sub.status === 'payment_issue') || a === 'resume'))
const secondary = computed(() => props.actions.filter((a) => a !== primary.value && a !== 'cancel'))
const activity = computed(() => [...props.sub.activity].reverse())

function formatAt(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}
</script>

<template>
  <article class="sf-sub-card" :class="`sf-sub-card--${sub.status}`" :aria-labelledby="titleId">
    <p v-if="notice" :id="`sub-notice-${sub.id}`" class="sf-sub-card__notice" role="status" tabindex="-1">
      <v-icon size="18">circle-check</v-icon><span>{{ notice }}</span>
    </p>

    <div class="sf-sub-card__main">
      <span class="sf-sub-card__thumb" aria-hidden="true"><v-icon size="28">{{ icon }}</v-icon></span>

      <div class="sf-sub-card__info">
        <div class="sf-sub-card__titlerow">
          <h3 :id="titleId" class="sf-sub-card__name" tabindex="-1">
            <StorefrontAnchor v-if="productHref" :href="productHref">{{ sub.productName }}</StorefrontAnchor>
            <template v-else>{{ sub.productName }}</template>
          </h3>
          <span class="sf-sub-badge" :class="`sf-sub-badge--${sub.status}`">{{ statusText }}</span>
        </div>
        <p class="sf-sub-card__meta sf-muted">
          {{ sub.planLabel }}<template v-if="sub.currency && sub.currency !== 'SEK'"> · charged in {{ sub.currency }}</template>
        </p>
        <p v-if="!available" class="sf-sub-card__unavailable">No longer available. You can cancel this subscription.</p>

        <dl class="sf-sub-card__facts">
          <div><dt>Delivered</dt><dd>{{ frequencyLabel(sub.frequency) }}</dd></div>
          <div><dt>Price per delivery</dt><dd>{{ nextOrder ? formatMoney(nextOrder.goods) : pricePerDelivery(sub, currency) }} <span class="sf-muted">({{ sub.discountPct }}% off<template v-if="sub.saveOffer?.ordersLeft"> + {{ sub.saveOffer.pct }}% for {{ sub.saveOffer.ordersLeft }} more</template>)</span></dd></div>
          <div v-if="nextOrder"><dt>Next order holds</dt><dd>{{ nextOrder.contents }} <span class="sf-muted">· {{ formatMoney(nextOrder.total) }} incl. shipping</span></dd></div>
          <div v-if="sub.minimumMonths && sub.status !== 'cancelled'"><dt>Minimum</dt><dd>{{ sub.minimumMonths }} months<template v-if="blockedUntil"> · cancel from {{ formatDate(blockedUntil) }}</template><template v-else> · met</template></dd></div>
          <div v-if="sub.status === 'cancelled'"><dt>Cancelled</dt><dd>{{ sub.cancelledAt ? formatAt(sub.cancelledAt) : '—' }}</dd></div>
          <div v-else><dt>{{ sub.status === 'paused' ? 'Resumes' : 'Next order' }}</dt><dd>{{ formatDate(sub.nextOrderDate) }}</dd></div>
          <div v-if="sub.followingOrderDate && sub.status !== 'cancelled'"><dt>{{ sub.pausedDeliveriesLeft ? 'Then resumes' : 'Then' }}</dt><dd>{{ formatDate(sub.followingOrderDate) }}</dd></div>
          <div v-if="sub.status !== 'cancelled'"><dt>Deliver to</dt><dd>{{ sub.address }}</dd></div>
          <div v-if="sub.status !== 'cancelled'"><dt>Pay with</dt><dd>{{ sub.paymentMethod }}</dd></div>
        </dl>
        <p v-if="renewsAs" class="sf-sub-card__renews"><v-icon size="14" aria-hidden="true">repeat</v-icon> <strong>Renews as:</strong> {{ renewsAs }}</p>
        <StorefrontAnchor v-if="sub.status === 'cancelled'" :href="`/account/subscriptions/${sub.id}/reactivate`" class="sf-sub-card__detail">
          Restart this subscription <v-icon size="14" aria-hidden="true">arrow-right</v-icon>
        </StorefrontAnchor>
        <StorefrontAnchor v-if="detailHref" :href="detailHref" class="sf-sub-card__detail">
          Upcoming orders and order history <v-icon size="14" aria-hidden="true">arrow-right</v-icon>
        </StorefrontAnchor>
      </div>
    </div>

    <div v-if="sub.blockedReason && sub.status !== 'cancelled'" class="sf-sub-card__alert">
      <v-icon size="18">circle-alert</v-icon>
      <span>{{ sub.variantTitle ?? 'This item' }} is no longer sold, so we can’t send your next order. We’ve let the store know; they’ll be in touch to switch it.</span>
    </div>
    <div v-else-if="sub.status === 'payment_issue' && sub.recovery?.state === 'hard_decline'" class="sf-sub-card__alert">
      <v-icon size="18">circle-alert</v-icon>
      <span><strong>Your card can’t be used any more.</strong> Your bank declined it permanently, so we won’t try it again. Add a new card to restart your deliveries.</span>
    </div>
    <div v-else-if="sub.status === 'payment_issue'" class="sf-sub-card__alert">
      <v-icon size="18">circle-alert</v-icon>
      <span>Your last payment didn’t go through.<template v-if="sub.recovery?.nextRetryDate"> We’ll try again on {{ formatDate(sub.recovery.nextRetryDate) }} (attempt {{ sub.recovery.attempts + 1 }}).</template> Update your card and we’ll retry straight away.</span>
    </div>
    <div v-else-if="sub.recovery?.state === 'recovered'" class="sf-sub-card__ok">
      <v-icon size="16">circle-check</v-icon><span>Payment recovered {{ sub.recovery.recoveredAt ? `on ${formatAt(sub.recovery.recoveredAt)}` : '' }}.</span>
    </div>

    <div v-if="actions.length" class="sf-sub-card__actions">
      <button v-if="primary" type="button" class="sf-button sf-sub-card__primary" @click="emit('act', primary)">
        {{ ACTION_LABELS[primary] }}
      </button>
      <button v-for="a in secondary" :key="a" type="button" class="sf-sub-link" @click="emit('act', a)">
        {{ ACTION_LABELS[a] }}
      </button>
      <button v-if="actions.includes('cancel')" type="button" class="sf-sub-link sf-sub-link--cancel" @click="emit('act', 'cancel')">
        {{ ACTION_LABELS.cancel }}
      </button>
    </div>

    <details class="sf-sub-card__activity">
      <summary>Recent activity</summary>
      <ol>
        <li v-for="(item, i) in activity" :key="i">
          <span class="sf-muted">{{ formatAt(item.at) }}</span>
          <span>{{ item.action }}<template v-if="item.detail">: {{ item.detail }}</template><template v-if="item.actor !== 'shopper'"> <span class="sf-muted">({{ item.actor === 'system' ? 'automatic' : 'by the store' }})</span></template></span>
        </li>
      </ol>
    </details>
  </article>
</template>

<style scoped src="../storefront-controls.css"></style>
<style scoped>
/* P4-8 — out of system on purpose: see StorefrontLayout.vue. */
.sf-sub-card__renews {
  margin: 8px 0 0;
  padding: 8px 10px;
  border-radius: 6px;
  background: #f1f5ff;
  color: #1e3a8a;
  font-size: 13px;
}

.sf-sub-card__ok {
  display: flex;
  gap: 6px;
  align-items: center;
  color: #1d5b2a;
  font-size: 13px;
}

.sf-sub-card {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 20px;
  border: 1px solid #e6e6e3;
  border-radius: 10px;
}

.sf-sub-card--payment_issue {
  border-color: #e7b9b5;
}

.sf-sub-card__notice {
  display: flex;
  gap: 8px;
  margin: 0;
  padding: 12px 14px;
  border-radius: 8px;
  background: #edf6ee;
  color: #1d5b2a;
  font-size: 14px;
  line-height: 20px;
  outline: none;
}

.sf-sub-card__notice:focus-visible {
  outline: 2px solid #2563eb;
  outline-offset: 2px;
}

.sf-sub-card__notice .v-icon {
  flex: none;
  margin-top: 1px;
}

.sf-sub-card__main {
  display: grid;
  grid-template-columns: 72px minmax(0, 1fr);
  gap: 16px;
}

.sf-sub-card__thumb {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 72px;
  aspect-ratio: 1;
  border-radius: 6px;
  background: linear-gradient(160deg, #f4f4f2 0%, #e6e5e1 100%);
  color: #8a8780;
}

.sf-sub-card__info {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.sf-sub-card__titlerow {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
}

.sf-sub-card__name {
  margin: 0;
  font-size: 17px;
  font-weight: 600;
  line-height: 1.3;
  outline: none;
}

.sf-sub-card__meta,
.sf-sub-card__unavailable {
  margin: 0;
  font-size: 14px;
}

.sf-sub-card__unavailable {
  font-weight: 600;
}

.sf-sub-badge {
  display: inline-flex;
  align-items: center;
  height: 24px;
  padding: 0 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.sf-sub-badge--active { background: #e3f1e5; color: #1d5b2a; }
.sf-sub-badge--paused { background: #fdf0d5; color: #7a4b00; }
.sf-sub-badge--cancelled { background: #ececea; color: #4a4a48; }
.sf-sub-badge--payment_issue { background: #fbe3e1; color: #9b1c14; }

.sf-sub-card__facts {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 10px 24px;
  margin: 12px 0 0;
  font-size: 14px;
}

.sf-sub-card__facts dt {
  color: var(--sf-muted, #5f5f5f);
  font-size: 13px;
}

.sf-sub-card__facts dd {
  margin: 0;
}

.sf-sub-card__alert {
  display: flex;
  gap: 8px;
  padding: 12px 14px;
  border-radius: 8px;
  background: #fbe3e1;
  color: #7a150f;
  font-size: 14px;
  line-height: 20px;
}

.sf-sub-card__alert .v-icon {
  flex: none;
  margin-top: 1px;
}

.sf-sub-card__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 20px;
  padding-top: 14px;
  border-top: 1px solid var(--sf-divider, #f0f0f0);
}

.sf-sub-card__primary {
  height: 44px;
  margin-right: 4px;
}

.sf-sub-link {
  min-height: 32px;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  font-size: 14px;
  font-weight: 600;
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
}

.sf-sub-link--cancel {
  color: #9b1c14;
}

.sf-sub-link:focus-visible,
.sf-sub-card__activity summary:focus-visible {
  outline: 2px solid var(--sf-accent, #2563eb);
  outline-offset: 2px;
}

.sf-sub-card__activity {
  font-size: 14px;
}

.sf-sub-card__activity summary {
  width: fit-content;
  cursor: pointer;
  font-weight: 500;
}

.sf-sub-card__activity ol {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 10px 0 0;
  padding: 0;
  list-style: none;
}

.sf-sub-card__activity li {
  display: grid;
  grid-template-columns: 100px minmax(0, 1fr);
  gap: 12px;
}

@media (max-width: 600px) {
  .sf-sub-card__main {
    grid-template-columns: 56px minmax(0, 1fr);
  }

  .sf-sub-card__thumb {
    width: 56px;
  }
}

.sf-sub-card__detail {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-top: 12px;
  font-size: 14px;
  font-weight: 600;
  text-decoration: underline !important;
}
</style>
