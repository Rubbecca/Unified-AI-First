<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { useRoute } from 'vue-router'
import MpAlert from '@/components/MpAlert.vue'
import MpDialog from '@/components/MpDialog.vue'
import ScopeBadge from '@/components/sellingPlans/ScopeBadge.vue'
import { useToast } from '@/composables/useToast'
import { STARTER_KIT_ID, CALM_ID, VARIANT_BAG, VARIANT_CAN, addInterval, formatDate, toIsoDate, today, useSellingPlansStore } from '@/stores/useSellingPlans'
import type { ShopperSubscription } from '@/stores/useSellingPlans'
import { useSubscriptionOpsStore } from '@/stores/useSubscriptionOps'

// Migration import from Recharge: upload an export (mock CSV), map fields,
// validate (removed variants, missing tokens, subscribers already on refills so
// nobody gets a second can), dry run, then go live — which turns off the old
// system's charging so nobody is charged twice.

const plans = useSellingPlansStore()
const ops = useSubscriptionOpsStore()
const toast = useToast()
const route = useRoute()
const base = computed(() => `/commerce/${route.params.accountId}/subscriptions`)

const SAMPLE = `customer_name,customer_email,address,city,country_code,recharge_plan,sku,price,discount_pct,next_charge_scheduled_at,current_rule_step,orders_count,created_at,payment_token
Karin Holm,karin.holm@example.se,Drottninggatan 8,Stockholm,SE,Monthly 20%,CLM-CAN,419.00,20,+9,1,1,-20,cus_RcH001
Johan Ek,johan.ek@example.se,Vasagatan 3,Uppsala,SE,Monthly 20%,CLM-BAG,399.00,20,+14,2,4,-110,cus_RcH002
Linnea Sund,linnea.sund@example.se,Sveavägen 21,Stockholm,SE,3 month supply 30%,CLM-CAN,419.00,30,+40,1,1,-50,cus_RcH003
Per Åberg,per.aberg@example.se,Linnégatan 5,Göteborg,SE,3 month supply 30%,CLM-BAG,399.00,30,+61,2,3,-210,cus_RcH004
Emma Lund,emma.lund@example.se,Storgatan 44,Malmö,SE,Monthly 20%,CLM-BAG2,749.00,20,+5,2,6,-180,cus_RcH005
Felix Wolf,felix.wolf@example.de,Hauptstraße 9,Berlin,DE,Monthly 20%,CLM-CAN,419.00,20,+3,1,1,-26,cus_RcH006
Laura Koski,laura.koski@example.fi,Mannerheimintie 2,Helsinki,FI,Monthly 20%,CLM-CAN,419.00,20,+21,1,1,-8,cus_RcH007
Ida Moen,ida.moen@example.no,Karl Johans gate 1,Oslo,NO,3 month supply 30%,CLM-KIT,1257.00,30,+70,1,1,-20,cus_RcH008
Tom Baker,tom.baker@example.co.uk,High Street 12,Bath,GB,Monthly 20%,CLM-CAN,419.00,20,+11,1,1,-19,cus_RcH009
Nora Vik,nora.vik@example.se,Hamngatan 2,Stockholm,SE,Monthly 20%,CLM-CAN,419.00,20,+17,1,1,-13,cus_RcH010`

// ── Step state ──
const step = ref(1)
const fileName = ref('')
const raw = ref('')

function useSample(): void {
  raw.value = SAMPLE
  fileName.value = 'recharge_subscriptions_export.csv (sample)'
  autoMap()
  step.value = 2
}
async function onFile(e: Event): Promise<void> {
  const f = (e.target as HTMLInputElement).files?.[0]
  if (!f) return
  raw.value = await f.text()
  fileName.value = f.name
  autoMap()
  step.value = 2
}

const columns = computed(() => (raw.value.split(/\r?\n/)[0] ?? '').split(',').map((c) => c.trim()).filter(Boolean))
const records = computed(() => raw.value.split(/\r?\n/).slice(1).filter((l) => l.trim()).map((line) => {
  const cells = line.split(',')
  return Object.fromEntries(columns.value.map((c, i) => [c, (cells[i] ?? '').trim()]))
}))

