<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import MpAlert from '@/components/MpAlert.vue'
import MpKpiCard from '@/components/MpKpiCard.vue'
import ScopeBadge from '@/components/sellingPlans/ScopeBadge.vue'
import { formatMoney, parseDecimal } from '@/maropay/money'
import { useSubscriptionOpsStore } from '@/stores/useSubscriptionOps'

// Subscriptions overview: a simple reporting dashboard (mock data) plus
// merchant alerts. Live counts come from the subscribers and the event log;
// where the demo has no history yet, a mock baseline is shown and labelled.

const ops = useSubscriptionOpsStore()
const route = useRoute()
const base = computed(() => `/commerce/${route.params.accountId}/subscriptions`)
const r = computed(() => ops.report)
const pct = (n: number) => `${Math.round(n * 100)}%`
const openAlerts = computed(() => ops.alerts.filter((a) => !a.resolved))
const maxStep = computed(() => Math.max(1, ...r.value.byStep.map((b) => b.starter + b.done)))
</script>

<template>
  <div class="d-flex flex-column ga-5">
    <MpAlert v-for="a in openAlerts" :key="a.id" tone="error" title="Needs attention" dismissible @dismiss="a.resolved = true">
      {{ a.text }} <router-link :to="`${base}/subscribers/${a.subscriptionId}`">Open subscriber</router-link>
    </MpAlert>

    <div class="d-flex align-center ga-2">
      <h2 class="text-h6 font-weight-bold">Reporting</h2>
      <ScopeBadge scope="P1" />
      <span class="text-caption text-medium-emphasis">Mock data. Figures marked “baseline” are placeholders until the demo has history.</span>
    </div>

    <div class="kpis">
      <MpKpiCard label="Active subscribers" :value="r.active" icon="users" :sub-stat="`${r.live} not cancelled`" />
      <MpKpiCard label="Subscription revenue share" :value="pct(r.revenueShare)" icon="pie-chart" sub-stat="Baseline (mock)" />
      <MpKpiCard label="Monthly recurring revenue" :value="formatMoney(parseDecimal(r.mrrSek.toFixed(2), 'SEK')!)" icon="repeat" sub-stat="SEK, before shipping" />
      <MpKpiCard label="Churn" :value="pct(r.churn)" icon="user-minus" :sub-stat="`${r.cancelled} cancelled of all subscribers`" :trend-positive="false" />
      <MpKpiCard label="Failed payment recovery" :value="pct(r.recoveryRate)" icon="credit-card" :sub-stat="r.recoverySample ? `${r.recoverySample} failure(s) in the demo` : 'Baseline (mock)'" />
      <MpKpiCard label="Cancellations saved" :value="r.savedCount" icon="life-buoy" :sub-stat="`Save rate ${pct(r.saveRate)}`" />
    </div>

    <v-card variant="flat" border rounded="lg" class="pa-5">
      <h3 class="text-subtitle-1 font-weight-bold mb-1">Subscribers per rule step</h3>
      <p class="text-body-2 text-medium-emphasis">Still on the starter (can or kit) vs. already swapped to refills.</p>
      <div v-for="b in r.byStep" :key="b.rule.id" class="step-row">
        <router-link :to="`${base}/automation/rules/${b.rule.id}`" class="step-row__name text-body-2">{{ b.rule.name }}</router-link>
        <div class="step-row__bar" role="img" :aria-label="`${b.starter} on starter, ${b.done} on refills`">
          <span class="seg seg--starter" :style="{ width: `${(b.starter / maxStep) * 100}%` }" />
          <span class="seg seg--done" :style="{ width: `${(b.done / maxStep) * 100}%` }" />
        </div>
        <span class="text-caption step-row__n">{{ b.starter }} starter · {{ b.done }} refills</span>
      </div>
      <div class="legend text-caption mt-2"><span class="dot dot--starter" /> Before first swap <span class="dot dot--done ml-3" /> Swapped / finished</div>
    </v-card>
  </div>
</template>

<style scoped>
.kpis {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: var(--mp-space-12);
}
.step-row {
  display: grid;
  grid-template-columns: 260px 1fr 160px;
  align-items: center;
  gap: var(--mp-space-12);
  padding: var(--mp-space-6) 0;
}
.step-row__bar {
  display: flex;
  height: 14px;
  border-radius: 4px;
  background: rgb(var(--v-theme-on-surface), 0.06);
  overflow: hidden;
}
.seg--starter, .dot--starter { background: rgb(var(--v-theme-warning)); }
.seg--done, .dot--done { background: rgb(var(--v-theme-primary)); }
.dot {
  display: inline-block;
  width: 10px;
  height: 10px;
  border-radius: 2px;
  vertical-align: middle;
}
</style>
