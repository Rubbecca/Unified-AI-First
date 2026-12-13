<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import MpAlert from '@/components/MpAlert.vue'
import ScopeBadge from '@/components/sellingPlans/ScopeBadge.vue'
import { useCommerceStore } from '@/stores/useCommerce'
import { STARTER_KIT_ID, CALM_ID, VARIANT_BAG, VARIANT_CAN, formatDate, useSellingPlansStore } from '@/stores/useSellingPlans'
import { TEMPLATE_INFO, latestVersion, useSubscriptionOpsStore } from '@/stores/useSubscriptionOps'
import type { RuleAction, RuleStatus, RuleStep, RuleTemplate, RuleTrigger, ScopeTag } from '@/stores/useSubscriptionOps'

// Rule editor: a structured form with steps, not a canvas. Trigger (product or
// variant, optional plan), steps ("after order N" + actions), loop and end
// condition. Saving an active rule creates a new version: existing subscribers
// keep theirs, new subscribers get the new one.

const route = useRoute()
const router = useRouter()
const ops = useSubscriptionOpsStore()
const plans = useSellingPlansStore()
const commerce = useCommerceStore()
const base = computed(() => `/commerce/${route.params.accountId}/subscriptions`)

const ruleId = computed(() => (route.params.ruleId ? String(route.params.ruleId) : null))
const existing = computed(() => ops.ruleById(ruleId.value ?? undefined))

// ── Template prefills ──
function prefill(t: RuleTemplate): { name: string; trigger: RuleTrigger; steps: RuleStep[]; loop: boolean; endAfterOrders?: number } {
  const can: RuleTrigger = { productId: CALM_ID, variantId: VARIANT_CAN, planId: 'plan-monthly' }
  switch (t) {
    case 'starter_to_refill':
      return { name: 'Starter to refill', trigger: can, steps: [{ afterOrder: 1, actions: [{ kind: 'swap', toProductId: CALM_ID, toVariantId: VARIANT_BAG }] }], loop: false }
    case 'trial_to_subscription':
      return { name: 'Trial to subscription', trigger: can, steps: [{ afterOrder: 1, actions: [{ kind: 'swap', toProductId: CALM_ID, toVariantId: VARIANT_BAG }, { kind: 'price', mode: 'discount_pct', value: 20 }] }], loop: false }
    case 'welcome_offer':
      return { name: 'Welcome offer', trigger: { ...can }, steps: [{ afterOrder: 1, actions: [{ kind: 'price', mode: 'discount_pct', value: 20 }] }], loop: false }
    case 'fixed_sequence':
      return { name: 'Fixed sequence', trigger: can, steps: [
        { afterOrder: 1, actions: [{ kind: 'swap', toProductId: CALM_ID, toVariantId: VARIANT_BAG }] },
        { afterOrder: 3, actions: [{ kind: 'add_one_time', productId: CALM_ID, variantId: VARIANT_CAN, qty: 1, onOrder: 5 }] },
        { afterOrder: 6, actions: [{ kind: 'frequency', count: 2, unit: 'month' }] },
      ], loop: false }
    case 'ongoing_sequence':
      return { name: 'Ongoing sequence', trigger: can, steps: [
        { afterOrder: 1, actions: [{ kind: 'swap', toProductId: CALM_ID, toVariantId: VARIANT_BAG }] },
        { afterOrder: 6, actions: [{ kind: 'swap', toProductId: CALM_ID, toVariantId: VARIANT_CAN }] },
      ], loop: true }
    case 'kit_unpacking':
      return { name: 'Kit unpacking', trigger: { productId: STARTER_KIT_ID, planId: 'plan-3month' }, steps: [
        { afterOrder: 1, actions: [{ kind: 'unpack', into: [{ productId: CALM_ID, variantId: VARIANT_BAG, qty: 2 }, { productId: CALM_ID, variantId: VARIANT_CAN, qty: 1 }] }] },
      ], loop: false }
    default:
      return { name: 'New rule', trigger: can, steps: [{ afterOrder: 1, actions: [{ kind: 'swap', toProductId: CALM_ID, toVariantId: VARIANT_BAG }] }], loop: false }
  }
}