// ── Field mapping ──
const FIELDS = [
  { key: 'customer', label: 'Customer name', guess: 'customer_name' },
  { key: 'email', label: 'Customer email', guess: 'customer_email' },
  { key: 'address', label: 'Address', guess: 'address' },
  { key: 'country', label: 'Country', guess: 'country_code' },
  { key: 'plan', label: 'Plan', guess: 'recharge_plan' },
  { key: 'variant', label: 'Variant (SKU)', guess: 'sku' },
  { key: 'price', label: 'Price', guess: 'price' },
  { key: 'discount', label: 'Discount', guess: 'discount_pct' },
  { key: 'next', label: 'Next charge date', guess: 'next_charge_scheduled_at' },
  { key: 'step', label: 'Current rule step', guess: 'current_rule_step' },
  { key: 'minimum', label: 'Minimum progress (orders so far)', guess: 'orders_count' },
  { key: 'token', label: 'Payment token reference', guess: 'payment_token' },
] as const
type FieldKey = typeof FIELDS[number]['key']
const mapping = reactive<Record<FieldKey, string>>({} as Record<FieldKey, string>)
function autoMap(): void {
  for (const f of FIELDS) mapping[f.key] = columns.value.includes(f.guess) ? f.guess : ''
}
const unmapped = computed(() => FIELDS.filter((f) => !mapping[f.key]).map((f) => f.label))

// ── Validation ──
const SKU: Record<string, { productId: number; variantId?: number } | null> = {
  'CLM-CAN': { productId: CALM_ID, variantId: VARIANT_CAN },
  'CLM-BAG': { productId: CALM_ID, variantId: VARIANT_BAG },
  'CLM-KIT': { productId: STARTER_KIT_ID },
}
const PLAN: Record<string, string> = { 'Monthly 20%': 'plan-monthly', '3 month supply 30%': 'plan-3month' }

interface Checked {
  row: Record<string, string>
  name: string
  issues: { kind: 'removed' | 'token' | 'refills' | 'plan'; text: string; blocking: boolean }[]
  importable: boolean
  onRefills: boolean
}

function v(row: Record<string, string>, k: FieldKey): string {
  return row[mapping[k]] ?? ''
}

const checked = computed<Checked[]>(() => records.value.map((row) => {
  const issues: Checked['issues'] = []
  const sku = v(row, 'variant')
  const target = SKU[sku]
  if (!target) issues.push({ kind: 'removed', text: `Variant ${sku} has been removed from the catalogue. Held back: map it to a live variant first.`, blocking: true })
  if (!v(row, 'token')) issues.push({ kind: 'token', text: 'No payment token. The shopper must add a card before the first charge.', blocking: true })
  if (!PLAN[v(row, 'plan')]) issues.push({ kind: 'plan', text: `Unknown plan “${v(row, 'plan')}”.`, blocking: true })
  const onRefills = target?.variantId === VARIANT_BAG && Number(v(row, 'step') || '1') >= 2
  if (onRefills) issues.push({ kind: 'refills', text: 'Already on refills. Imported at rule step 2, so the next order is refills, not a second can.', blocking: false })
  return { row, name: v(row, 'customer'), issues, importable: !issues.some((i) => i.blocking), onRefills }
}))

const summary = computed(() => ({
  total: checked.value.length,
  ok: checked.value.filter((c) => c.importable).length,
  removed: checked.value.filter((c) => c.issues.some((i) => i.kind === 'removed')).length,
  token: checked.value.filter((c) => c.issues.some((i) => i.kind === 'token')).length,
  refills: checked.value.filter((c) => c.onRefills).length,
}))

// ── Dry run: what would be created ──
function relDate(s: string): string {
  if (/^[+-]\d+$/.test(s)) {
    const d = new Date(`${today()}T00:00:00`)
    d.setDate(d.getDate() + Number(s))
    return toIsoDate(d)
  }
  return s
}

