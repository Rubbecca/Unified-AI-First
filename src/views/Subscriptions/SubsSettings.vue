<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import MpPageHeader from '@/components/MpPageHeader.vue'
import ScopeBadge from '@/components/sellingPlans/ScopeBadge.vue'
import { useSellingPlansStore } from '@/stores/useSellingPlans'
import { useSubscriptionOpsStore } from '@/stores/useSubscriptionOps'

// Settings › Subscriptions › Renewals & Customer Portal: the store-wide rules
// for recurring orders. Shipping charged on renewals, what happens when a
// renewal payment fails, and what customers can change themselves.

const plans = useSellingPlansStore()
const ops = useSubscriptionOpsStore()
const route = useRoute()
const emailsLink = computed(() => ({ name: 'TransactionalEmail', params: { accountId: route.params.accountId }, query: { category: 'Subscriptions' } }))

const retryText = ref(ops.recovery.retryDays.join(', '))
function saveRetries(): void {
  const days = retryText.value.split(',').map((d) => parseInt(d.trim(), 10)).filter((d) => d > 0)
  if (days.length) ops.recovery.retryDays = days
  retryText.value = ops.recovery.retryDays.join(', ')
}
</script>

<template>
  <div class="d-flex flex-column ga-5">
    <MpPageHeader eyebrow="Settings · Subscriptions" title="Renewals & Customer Portal" subtitle="How recurring orders are charged and shipped, how failed payments are recovered, and what customers can change themselves." />

      <v-card id="shipping" variant="flat" border rounded="lg" class="pa-5">
        <div class="d-flex align-center ga-2 mb-1"><h2 class="text-h6 font-weight-bold">Shipping on renewals</h2><ScopeBadge scope="P0" /></div>
        <p class="text-body-2 text-medium-emphasis">Recurring orders charge shipping: a live carrier rate, with zone rates as the fallback.</p>
        <v-switch v-model="ops.shipping.chargeOnRenewals" color="primary" inset hide-details density="compact" label="Charge shipping on recurring orders" />
        <v-switch v-model="ops.shipping.liveRates" color="primary" inset hide-details density="compact" label="Use live carrier rates (mock)" />
        <v-switch v-model="ops.shipping.liveRatesDown" color="warning" inset hide-details density="compact" label="Simulate: carrier rate service is down (zone rates charged)" />
        <v-table density="compact" class="mt-3">
          <thead><tr><th class="text-left">Fallback zone</th><th class="text-left">Countries (demo)</th><th class="text-left" style="width: 180px">Rate per order (kr)</th></tr></thead>
          <tbody>
            <tr v-for="z in ops.shipping.zones" :key="z.id">
              <td class="font-weight-medium">{{ z.name }}</td>
              <td class="text-caption">{{ z.countries.join(', ') || 'Everywhere else' }}</td>
              <td><v-text-field v-model="z.rate" density="compact" hide-details :aria-label="`${z.name} rate`" /></td>
            </tr>
          </tbody>
        </v-table>
      </v-card>

      <v-card id="recovery" variant="flat" border rounded="lg" class="pa-5">
        <div class="d-flex align-center ga-2 mb-1"><h2 class="text-h6 font-weight-bold">Failed payments</h2><ScopeBadge scope="P0" /></div>
        <div class="recovery">
          <v-text-field v-model="retryText" label="Retry schedule (days after the failed charge)" hint="Comma separated, e.g. 1, 3, 7" persistent-hint density="compact" @blur="saveRetries" />
          <v-select v-model="ops.recovery.afterFinal" label="After the last retry" density="compact" hide-details :items="[{ title: 'Pause the subscription', value: 'pause' }, { title: 'Cancel the subscription', value: 'cancel' }, { title: 'Keep it on payment issue', value: 'keep' }]" />
        </div>
        <v-switch v-model="ops.recovery.hardDeclineNoRetry" color="primary" inset hide-details density="compact" label="Hard declines (stolen, closed card) are not retried; send the hard decline notice" />
        <v-switch v-model="ops.recovery.notifyEachFailure" color="primary" inset hide-details density="compact" label="Email the shopper after every failed attempt (otherwise first only)" />
        <p class="text-body-2 mt-2">Every failed-payment email has a card update link that opens the payment method in the shopper portal. <router-link :to="emailsLink">See the subscription emails in Transactional Email</router-link></p>
      </v-card>

      <v-card id="portal" variant="flat" border rounded="lg" class="pa-5">
        <div class="d-flex align-center ga-2 mb-1"><h2 class="text-h6 font-weight-bold">Customer portal</h2><ScopeBadge scope="P1" /></div>
        <v-switch v-model="plans.selfService.allowSkip" color="primary" inset hide-details density="compact" label="Skip a delivery" />
        <v-switch v-model="plans.selfService.allowPause" color="primary" inset hide-details density="compact" label="Pause" />
        <v-switch v-model="plans.selfService.allowFrequencyChange" color="primary" inset hide-details density="compact" label="Change frequency" />
        <v-switch v-model="plans.selfService.allowQuantityChange" color="primary" inset hide-details density="compact" label="Change quantity" />
        <p class="text-caption text-medium-emphasis mt-1">Frequency and quantity are off by default because the plans fix both. Cancel is always available once any minimum term is met.</p>
      </v-card>
  </div>
</template>

<style scoped>
.recovery {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--mp-space-12);
}
@media (max-width: 700px) {
  .recovery { grid-template-columns: 1fr; }
}
</style>
