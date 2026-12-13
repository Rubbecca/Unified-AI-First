<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import MpAlert from '@/components/MpAlert.vue'
import MpEmptyState from '@/components/MpEmptyState.vue'
import MpPageHeader from '@/components/MpPageHeader.vue'
import ScopeBadge from '@/components/sellingPlans/ScopeBadge.vue'
import { formatMoney, parseDecimal } from '@/maropay/money'
import { STARTER_KIT_ID, CALM_ID, VARIANT_BAG, VARIANT_CAN, discountedPrice, useSellingPlansStore } from '@/stores/useSellingPlans'
import { PRESENTMENT_CURRENCIES, fromBase } from '@/stores/subscriptions/currency'
import { useSubscriptionOpsStore } from '@/stores/useSubscriptionOps'

// Settings › Subscriptions. One component, one section per Settings rail item
// (route meta `subsSection`): store, currency and shipping; variant-level plans
// (with the 880 kr price check); failed payments; product page widgets; the
// customer portal; incentives and bundles.

const plans = useSellingPlansStore()
const ops = useSubscriptionOpsStore()
const route = useRoute()
const SECTIONS: Record<string, { title: string; subtitle: string; cards: string[] }> = {
  general: { title: 'Store, Currency & Shipping', subtitle: 'Base currency, presentment currencies and what renewals charge for shipping.', cards: ['store', 'shipping'] },
  plans: { title: 'Plans by Variant', subtitle: 'Which subscription plans each variant offers, with per-variant price overrides.', cards: ['plans'] },
  payments: { title: 'Failed Payments', subtitle: 'Retry schedule and what happens when retries run out.', cards: ['recovery'] },
  widgets: { title: 'Product Page Widgets', subtitle: 'How the purchase options look on each product page.', cards: ['widgets'] },
  portal: { title: 'Customer Portal', subtitle: 'What customers can change themselves in their account.', cards: ['portal'] },
  incentives: { title: 'Incentives & Bundles', subtitle: 'Extra discounts by segment, rewards and subscription bundles.', cards: ['segments', 'rewards', 'bundles'] },
}
const section = computed(() => SECTIONS[String(route.meta.subsSection ?? 'general')] ?? SECTIONS.general!)
const show = (card: string) => section.value.cards.includes(card)
const emailsLink = computed(() => ({ name: 'TransactionalEmail', params: { accountId: route.params.accountId }, query: { category: 'Subscriptions' } }))

function sek(v: string | number): string {
  return formatMoney(parseDecimal(typeof v === 'number' ? v.toFixed(2) : v, 'SEK')!)
}

// ── Variant-level plans ──
const variants = [
  { productId: CALM_ID, variantId: VARIANT_CAN as number | undefined, title: 'Calm Blend · Can', price: '419.00' },
  { productId: CALM_ID, variantId: VARIANT_BAG as number | undefined, title: 'Calm Blend · Bag (refill)', price: '399.00' },
  { productId: STARTER_KIT_ID, variantId: undefined as number | undefined, title: 'Calm Blend Starter Kit (Option A SKU)', price: '1257.00' },
]
const livePlans = computed(() => plans.plans.filter((p) => p.status === 'active'))

function hasPlan(productId: number, variantId: number | undefined, planId: string): boolean {
  return plans.planIdsForVariant(productId, variantId).includes(planId)
}
function togglePlan(productId: number, variantId: number | undefined, planId: string, on: boolean): void {
  const a = plans.assignmentFor(productId)
  const current = plans.planIdsForVariant(productId, variantId)
  const next = on ? [...new Set([...current, planId])] : current.filter((id) => id !== planId)
  if (variantId === undefined || !a) {
    plans.setAssignment(productId, { planIds: next, purchaseOption: a?.purchaseOption ?? 'both', excludedVariantIds: a?.excludedVariantIds ?? [], variantPlanIds: a?.variantPlanIds, priceOverrides: a?.priceOverrides })
    return
  }
  a.variantPlanIds = { ...(a.variantPlanIds ?? {}), [String(variantId)]: next }
  a.planIds = [...new Set(Object.values(a.variantPlanIds).flat())]
}

