<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import MpPageHeader from '@/components/MpPageHeader.vue'
import ScopeBadge from '@/components/sellingPlans/ScopeBadge.vue'
import { formatMoney } from '@/maropay/money'
import { formatDate, useSellingPlansStore } from '@/stores/useSellingPlans'
import { useSubscriptionOpsStore } from '@/stores/useSubscriptionOps'
import type { ScopeTag } from '@/stores/useSubscriptionOps'

// Marketing › Transactional Email › a subscription flow. Previews the event
// emails filled from a real subscriber, so the upcoming-order email shows the
// post-rule contents. Opened from the Transactional Email list (category
// "Subscriptions"); the pilot merchant uses another email tool today.

const plans = useSellingPlansStore()
const ops = useSubscriptionOpsStore()
const route = useRoute()
const router = useRouter()

const subId = ref('sub-2001')
const subItems = computed(() => plans.subscriptions.map((s) => ({ title: `${s.customerName} · ${s.planLabel}`, value: s.id })))
const sub = computed(() => plans.subscriptionById(subId.value) ?? plans.subscriptions[0]!)
const next = computed(() => ops.project(sub.value, 2))
const first = computed(() => sub.value.customerName.split(' ')[0])
const portal = computed(() => `/accounts/${route.params.accountId}/sales_channels/neelam-store/storefront/account/subscriptions/${sub.value.id}`)

interface Email { key: string; name: string; scope: ScopeTag; trigger: string; subject: string; lines: string[]; cta?: { label: string; href: string } }

const emails = computed<Email[]>(() => {
  const s = sub.value
  const n0 = next.value[0]
  const renews = ops.renewsAsFor(s) || `${s.planLabel}`
  return [
    { key: 'welcome', name: 'Welcome', scope: 'P1', trigger: 'Subscription created at checkout',
      subject: `Welcome to your Calm Blend subscription, ${first.value}`,
      lines: [`Thanks for subscribing to ${s.planLabel}.`, renews, n0 ? `Your next order is on ${formatDate(n0.date)}: ${n0.contents}, ${formatMoney(n0.total)} incl. shipping.` : '', 'You can skip, pause or update your card any time in your account.'],
      cta: { label: 'Manage subscription', href: portal.value } },
    { key: 'upcoming', name: 'Upcoming order', scope: 'P1', trigger: '3 days before each renewal',
      subject: n0 ? `Your next Calm Blend order ships ${formatDate(n0.date)}` : 'Your next Calm Blend order',
      lines: n0 ? [`Coming up: ${n0.contents}.`, n0.ruleNote ? 'From this order you get refills: your can stays, just top it up.' : '', `${formatMoney(n0.goods)} + ${formatMoney(n0.shipping)} shipping = ${formatMoney(n0.total)}, charged to ${s.paymentMethod}.`, 'Need it later? Skip or move it in your account before the cut-off.'] : ['No upcoming order.'],
      cta: { label: 'Skip or change', href: portal.value } },
    { key: 'failed', name: 'Payment failed', scope: 'P0', trigger: 'A renewal charge is declined (soft decline)',
      subject: 'We couldn’t take payment for your Calm Blend order',
      lines: [`Hi ${first.value}, your bank declined the payment for your next order.`, `We’ll try again on the retry schedule (days ${ops.recovery.retryDays.join(', ')}).`, 'Update your card now and we’ll retry straight away.'],
      cta: { label: 'Update card', href: `${portal.value}?update_card=1&from=email` } },
    { key: 'hard', name: 'Hard decline', scope: 'P0', trigger: 'The card can’t be charged again (stolen, closed)',
      subject: 'Action needed: your card can’t be used for Calm Blend',
      lines: [`Hi ${first.value}, your bank told us this card can’t be charged any more.`, 'We won’t retry it. Your subscription is on hold until you add a new card.'],
      cta: { label: 'Add a new card', href: `${portal.value}?update_card=1&from=email` } },
    { key: 'skipped', name: 'Order skipped', scope: 'P1', trigger: 'Shopper skips a delivery',
      subject: 'You skipped your next Calm Blend order',
      lines: ['No problem: we won’t send or charge this one.', n0 ? `Your next order is now on ${formatDate(n0.date)}: ${n0.contents}.` : ''],
      cta: { label: 'View subscription', href: portal.value } },
    { key: 'cancelled', name: 'Subscription cancelled', scope: 'P1', trigger: 'Subscription cancelled (shopper or merchant)',
      subject: 'Your Calm Blend subscription is cancelled',
      lines: [`Hi ${first.value}, we’ve cancelled your subscription. You won’t be charged again.`, 'Changed your mind? You can restart it from your account.'],
      cta: { label: 'Restart subscription', href: `${portal.value}/reactivate` } },
    { key: 'winback', name: 'Win-back', scope: 'P2', trigger: '30 days after a cancel',
      subject: `${first.value}, come back to Calm Blend for 25% off`,
      lines: ['We miss you. Restart your subscription and get 25% off your first order back.', 'Same plan, same refills. Cancel any time after the minimum.'],
      cta: { label: 'Restart with 25% off', href: `${portal.value}/reactivate?offer=winback25` } },
  ].map((e) => ({ ...e, lines: e.lines.filter(Boolean) })) as Email[]
})