const startTemplate = (existing.value?.template ?? (String(route.query.template ?? 'custom') as RuleTemplate))
const seed = existing.value
  ? { name: existing.value.name, trigger: existing.value.trigger, ...latestVersion(existing.value) }
  : prefill(startTemplate)

const form = reactive({
  name: seed.name,
  template: startTemplate,
  status: (existing.value?.status ?? 'active') as RuleStatus,
  trigger: JSON.parse(JSON.stringify(seed.trigger)) as RuleTrigger,
  steps: JSON.parse(JSON.stringify(seed.steps)) as RuleStep[],
  loop: seed.loop,
  hasEnd: !!seed.endAfterOrders,
  endAfterOrders: seed.endAfterOrders ?? 6,
  changeNote: '',
})

// ── Options ──
const subscriptionProducts = computed(() => commerce.products.filter((p) => p.id === CALM_ID || p.id === STARTER_KIT_ID))
const productItems = computed(() => subscriptionProducts.value.map((p) => ({ title: p.name, value: p.id })))
function variantItems(productId: number, allowAny: boolean): { title: string; value: number | null }[] {
  const p = commerce.products.find((x) => x.id === productId)
  const list = (p?.detail?.hasVariants ? p.detail.variantsList : []).map((v) => ({ title: v.title, value: v.id as number | null }))
  return allowAny ? [{ title: 'Any variant', value: null }, ...list] : list
}
const planItems = computed(() => [{ title: 'Any plan', value: null as string | null }, ...plans.plans.map((p) => ({ title: p.name, value: p.id as string | null }))])

const actionKinds: { title: string; value: RuleAction['kind']; scope: ScopeTag }[] = [
  { title: 'Swap product or variant', value: 'swap', scope: 'P0' },
  { title: 'Change price or discount', value: 'price', scope: 'P0' },
  { title: 'Change quantity', value: 'quantity', scope: 'P0' },
  { title: 'Change frequency', value: 'frequency', scope: 'P1' },
  { title: 'Add a one-time product to a chosen order', value: 'add_one_time', scope: 'P2' },
  { title: 'Unpack kit into separate subscriptions', value: 'unpack', scope: 'P1' },
]

function blankAction(kind: RuleAction['kind']): RuleAction {
  switch (kind) {
    case 'swap': return { kind, toProductId: CALM_ID, toVariantId: VARIANT_BAG }
    case 'price': return { kind, mode: 'discount_pct', value: 20 }
    case 'quantity': return { kind, qty: 3 }
    case 'frequency': return { kind, count: 2, unit: 'month' }
    case 'add_one_time': return { kind, productId: CALM_ID, variantId: VARIANT_CAN, qty: 1, onOrder: 3 }
    case 'unpack': return { kind, into: [{ productId: CALM_ID, variantId: VARIANT_BAG, qty: 2 }, { productId: CALM_ID, variantId: VARIANT_CAN, qty: 1 }] }
  }
}

function setKind(step: RuleStep, i: number, kind: RuleAction['kind']): void {
  step.actions[i] = blankAction(kind)
}
function addAction(step: RuleStep): void {
  step.actions.push(blankAction('swap'))
}
function addStep(): void {
  const last = form.steps[form.steps.length - 1]?.afterOrder ?? 0
  form.steps.push({ afterOrder: last + 1, actions: [blankAction('swap')] })
}

const triggerVariant = computed({
  get: () => form.trigger.variantId ?? null,
  set: (v: number | null) => { form.trigger.variantId = v ?? undefined },
})
const triggerPlan = computed({
  get: () => form.trigger.planId ?? null,
  set: (v: string | null) => { form.trigger.planId = v ?? undefined },
})

// ── Preview and versioning ──
const version = computed(() => ({ steps: form.steps, loop: form.loop, endAfterOrders: form.hasEnd ? form.endAfterOrders : undefined }))
const preview = computed(() => ops.previewVersion(form.trigger, version.value, 7))
const subscribersOnRule = computed(() => (existing.value ? ops.subscribersOn(existing.value.id) : []))
const versionRows = computed(() => (existing.value?.versions ?? []).map((v) => ({
  ...v, subscribers: subscribersOnRule.value.filter((s) => (s.ruleVersion ?? 1) === v.version).length,
})))
const contentChanged = computed(() => {
  if (!existing.value) return false
  const l = latestVersion(existing.value)
  return JSON.stringify({ steps: l.steps, loop: l.loop, endAfterOrders: l.endAfterOrders }) !== JSON.stringify(version.value)
})
const makesNewVersion = computed(() => !!existing.value && existing.value.status === 'active' && contentChanged.value)
const nextVersion = computed(() => (existing.value ? latestVersion(existing.value).version + 1 : 1))