/** Discount maths for a plan on a variant: unit × fixed qty − discount. */
function maths(price: string, planId: string): number {
  const p = plans.planById(planId)
  const pct = p?.options[0]?.discountPct ?? 0
  return parseFloat(discountedPrice(price, pct)) * (p?.quantity ?? 1)
}
function override(productId: number, variantId: number | undefined, planId: string): string | undefined {
  return plans.priceOverrideFor(productId, planId, variantId)
}
function differs(productId: number, variantId: number | undefined, planId: string, price: string): number {
  const o = override(productId, variantId, planId)
  return o ? Math.abs(parseFloat(o) - maths(price, planId)) : 0
}
function setOverride(productId: number, variantId: number | undefined, planId: string, value: string): void {
  const a = plans.assignmentFor(productId)
  if (!a) return
  const key = `${planId}:${variantId ?? 0}`
  const next = { ...(a.priceOverrides ?? {}) }
  if (value.trim()) next[key] = parseFloat(value).toFixed(2)
  else delete next[key]
  a.priceOverrides = next
}

// The 3-month box check: 880 kr live vs the maths.
const boxCheck = computed(() => ({
  threeCans: maths('419.00', 'plan-3month'),
  actual: (419 + 2 * 399) * 0.7,
  live: parseFloat(plans.priceOverrideFor(CALM_ID, 'plan-3month', VARIANT_CAN) ?? '0'),
}))

// ── Recovery ──
const retryText = ref(ops.recovery.retryDays.join(', '))
function saveRetries(): void {
  const days = retryText.value.split(',').map((d) => parseInt(d.trim(), 10)).filter((d) => d > 0)
  if (days.length) ops.recovery.retryDays = days
  retryText.value = ops.recovery.retryDays.join(', ')
}

const widgetStyles = [{ title: 'Cards', value: 'cards' }, { title: 'Radio list', value: 'radio' }, { title: 'Dropdown', value: 'dropdown' }]
const widgetItems = computed(() => ops.widgets.map((w) => ({ title: w.name, value: w.id })))
</script>