function build(c: Checked, i: number): ShopperSubscription {
  const target = SKU[v(c.row, 'variant')]!
  const planId = PLAN[v(c.row, 'plan')]!
  const plan = plans.planById(planId)!
  const variantTitle = target.variantId === VARIANT_CAN ? 'Can' : target.variantId === VARIANT_BAG ? 'Bag (refill)' : undefined
  const startProduct = c.onRefills ? { productId: CALM_ID, variantId: VARIANT_CAN } : target
  const rule = ops.matchRule(startProduct.productId, startProduct.variantId, planId)
  const created = relDate(v(c.row, 'minimum') ? (c.row.created_at ?? '-30') : '-30')
  const country = v(c.row, 'country') || 'SE'
  const currency = ({ SE: 'SEK', DE: 'EUR', FI: 'EUR', NO: 'NOK', GB: 'GBP' } as Record<string, string>)[country] ?? 'EUR'
  const s: ShopperSubscription = {
    id: `imp-${Date.now().toString(36)}-${i}`, customerName: c.name, customerEmail: v(c.row, 'email'),
    productId: target.productId, productName: target.productId === STARTER_KIT_ID ? 'Calm Blend Starter Kit' : 'Calm Blend', variantId: target.variantId, variantTitle,
    qty: target.productId === STARTER_KIT_ID ? 1 : plan.quantity ?? 1, planId, planLabel: plan.shopperLabel,
    frequency: { count: plan.options[0]!.count, unit: plan.options[0]!.unit }, discountPct: Number(v(c.row, 'discount') || plan.options[0]!.discountPct),
    unitPrice: v(c.row, 'price'), status: 'active', nextOrderDate: relDate(v(c.row, 'next')), pausedDeliveriesLeft: 0,
    address: `${v(c.row, 'address')}, ${c.row.city ?? ''}, ${country}`, paymentMethod: `Card (Recharge token ${v(c.row, 'token')})`,
    deliveriesCompleted: Number(v(c.row, 'minimum') || '1'), createdAt: `${created}T09:00:00.000Z`,
    activity: [{ at: new Date().toISOString(), actor: 'system', action: 'Imported from Recharge', detail: `Rule step ${v(c.row, 'step')}, ${v(c.row, 'minimum')} order(s) so far` }],
    currency, country, source: 'recharge_import', skippedOrders: 0, nextChargeOutcome: 'success',
    minimumMonths: plan.minimumMonths,
    ...(rule ? { ruleId: rule.id, ruleVersion: rule.versions[rule.versions.length - 1]!.version, ruleStepsDone: c.onRefills ? 1 : 0, ruleOrderApplied: c.onRefills ? Number(v(c.row, 'minimum') || '1') : 0, ...(c.onRefills ? { ruleEnded: 'Sequence complete' } : {}) } : {}),
    ...(planId === 'plan-3month' ? { firstBox: '1 can + 2 refills' } : {}),
  }
  if (s.minimumMonths && addInterval(created, { count: s.minimumMonths, unit: 'month' }) <= today()) s.minimumReachedAt = s.createdAt
  return s
}

const dryRun = computed(() => checked.value.filter((c) => c.importable).map((c, i) => {
  const s = build(c, i)
  return { s, next: ops.project(s, 1)[0], rule: ops.ruleById(s.ruleId) }
}))

// ── Go live ──
const confirming = ref(false)
const imported = ref(0)
function goLive(): void {
  for (const { s } of dryRun.value) ops.importSubscription(s)
  imported.value = dryRun.value.length
  ops.goLive()
  confirming.value = false
  step.value = 6
  toast.success(`Imported ${imported.value} subscribers. Recharge charging is off.`)
}

const steps = ['Upload', 'Map fields', 'Validate', 'Dry run', 'Go live']
</script>