const errors = computed(() => {
  const e: string[] = []
  if (!form.name.trim()) e.push('Give the rule a name.')
  if (!form.steps.length) e.push('Add at least one step.')
  if (form.steps.some((s) => s.afterOrder < 1)) e.push('“After order” must be 1 or more.')
  if (form.steps.some((s) => !s.actions.length)) e.push('Every step needs an action.')
  return e
})
const tried = ref(false)

function save(): void {
  tried.value = true
  if (errors.value.length) return
  const input = { name: form.name.trim(), template: form.template, status: form.status, trigger: form.trigger, ...version.value }
  if (existing.value) {
    const { newVersion } = ops.updateRule(existing.value.id, input, form.changeNote || undefined)
    void router.push({ path: `${base.value}/rules`, query: { flash: newVersion ? 'version' : 'saved' } })
  } else {
    ops.createRule(input)
    void router.push({ path: `${base.value}/rules`, query: { flash: 'created' } })
  }
}
</script>

<template>
  <div class="rule-editor">
    <div class="d-flex flex-column ga-5">
      <div class="d-flex align-center ga-2">
        <v-btn icon="arrow-left" variant="text" :to="`${base}/automation/rules`" aria-label="Back to rules" />
        <h2 class="text-h6 font-weight-bold">{{ existing ? `Edit rule: ${existing.name}` : 'Create rule' }}</h2>
        <ScopeBadge scope="P0" />
        <span class="text-caption text-medium-emphasis">Template: {{ TEMPLATE_INFO[form.template].title }}</span>
        <ScopeBadge :scope="TEMPLATE_INFO[form.template].scope" />
      </div>

      <MpAlert v-if="tried && errors.length" tone="error" title="Fix these to save">
        <ul class="mb-0 pl-4"><li v-for="e in errors" :key="e">{{ e }}</li></ul>
      </MpAlert>

      <MpAlert v-if="makesNewVersion" tone="warning" :title="`Saving creates version ${nextVersion}`">
        This rule is active. {{ subscribersOnRule.length }} existing subscriber(s) stay on their current version.
        New subscribers get version {{ nextVersion }}.
      </MpAlert>

      <v-card variant="flat" border rounded="lg" class="pa-5">
        <h3 class="text-subtitle-1 font-weight-bold mb-3">1. Name and status</h3>
        <div class="form-row">
          <v-text-field v-model="form.name" label="Rule name" hide-details="auto" />
          <v-select v-model="form.status" label="Status" :items="[{ title: 'Active', value: 'active' }, { title: 'Paused', value: 'paused' }, { title: 'Draft', value: 'draft' }]" hide-details />
        </div>
      </v-card>

      <v-card variant="flat" border rounded="lg" class="pa-5">
        <h3 class="text-subtitle-1 font-weight-bold mb-1">2. Trigger</h3>
        <p class="text-body-2 text-medium-emphasis">The rule attaches at sign-up to subscriptions on this product or variant, and plan.</p>
        <div class="form-row form-row--3">
          <v-select v-model="form.trigger.productId" label="Product" :items="productItems" hide-details />
          <v-select v-model="triggerVariant" label="Variant" :items="variantItems(form.trigger.productId, true)" hide-details :disabled="!variantItems(form.trigger.productId, false).length" />
          <v-select v-model="triggerPlan" label="Plan" :items="planItems" hide-details />
        </div>
      </v-card>

      <v-card variant="flat" border rounded="lg" class="pa-5">
        <h3 class="text-subtitle-1 font-weight-bold mb-1">3. Steps</h3>
        <p class="text-body-2 text-medium-emphasis">Each step runs after an order is charged. The change shows on the next order.</p>

        <ol class="steps">
          <li v-for="(step, si) in form.steps" :key="si" class="step">
            <div class="step__head">
              <span class="step__num">Step {{ si + 1 }}</span>
              <v-text-field v-model.number="step.afterOrder" type="number" min="1" label="After order" hide-details density="compact" class="step__order" />
              <v-spacer />
              <v-btn v-if="form.steps.length > 1" variant="text" size="small" class="text-none" prepend-icon="trash-2" @click="form.steps.splice(si, 1)">Remove step</v-btn>
            </div>

            <div v-for="(a, ai) in step.actions" :key="ai" class="action">
              <v-select :model-value="a.kind" :items="actionKinds" label="Action" hide-details density="compact" class="action__kind" @update:model-value="setKind(step, ai, $event)">
                <template #item="{ props: p, item }">
                  <v-list-item v-bind="p">
                    <template #append><ScopeBadge :scope="item.raw.scope" /></template>
                  </v-list-item>
                </template>
              </v-select>

              <template v-if="a.kind === 'swap'">
                <v-select v-model="a.toProductId" label="To product" :items="productItems" hide-details density="compact" />
                <v-select v-model="a.toVariantId" label="To variant" :items="variantItems(a.toProductId, false)" hide-details density="compact" :disabled="!variantItems(a.toProductId, false).length" />
              </template>
              <template v-else-if="a.kind === 'price'">
                <v-select v-model="a.mode" label="Change" :items="[{ title: 'Discount %', value: 'discount_pct' }, { title: 'Fixed price per item (kr)', value: 'fixed_price' }]" hide-details density="compact" />
                <v-text-field v-model.number="a.value" type="number" :label="a.mode === 'discount_pct' ? '% off' : 'Price (kr, incl. tax)'" hide-details density="compact" />
              </template>
              <template v-else-if="a.kind === 'quantity'">
                <v-text-field v-model.number="a.qty" type="number" min="1" label="Quantity per delivery" hide-details density="compact" />
              </template>
              <template v-else-if="a.kind === 'frequency'">
                <v-text-field v-model.number="a.count" type="number" min="1" label="Every" hide-details density="compact" />
                <v-select v-model="a.unit" label="Unit" :items="[{ title: 'Months', value: 'month' }, { title: 'Weeks', value: 'week' }]" hide-details density="compact" />
              </template>
              <template v-else-if="a.kind === 'add_one_time'">
                <v-select v-model="a.variantId" label="Add" :items="variantItems(a.productId, false)" hide-details density="compact" />
                <v-text-field v-model.number="a.qty" type="number" min="1" label="Qty" hide-details density="compact" />
                <v-text-field v-model.number="a.onOrder" type="number" min="1" label="On order" hide-details density="compact" />
              </template>
              <template v-else-if="a.kind === 'unpack'">
                <div class="text-body-2 action__unpack">
                  Into: <span v-for="(it, ii) in a.into" :key="ii">{{ ii ? ' + ' : '' }}{{ it.qty }} × {{ ops.productTitle(it.productId, it.variantId) }}</span>.
                  <span class="text-medium-emphasis">The first item stays on this subscription; each other item becomes its own subscription.</span>
                </div>
              </template>

              <v-btn icon="x" variant="text" size="small" :aria-label="`Remove action ${ai + 1}`" :disabled="step.actions.length === 1" @click="step.actions.splice(ai, 1)" />
            </div>
            <v-btn variant="text" size="small" class="text-none" prepend-icon="plus" @click="addAction(step)">Add action</v-btn>
          </li>
        </ol>
        <v-btn variant="outlined" class="text-none" prepend-icon="plus" @click="addStep">Add step</v-btn>
        <span class="ml-2"><ScopeBadge scope="P1" /> <span class="text-caption text-medium-emphasis">Multi-step sequences</span></span>

        <v-divider class="my-4" />
        <div class="d-flex flex-wrap align-center ga-6">
          <v-switch v-model="form.loop" color="primary" inset hide-details density="compact" label="Loop: start again after the last step (ongoing sequence)" />
          <div class="d-flex align-center ga-2">
            <v-checkbox v-model="form.hasEnd" hide-details density="compact" label="End the rule after order" />
            <v-text-field v-model.number="form.endAfterOrders" type="number" min="1" hide-details density="compact" :disabled="!form.hasEnd" style="max-width: 96px" aria-label="End after order number" />
          </div>
        </div>
      </v-card>

      <v-card v-if="existing" variant="flat" border rounded="lg" class="pa-5">
        <div class="d-flex align-center ga-2 mb-2">
          <h3 class="text-subtitle-1 font-weight-bold">Versions</h3>
          <ScopeBadge scope="P0" />
        </div>
        <v-table density="compact">
          <thead><tr><th class="text-left">Version</th><th class="text-left">Created</th><th class="text-left">Steps</th><th class="text-right">Subscribers on it</th></tr></thead>
          <tbody>
            <tr v-for="v in versionRows" :key="v.version">
              <td>v{{ v.version }}<span v-if="v.version === versionRows.length" class="text-caption text-success ml-1">new subscribers</span></td>
              <td>{{ formatDate(v.createdAt.slice(0, 10)) }}</td>
              <td class="text-caption">{{ v.steps.map((s) => `After ${s.afterOrder}: ${s.actions.map((a) => ops.actionText(a)).join(', ')}`).join(' · ') }}{{ v.changeNote ? ` — ${v.changeNote}` : '' }}</td>
              <td class="text-right">{{ v.subscribers }}</td>
            </tr>
          </tbody>
        </v-table>
        <v-text-field v-if="makesNewVersion" v-model="form.changeNote" label="What changed (optional)" class="mt-3" hide-details />
      </v-card>

      <div class="d-flex ga-2">
        <v-btn color="primary" variant="flat" class="text-none" @click="save">{{ makesNewVersion ? `Save as version ${nextVersion}` : existing ? 'Save' : 'Create rule' }}</v-btn>
        <v-btn variant="text" class="text-none" :to="`${base}/automation/rules`">Cancel</v-btn>
      </div>
    </div>

    <aside class="rule-editor__preview">
      <v-card variant="flat" border rounded="lg" class="pa-4">
        <h3 class="text-subtitle-1 font-weight-bold mb-1">What a new subscriber gets</h3>
        <p class="text-caption text-medium-emphasis">Order by order, with this rule. Prices in SEK incl. tax, before shipping.</p>
        <ol class="preview">
          <li v-for="p in preview" :key="p.order">
            <div class="d-flex justify-space-between ga-2">
              <strong>Order {{ p.order }}</strong>
              <span>{{ p.price }}</span>
            </div>
            <div class="text-body-2">{{ p.contents }} <span class="text-medium-emphasis">· {{ p.frequency }}</span></div>
            <div v-if="p.note" class="text-caption preview__note"><v-icon size="12" icon="repeat" /> {{ p.note }}</div>
          </li>
        </ol>
      </v-card>
    </aside>
  </div>