<template>
  <div class="d-flex flex-column ga-5">
    <MpPageHeader eyebrow="Settings · Subscriptions" :title="section.title" :subtitle="section.subtitle" />
      <v-card v-if="show('store')" id="store" variant="flat" border rounded="lg" class="pa-5">
        <div class="d-flex align-center ga-2 mb-2"><h2 class="text-h6 font-weight-bold">Store and currency</h2><ScopeBadge scope="P0" /></div>
        <dl class="facts">
          <div><dt>Base currency</dt><dd>SEK (Swedish krona)</dd></div>
          <div><dt>Prices</dt><dd>Include tax (VAT). Converted prices stay tax-inclusive.</dd></div>
          <div><dt>Ships to</dt><dd>All countries</dd></div>
          <div><dt>Payment processor</dt><dd>Saved card (mock). Renewals charge the stored card token.</dd></div>
          <div><dt>Recurring orders</dt><dd>Charge in the shopper’s currency, at the rate on the charge date.</dd></div>
        </dl>
        <h3 class="text-subtitle-2 font-weight-bold mt-4 mb-2">{{ PRESENTMENT_CURRENCIES.length }} presentment currencies (mock rates)</h3>
        <div class="currencies">
          <span v-for="c in PRESENTMENT_CURRENCIES" :key="c.code" class="currency">
            <strong>{{ c.code }}</strong>
            <span class="text-caption text-medium-emphasis">419 kr = {{ formatMoney(parseDecimal(fromBase('419.00', c.code), c.code)!) }}</span>
          </span>
        </div>
      </v-card>

      <v-card v-if="show('plans')" id="plans" variant="flat" border rounded="lg" class="pa-5">
        <div class="d-flex align-center ga-2 mb-1"><h2 class="text-h6 font-weight-bold">Plans by variant</h2><ScopeBadge scope="P0" /></div>
        <p class="text-body-2 text-medium-emphasis">Plans are assigned per variant. Quantity per delivery and minimum commitment sit on the plan. <router-link :to="`/commerce/${route.params.accountId}/subscription-plans`">Edit plans</router-link></p>

        <v-table density="comfortable">
          <thead>
            <tr>
              <th class="text-left">Variant</th>
              <th v-for="p in livePlans" :key="p.id" class="text-left">{{ p.name }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="v in variants" :key="v.title">
              <td class="py-3"><div class="font-weight-medium">{{ v.title }}</div><div class="text-caption text-medium-emphasis">{{ sek(v.price) }}</div></td>
              <td v-for="p in livePlans" :key="p.id" class="py-3">
                <v-checkbox :model-value="hasPlan(v.productId, v.variantId, p.id)" hide-details density="compact" :label="hasPlan(v.productId, v.variantId, p.id) ? 'On' : 'Off'" @update:model-value="togglePlan(v.productId, v.variantId, p.id, !!$event)" />
                <template v-if="hasPlan(v.productId, v.variantId, p.id)">
                  <div class="text-caption">Maths: {{ sek(maths(v.price, p.id)) }} per delivery</div>
                  <v-text-field
                    :model-value="override(v.productId, v.variantId, p.id) ?? ''"
                    label="Price override (kr)"
                    density="compact"
                    hide-details
                    class="mt-1"
                    style="max-width: 170px"
                    @change="setOverride(v.productId, v.variantId, p.id, ($event.target as HTMLInputElement).value)"
                  />
                  <div v-if="differs(v.productId, v.variantId, p.id, v.price) >= 0.005" class="flag">
                    <v-icon size="14" icon="flag" /> Differs from the maths by {{ sek(differs(v.productId, v.variantId, p.id, v.price)) }}
                  </div>
                </template>
              </td>
            </tr>
          </tbody>
        </v-table>

        <div class="plan-fields mt-4">
          <div v-for="p in livePlans" :key="p.id" class="plan-field">
            <strong>{{ p.name }}</strong>
            <v-text-field v-model.number="p.quantity" type="number" min="1" label="Quantity per delivery" density="compact" hide-details />
            <v-text-field v-model.number="p.minimumMonths" type="number" min="0" label="Minimum commitment (months)" density="compact" hide-details />
          </div>
        </div>

        <MpAlert tone="warning" title="Price check: 3-month supply" class="mt-4">
          The live PDP shows <strong>{{ sek(boxCheck.live) }}</strong>. The plan’s discount maths gives
          <strong>{{ sek(boxCheck.threeCans) }}</strong> (3 × Can at 419 kr, 30% off), so 880 kr is that number rounded.
          On what the first box actually holds (1 can + 2 refills) it would be <strong>{{ sek(boxCheck.actual) }}</strong>.
          Renewals of 3 refills come to {{ sek(maths('399.00', 'plan-3month')) }}. Confirm with the pilot merchant which number is intended.
        </MpAlert>
      </v-card>

      <v-card v-if="show('shipping')" id="shipping" variant="flat" border rounded="lg" class="pa-5">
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
        <p class="text-caption text-medium-emphasis mt-2"><ScopeBadge scope="Pilot unknown" /> The pilot merchant’s actual rates and carrier aren’t known; these are placeholders.</p>
      </v-card>

      <v-card v-if="show('recovery')" id="recovery" variant="flat" border rounded="lg" class="pa-5">
        <div class="d-flex align-center ga-2 mb-1"><h2 class="text-h6 font-weight-bold">Failed payment recovery</h2><ScopeBadge scope="P0" /></div>
        <div class="recovery">
          <v-text-field v-model="retryText" label="Retry schedule (days after the failed charge)" hint="Comma separated, e.g. 1, 3, 7" persistent-hint density="compact" @blur="saveRetries" />
          <v-select v-model="ops.recovery.afterFinal" label="After the last retry" density="compact" hide-details :items="[{ title: 'Pause the subscription', value: 'pause' }, { title: 'Cancel the subscription', value: 'cancel' }, { title: 'Keep it on payment issue', value: 'keep' }]" />
        </div>
        <p class="text-caption text-medium-emphasis"><ScopeBadge scope="Pilot unknown" /> What the pilot merchant wants after the last retry isn’t known. Proposed: pause.</p>
        <v-switch v-model="ops.recovery.hardDeclineNoRetry" color="primary" inset hide-details density="compact" label="Hard declines (stolen, closed card) are not retried; send the hard decline notice" />
        <v-switch v-model="ops.recovery.notifyEachFailure" color="primary" inset hide-details density="compact" label="Email the shopper after every failed attempt (otherwise first only)" />
        <p class="text-body-2 mt-2">Every failed-payment email has a card update link that opens the payment method in the shopper portal. <router-link :to="emailsLink">See the subscription emails in Transactional Email</router-link></p>
      </v-card>

      <v-card v-if="show('widgets')" id="widgets" variant="flat" border rounded="lg" class="pa-5">
        <div class="d-flex align-center ga-2 mb-1"><h2 class="text-h6 font-weight-bold">PDP widget configurations</h2><ScopeBadge scope="P0" /></div>
        <p class="text-body-2 text-medium-emphasis">The pilot merchant has 5 widget configurations. <ScopeBadge scope="Pilot unknown" /> What each one contains isn’t known; these are stand-ins. Choose which product uses which.</p>
        <v-table density="compact">
          <thead><tr><th class="text-left">Name</th><th class="text-left">Style</th><th class="text-left">Pre-selected</th><th class="text-left">“Renews as”</th><th class="text-left">Quantity upsell <ScopeBadge scope="P2" /></th><th class="text-left">Badge</th></tr></thead>
          <tbody>
            <tr v-for="w in ops.widgets" :key="w.id">
              <td><v-text-field v-model="w.name" density="compact" hide-details :aria-label="`Name of ${w.name}`" /></td>
              <td><v-select v-model="w.style" :items="widgetStyles" density="compact" hide-details :aria-label="`Style of ${w.name}`" /></td>
              <td><v-select v-model="w.defaultSelection" :items="[{ title: 'Subscription', value: 'subscription' }, { title: 'One-time', value: 'one_time' }]" density="compact" hide-details :aria-label="`Default of ${w.name}`" /></td>
              <td><v-checkbox v-model="w.showRenewsAs" hide-details density="compact" :aria-label="`Renews as on ${w.name}`" /></td>
              <td>
                <div class="d-flex align-center ga-1">
                  <v-checkbox v-model="w.quantityUpsell" hide-details density="compact" :aria-label="`Quantity upsell on ${w.name}`" />
                  <v-text-field v-model.number="w.upsellExtraPct" type="number" density="compact" hide-details suffix="% extra" :disabled="!w.quantityUpsell" style="max-width: 120px" :aria-label="`Upsell extra discount on ${w.name}`" />
                </div>
              </td>
              <td><v-text-field v-model="w.badge" density="compact" hide-details :aria-label="`Badge on ${w.name}`" /></td>
            </tr>
          </tbody>
        </v-table>
        <div class="assign mt-4">
          <v-select v-model="ops.widgetAssignments[CALM_ID]" :items="widgetItems" label="Calm Blend uses" density="compact" hide-details />
          <v-select v-model="ops.widgetAssignments[STARTER_KIT_ID]" :items="widgetItems" label="Calm Blend Starter Kit uses" density="compact" hide-details />
        </div>
      </v-card>

      <v-card v-if="show('portal')" id="portal" variant="flat" border rounded="lg" class="pa-5">
        <div class="d-flex align-center ga-2 mb-1"><h2 class="text-h6 font-weight-bold">Shopper portal self-service</h2><ScopeBadge scope="P1" /></div>
        <v-switch v-model="plans.selfService.allowSkip" color="primary" inset hide-details density="compact" label="Skip a delivery" />
        <v-switch v-model="plans.selfService.allowPause" color="primary" inset hide-details density="compact" label="Pause" />
        <v-switch v-model="plans.selfService.allowFrequencyChange" color="primary" inset hide-details density="compact" label="Change frequency" />
        <v-switch v-model="plans.selfService.allowQuantityChange" color="primary" inset hide-details density="compact" label="Change quantity" />
        <p class="text-caption text-medium-emphasis mt-1">Frequency and quantity are off by default: the pilot merchant’s plans fix both. Cancel is always available once the minimum is met.</p>
      </v-card>

      <v-card v-if="show('segments')" id="segments" variant="flat" border rounded="lg" class="pa-5">
        <div class="d-flex align-center ga-2 mb-1"><h2 class="text-h6 font-weight-bold">Incentive discounts by segment</h2><ScopeBadge scope="P2" /></div>
        <p class="text-body-2 text-medium-emphasis">Mock segments. Members get the extra % on renewals, on top of the plan discount.</p>
        <v-table density="compact">
          <thead><tr><th class="text-left">Segment</th><th class="text-left">Who</th><th class="text-left" style="width: 160px">Extra % off</th><th class="text-right">Members</th></tr></thead>
          <tbody>
            <tr v-for="g in ops.segments" :key="g.id">
              <td class="font-weight-medium">{{ g.name }}</td>
              <td class="text-caption">{{ g.description }}</td>
              <td><v-text-field v-model.number="g.extraPct" type="number" density="compact" hide-details suffix="%" :aria-label="`Extra discount for ${g.name}`" /></td>
              <td class="text-right">{{ plans.subscriptions.filter((s) => s.segment === g.id && s.status !== 'cancelled').length }}</td>
            </tr>
          </tbody>
        </v-table>
      </v-card>

      <v-card v-if="show('rewards')" id="rewards" variant="flat" border rounded="lg" class="pa-5">
        <div class="d-flex align-center ga-2 mb-2"><h2 class="text-h6 font-weight-bold">Rewards and referrals</h2><ScopeBadge scope="Pilot unknown" /></div>
        <MpEmptyState icon="gift" title="Placeholder" description="Pilot usage unknown. Points for subscription orders, a referral link in the portal and rewards on renewals would sit here once we know what the pilot merchant runs today." />
      </v-card>

      <v-card v-if="show('bundles')" id="bundles" variant="flat" border rounded="lg" class="pa-5">
        <div class="d-flex align-center ga-2 mb-2"><h2 class="text-h6 font-weight-bold">Bundles</h2><ScopeBadge scope="Pilot unknown" /></div>
        <v-switch v-model="ops.bundlesEnabled" color="primary" inset hide-details density="compact" label="Subscription bundles (build-a-box)" />
        <MpEmptyState v-if="ops.bundlesEnabled" icon="boxes" title="Bundle builder: placeholder" description="Pilot usage unknown. Shoppers would pick several products into one subscription box with a box-level discount." />
        <p v-else class="text-body-2 text-medium-emphasis mt-2">Off. We don’t know whether the pilot merchant uses bundles. Turn it on to see where the bundle builder would go.</p>
      </v-card>
  </div>
</template>

<style scoped>
.facts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: var(--mp-space-12);
  margin: 0;
}
.facts dt {
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface), 0.6);
}
.facts dd {
  margin: 0;
  font-size: 14px;
}
.currencies {
  display: flex;
  flex-wrap: wrap;
  gap: var(--mp-space-8);
}
.currency {
  display: flex;
  flex-direction: column;
  padding: var(--mp-space-6) var(--mp-space-12);
  border: 1px solid rgb(var(--v-theme-on-surface), 0.12);
  border-radius: 8px;
  font-size: 13px;
}
.flag {
  margin-top: var(--mp-space-4);
  color: rgb(var(--v-theme-warning));
  font-size: 12px;
  font-weight: 600;
}
.plan-fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: var(--mp-space-12);
}
.plan-field {
  display: flex;
  flex-direction: column;
  gap: var(--mp-space-8);
}
.recovery {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--mp-space-12);
}
.assign {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--mp-space-12);
}
</style>