<template>
  <div class="d-flex flex-column ga-4">
    <div class="d-flex align-center ga-2">
      <h2 class="text-h6 font-weight-bold">Migrate from Recharge</h2>
      <ScopeBadge scope="P0" />
    </div>
    <MpAlert v-if="ops.rechargeChargingDisabledAt" tone="success" title="Live on Maropost">
      Recharge charging was turned off on {{ formatDate(ops.rechargeChargingDisabledAt.slice(0, 10)) }}. Imported subscribers renew here on their next charge dates.
      <router-link :to="`${base}/subscribers`">See subscribers</router-link>
    </MpAlert>

    <ol class="stepper" aria-label="Migration steps">
      <li v-for="(label, i) in steps" :key="label" :class="{ 'is-done': step > i + 1, 'is-current': step === i + 1 }">
        <span class="stepper__n">{{ i + 1 }}</span> {{ label }}
      </li>
    </ol>

    <v-card v-if="step === 1" variant="flat" border rounded="lg" class="pa-6">
      <h3 class="text-subtitle-1 font-weight-bold">Upload your Recharge export</h3>
      <p class="text-body-2 text-medium-emphasis">A CSV of subscriptions from Recharge. Mock only: nothing leaves the browser.</p>
      <div class="d-flex flex-wrap align-center ga-3">
        <v-btn color="primary" variant="flat" class="text-none" prepend-icon="file-spreadsheet" @click="useSample">Use sample export (10 subscribers)</v-btn>
        <label class="upload">
          <input type="file" accept=".csv,text/csv" class="d-sr-only" @change="onFile">
          <span class="v-btn v-btn--variant-outlined text-none upload__btn">Choose a CSV file</span>
        </label>
      </div>
    </v-card>

    <v-card v-if="step === 2" variant="flat" border rounded="lg" class="pa-6">
      <h3 class="text-subtitle-1 font-weight-bold">Map fields</h3>
      <p class="text-body-2 text-medium-emphasis">{{ fileName }} · {{ records.length }} rows · {{ columns.length }} columns. We matched the columns we recognised.</p>
      <v-table density="compact">
        <thead><tr><th class="text-left">Maropost field</th><th class="text-left">Recharge column</th><th class="text-left">First row</th></tr></thead>
        <tbody>
          <tr v-for="f in FIELDS" :key="f.key">
            <td class="font-weight-medium">{{ f.label }}</td>
            <td><v-select v-model="mapping[f.key]" :items="['', ...columns]" density="compact" hide-details :aria-label="`Column for ${f.label}`" /></td>
            <td class="text-caption">{{ records[0]?.[mapping[f.key]] ?? '' }}</td>
          </tr>
        </tbody>
      </v-table>
      <MpAlert v-if="unmapped.length" tone="warning" class="mt-3">Not mapped: {{ unmapped.join(', ') }}.</MpAlert>
      <div class="d-flex ga-2 mt-4">
        <v-btn variant="text" class="text-none" @click="step = 1">Back</v-btn>
        <v-btn color="primary" variant="flat" class="text-none" @click="step = 3">Validate</v-btn>
      </div>
    </v-card>

    <v-card v-if="step === 3" variant="flat" border rounded="lg" class="pa-6">
      <h3 class="text-subtitle-1 font-weight-bold">Validation report</h3>
      <div class="report">
        <div><strong>{{ summary.total }}</strong><span>rows</span></div>
        <div><strong>{{ summary.ok }}</strong><span>ready to import</span></div>
        <div class="is-bad"><strong>{{ summary.removed }}</strong><span>removed variant</span></div>
        <div :class="{ 'is-bad': summary.token }"><strong>{{ summary.token }}</strong><span>missing payment token</span></div>
        <div class="is-warn"><strong>{{ summary.refills }}</strong><span>already on refills</span></div>
      </div>
      <v-table density="compact" class="mt-3">
        <thead><tr><th class="text-left">Subscriber</th><th class="text-left">Plan · SKU</th><th class="text-left">Rule step · orders</th><th class="text-left">Result</th></tr></thead>
        <tbody>
          <tr v-for="c in checked" :key="c.name">
            <td class="font-weight-medium">{{ c.name }}</td>
            <td class="text-body-2">{{ v(c.row, 'plan') }} · {{ v(c.row, 'variant') }}</td>
            <td class="text-body-2">{{ v(c.row, 'step') }} · {{ v(c.row, 'minimum') }}</td>
            <td>
              <span v-if="!c.issues.length" class="text-success text-body-2">OK</span>
              <div v-for="i in c.issues" :key="i.text" class="text-body-2" :class="i.blocking ? 'text-error' : 'text-warning'">
                <v-icon size="14" :icon="i.blocking ? 'x-circle' : 'alert-triangle'" /> {{ i.text }}
              </div>
            </td>
          </tr>
        </tbody>
      </v-table>
      <div class="d-flex ga-2 mt-4">
        <v-btn variant="text" class="text-none" @click="step = 2">Back</v-btn>
        <v-btn color="primary" variant="flat" class="text-none" @click="step = 4">Dry run {{ summary.ok }} subscribers</v-btn>
      </div>
    </v-card>

    <v-card v-if="step === 4" variant="flat" border rounded="lg" class="pa-6">
      <h3 class="text-subtitle-1 font-weight-bold">Dry run</h3>
      <p class="text-body-2 text-medium-emphasis">Nothing is saved yet. This is what each subscriber’s next order would be on Maropost, after rules.</p>
      <v-table density="compact">
        <thead><tr><th class="text-left">Subscriber</th><th class="text-left">Plan</th><th class="text-left">Next charge</th><th class="text-left">Next order</th><th class="text-left">Rule</th></tr></thead>
        <tbody>
          <tr v-for="d in dryRun" :key="d.s.id">
            <td class="font-weight-medium">{{ d.s.customerName }}<div class="text-caption text-medium-emphasis">{{ d.s.country }} · {{ d.s.currency }}</div></td>
            <td class="text-body-2">{{ d.s.planLabel }}</td>
            <td class="text-body-2">{{ formatDate(d.s.nextOrderDate) }}</td>
            <td class="text-body-2">{{ d.next?.contents }}<div v-if="d.next?.ruleNote" class="text-caption text-primary">{{ d.next.ruleNote }}</div></td>
            <td class="text-caption">{{ d.rule ? `${d.rule.name} · ${d.s.ruleEnded ? 'step 2 (on refills)' : 'step 1'}` : 'No rule' }}</td>
          </tr>
        </tbody>
      </v-table>
      <div class="d-flex ga-2 mt-4">
        <v-btn variant="text" class="text-none" @click="step = 3">Back</v-btn>
        <v-btn color="primary" variant="flat" class="text-none" @click="step = 5">Continue to go live</v-btn>
      </div>
    </v-card>

    <v-card v-if="step === 5" variant="flat" border rounded="lg" class="pa-6">
      <h3 class="text-subtitle-1 font-weight-bold">Go live</h3>
      <p class="text-body-2">Going live does two things at once, so nobody is charged twice:</p>
      <ul class="text-body-2 mb-3">
        <li>Imports {{ dryRun.length }} subscribers into Maropost with their next charge dates, rule step and minimum progress.</li>
        <li>Turns off charging in Recharge (clears the next charge date there). Mock: no call is made.</li>
      </ul>
      <MpAlert tone="warning">{{ summary.total - summary.ok }} subscriber(s) are held back. Fix them in Recharge and import them in a second batch.</MpAlert>
      <div class="d-flex ga-2 mt-4">
        <v-btn variant="text" class="text-none" @click="step = 4">Back</v-btn>
        <v-btn color="primary" variant="flat" class="text-none" prepend-icon="rocket" @click="confirming = true">Go live</v-btn>
      </div>
    </v-card>

    <v-card v-if="step === 6" variant="flat" border rounded="lg" class="pa-6">
      <h3 class="text-subtitle-1 font-weight-bold">Done</h3>
      <p class="text-body-2">{{ imported }} subscribers imported. Recharge charging is off.</p>
      <v-btn color="primary" variant="flat" class="text-none" :to="`${base}/subscribers`">View subscribers</v-btn>
    </v-card>

    <MpDialog v-model="confirming" title="Go live with Maropost?" size="sm">
      <p class="text-body-2">{{ dryRun.length }} subscribers will renew on Maropost, and Recharge stops charging them.</p>
      <template #footer>
        <v-btn variant="text" class="text-none" @click="confirming = false">Not yet</v-btn>
        <v-btn color="primary" variant="flat" class="text-none" @click="goLive">Go live</v-btn>
      </template>
    </MpDialog>
  </div>
