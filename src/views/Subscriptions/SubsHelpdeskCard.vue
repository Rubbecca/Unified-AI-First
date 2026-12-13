<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import MpPageHeader from '@/components/MpPageHeader.vue'
import ScopeBadge from '@/components/sellingPlans/ScopeBadge.vue'
import SubStatusChip from '@/components/sellingPlans/SubStatusChip.vue'
import { formatMoney } from '@/maropay/money'
import { formatDate, useSellingPlansStore } from '@/stores/useSellingPlans'
import { useSubscriptionOpsStore } from '@/stores/useSubscriptionOps'

// Settings › Subscriptions › Helpdesk card: a preview of the subscription card a
// support agent sees next to a ticket (the pilot merchant uses a separate helpdesk today).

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
  <div class="d-flex flex-column ga-5">
    <MpPageHeader eyebrow="Settings · Subscriptions" title="Helpdesk Card" subtitle="The subscription summary and quick actions a support agent sees next to a ticket." />
    <v-card variant="flat" border rounded="lg" class="pa-5">
      <div class="d-flex align-center ga-2 mb-2"><h2 class="text-h6 font-weight-bold">Preview</h2><ScopeBadge scope="Pilot unknown" /></div>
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
  </div>
</template>

<style scoped>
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