</template>

<style scoped>
.rule-editor {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 320px;
  gap: var(--mp-space-20);
  align-items: start;
}
@media (max-width: 1100px) {
  .rule-editor { grid-template-columns: 1fr; }
}
.rule-editor__preview {
  position: sticky;
  top: var(--mp-space-16);
}
.form-row {
  display: grid;
  grid-template-columns: 2fr 1fr;
  gap: var(--mp-space-12);
}
.form-row--3 {
  grid-template-columns: repeat(3, 1fr);
}
.steps {
  list-style: none;
  padding: 0;
  margin: 0 0 var(--mp-space-12);
  display: flex;
  flex-direction: column;
  gap: var(--mp-space-12);
}
.step {
  border: 1px solid rgb(var(--v-theme-on-surface), 0.12);
  border-radius: 8px;
  padding: var(--mp-space-12);
}
.step__head {
  display: flex;
  align-items: center;
  gap: var(--mp-space-12);
  margin-bottom: var(--mp-space-8);
}
.step__num {
  font-weight: 700;
}
.step__order {
  max-width: 140px;
}
.action {
  display: flex;
  align-items: center;
  gap: var(--mp-space-8);
  margin-bottom: var(--mp-space-8);
}
.action > * {
  flex: 1 1 0;
  min-width: 0;
}
.action__kind {
  flex: 1.6 1 0 !important;
}
.action > .v-btn {
  flex: 0 0 auto;
}
.action__unpack {
  flex: 3 1 0 !important;
}
.preview {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: var(--mp-space-8);
}
.preview li {
  padding-bottom: var(--mp-space-8);
  border-bottom: 1px solid rgb(var(--v-theme-on-surface), 0.08);
}
.preview__note {
  color: rgb(var(--v-theme-primary));
}
</style>