</template>

<style scoped>
.stepper {
  display: flex;
  flex-wrap: wrap;
  gap: var(--mp-space-16);
  list-style: none;
  padding: 0;
  margin: 0;
  font-size: 14px;
  color: rgb(var(--v-theme-on-surface), 0.6);
}
.stepper li.is-current { color: rgb(var(--v-theme-primary)); font-weight: 700; }
.stepper li.is-done { color: rgb(var(--v-theme-success)); }
.stepper__n {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  margin-right: var(--mp-space-4);
  border-radius: 50%;
  border: 1px solid currentColor;
  font-size: 12px;
}
.upload__btn {
  display: inline-flex;
  align-items: center;
  height: 36px;
  padding: 0 var(--mp-space-16);
  border: 1px solid rgb(var(--v-theme-on-surface), 0.3);
  border-radius: 4px;
  cursor: pointer;
}
.report {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: var(--mp-space-8);
}
.report > div {
  display: flex;
  flex-direction: column;
  padding: var(--mp-space-12);
  border: 1px solid rgb(var(--v-theme-on-surface), 0.12);
  border-radius: 8px;
}
.report strong { font-size: 22px; }
.report span { font-size: 12px; color: rgb(var(--v-theme-on-surface), 0.6); }
.report .is-bad strong { color: rgb(var(--v-theme-error)); }
.report .is-warn strong { color: rgb(var(--v-theme-warning)); }
</style>
