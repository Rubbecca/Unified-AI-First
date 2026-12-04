<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import MpEmptyState from '@/components/MpEmptyState.vue'
import ScopeBadge from '@/components/sellingPlans/ScopeBadge.vue'
import SubStatusChip from '@/components/sellingPlans/SubStatusChip.vue'
import { formatMoney } from '@/maropay/money'
import { formatDate, useSellingPlansStore } from '@/stores/useSellingPlans'
import { useSubscriptionOpsStore } from '@/stores/useSubscriptionOps'

// Stubs where the pilot merchant's usage is unknown: bundles, rewards and referrals, and the
// helpdesk card a support agent would see (the pilot merchant uses a separate helpdesk today).

const plans = useSellingPlansStore()
const ops = useSubscriptionOpsStore()
const route = useRoute()
const base = computed(() => `/commerce/${route.params.accountId}/subscriptions`)

const ticketSub = ref('sub-2007')
const subItems = computed(() => plans.subscriptions.map((s) => ({ title: s.customerName, value: s.id })))
const s = computed(() => plans.subscriptionById(ticketSub.value) ?? plans.subscriptions[0]!)
const next = computed(() => ops.project(s.value, 1)[0])
</script>

<template>
  <div class="more">
    <v-card variant="flat" border rounded="lg" class="pa-5">
      <div class="d-flex align-center ga-2 mb-2"><h2 class="text-h6 font-weight-bold">Helpdesk subscription card</h2><ScopeBadge scope="Pilot unknown" /></div>
      <p class="text-body-2 text-medium-emphasis">What a support agent sees next to a ticket (the pilot merchant uses a separate helpdesk). Compact, with the actions agents use most.</p>
      <v-select v-model="ticketSub" :items="subItems" label="Ticket from" density="compact" hide-details class="mb-4" style="max-width: 300px" />

      <div class="hd-card">
        <div class="hd-card__head">
          <strong>{{ s.customerName }}</strong>
          <SubStatusChip :sub="s" />
        </div>
        <div class="hd-card__row"><span>Plan</span><span>{{ s.planLabel }} · {{ s.discountPct }}% off</span></div>
        <div class="hd-card__row"><span>Next order</span><span>{{ next ? `${formatDate(next.date)} · ${next.contents} · ${formatMoney(next.total)}` : '—' }}</span></div>
        <div class="hd-card__row"><span>Renews as</span><span>{{ ops.renewsAsFor(s) || '—' }}</span></div>
        <div class="hd-card__row"><span>Orders</span><span>{{ s.deliveriesCompleted }}<template v-if="s.minimumMonths"> · minimum {{ ops.cancelBlockedUntil(s) ? `until ${formatDate(ops.cancelBlockedUntil(s)!)}` : 'met' }}</template></span></div>
        <div class="hd-card__row"><span>Payment</span><span>{{ s.paymentMethod }}<template v-if="s.recovery && s.recovery.state !== 'recovered'"> · {{ s.recovery.state.replace('_', ' ') }}</template></span></div>
        <div class="hd-card__actions">
          <v-btn size="small" variant="tonal" class="text-none" :disabled="!s.nextOrderDate" @click="ops.moveMonthAhead(s.id)">Move a month ahead</v-btn>
          <v-btn size="small" variant="tonal" class="text-none" :disabled="!plans.selfService.allowSkip || s.status !== 'active'" @click="plans.skipNext(s.id)">Skip next</v-btn>
          <v-btn size="small" variant="text" class="text-none" :to="`${base}/subscribers/${s.id}`">Open in Maropost</v-btn>
        </div>
      </div>
    </v-card>

    <v-card variant="flat" border rounded="lg" class="pa-5">
      <div class="d-flex align-center ga-2 mb-2"><h2 class="text-h6 font-weight-bold">Rewards and referrals</h2><ScopeBadge scope="Pilot unknown" /></div>
      <MpEmptyState icon="gift" title="Placeholder" description="Pilot usage unknown. Points for subscription orders, a referral link in the portal and rewards on renewals would sit here once we know what the pilot merchant runs today." />
    </v-card>

    <v-card variant="flat" border rounded="lg" class="pa-5">
      <div class="d-flex align-center ga-2 mb-2"><h2 class="text-h6 font-weight-bold">Bundles</h2><ScopeBadge scope="Pilot unknown" /></div>
      <v-switch v-model="ops.bundlesEnabled" color="primary" inset hide-details density="compact" label="Subscription bundles (build-a-box)" />
      <MpEmptyState v-if="ops.bundlesEnabled" icon="boxes" title="Bundle builder: placeholder" description="Pilot usage unknown. Shoppers would pick several products into one subscription box with a box-level discount." />
      <p v-else class="text-body-2 text-medium-emphasis mt-2">Off. Turn it on to see where the bundle builder would go.</p>
    </v-card>
  </div>
</template>

<style scoped>
.more {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(380px, 1fr));
  gap: var(--mp-space-16);
  align-items: start;
}
.hd-card {
  max-width: 380px;
  border: 1px solid rgb(var(--v-theme-on-surface), 0.15);
  border-radius: 8px;
  font-size: 13px;
}
.hd-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--mp-space-8) var(--mp-space-12);
  border-bottom: 1px solid rgb(var(--v-theme-on-surface), 0.1);
}
.hd-card__row {
  display: grid;
  grid-template-columns: 90px 1fr;
  gap: var(--mp-space-8);
  padding: var(--mp-space-6) var(--mp-space-12);
}
.hd-card__row > span:first-child {
  color: rgb(var(--v-theme-on-surface), 0.6);
}
.hd-card__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--mp-space-4);
  padding: var(--mp-space-8) var(--mp-space-12);
  border-top: 1px solid rgb(var(--v-theme-on-surface), 0.1);
}
</style>