const selected = computed(() => String(route.params.emailKey ?? 'upcoming'))
const current = computed(() => emails.value.find((e) => e.key === selected.value) ?? emails.value[0]!)
const listLink = computed(() => ({ name: 'TransactionalEmail', params: { accountId: route.params.accountId }, query: { category: 'Subscriptions' } }))
function select(key: string): void {
  router.replace({ name: 'SubscriptionEmailPreview', params: { accountId: route.params.accountId, emailKey: key } })
}
</script>

<template>
  <div class="d-flex flex-column ga-4">
    <MpPageHeader eyebrow="Marketing · Transactional Email" :title="`Subscription: ${current.name}`" :subtitle="`Trigger: ${current.trigger}`">
      <template #actions>
        <v-btn variant="text" class="text-none" prepend-icon="arrow-left" :to="listLink">All subscription emails</v-btn>
      </template>
    </MpPageHeader>
    <div class="d-flex flex-wrap align-center ga-3">
      <ScopeBadge :scope="current.scope" />
      <span class="text-body-2 text-medium-emphasis">Triggered by Commerce › Subscriptions. The pilot merchant sends these through another email tool today; the content and triggers move across.</span>
      <v-spacer />
      <v-select v-model="subId" :items="subItems" label="Preview with subscriber" density="compact" hide-details style="max-width: 340px" />
    </div>

    <div class="messages">
      <v-list density="comfortable" class="messages__list" border rounded="lg" aria-label="Subscription emails">
        <v-list-item v-for="e in emails" :key="e.key" :active="e.key === selected" color="primary" @click="select(e.key)">
          <v-list-item-title>{{ e.name }}</v-list-item-title>
          <v-list-item-subtitle>{{ e.trigger }}</v-list-item-subtitle>
          <template #append><ScopeBadge :scope="e.scope" /></template>
        </v-list-item>
      </v-list>

      <v-card variant="flat" border rounded="lg" class="email">
        <div class="email__meta">
          <div><span class="text-medium-emphasis">From</span> Northleaf Nutrition &lt;hello@northleaf.example&gt;</div>
          <div><span class="text-medium-emphasis">To</span> {{ sub.customerName }} &lt;{{ sub.customerEmail }}&gt;</div>
          <div><span class="text-medium-emphasis">Subject</span> <strong>{{ current.subject }}</strong></div>
          <div class="text-caption text-medium-emphasis">Transactional flow · trigger: {{ current.trigger }}</div>
        </div>
        <div class="email__body">
          <div class="email__brand">Northleaf Nutrition</div>
          <p v-for="(l, i) in current.lines" :key="i">{{ l }}</p>
          <a v-if="current.cta" :href="current.cta.href" target="_blank" class="email__cta">{{ current.cta.label }}</a>
          <p class="email__foot">You’re getting this because you subscribe to Calm Blend. Prices include VAT.</p>
        </div>
      </v-card>
    </div>
  </div>
</template>

<style scoped>
.messages {
  display: grid;
  grid-template-columns: 320px minmax(0, 1fr);
  gap: var(--mp-space-16);
  align-items: start;
}
@media (max-width: 900px) {
  .messages { grid-template-columns: 1fr; }
}
.email__meta {
  display: flex;
  flex-direction: column;
  gap: var(--mp-space-4);
  padding: var(--mp-space-16);
  border-bottom: 1px solid rgb(var(--v-theme-on-surface), 0.12);
  font-size: 14px;
}
.email__body {
  max-width: 560px;
  margin: 0 auto;
  padding: var(--mp-space-24) var(--mp-space-16);
  font-size: 15px;
  line-height: 1.55;
}
.email__brand {
  margin-bottom: var(--mp-space-16);
  font-weight: 800;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
.email__cta {
  display: inline-block;
  margin: var(--mp-space-8) 0 var(--mp-space-16);
  padding: var(--mp-space-12) var(--mp-space-20);
  border-radius: 6px;
  background: #1f2937;
  color: #fff;
  font-weight: 600;
  text-decoration: none;
}
.email__foot {
  margin-top: var(--mp-space-16);
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface), 0.6);
}
</style>
