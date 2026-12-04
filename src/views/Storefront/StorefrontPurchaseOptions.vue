<script lang="ts">
import { defaultOption, frequencyLabel, maxDiscount, minDiscount } from '@/stores/useSellingPlans'
import type { PlanOption, PurchaseBlockSettings, SellingPlan } from '@/stores/useSellingPlans'

/** The shopper's pick: null = one-time purchase. */
export interface SubscriptionChoice {
  plan: SellingPlan
  /** The plan option (interval + its own discount). */
  option: PlanOption
}

/**
 * "Subscribe and save 20%" when every plan option has the same discount,
 * "Subscribe and save up to 30%" when they differ. Labels not ending in
 * "save" read "3-month supply, save 30%".
 */
export function optionLabel(plan: SellingPlan): string {
  const max = maxDiscount(plan)
  if (!max) return plan.shopperLabel
  const pct = minDiscount(plan) === max ? `${max}%` : `up to ${max}%`
  return /save$/i.test(plan.shopperLabel.trim())
    ? `${plan.shopperLabel.trim()} ${pct}`
    : `${plan.shopperLabel.trim()}, save ${pct}`
}

export const ONE_TIME_KEY = 'one_time'

/** "1-month": an interval key, the same across plans and products. */
export function intervalKey(o: { count: number; unit: string }): string {
  return `${o.count}-${o.unit}`
}

/** One selectable row: one-time, or one plan option of one plan. */
export interface PurchaseChoice {
  key: string
  plan: SellingPlan | null
  option: PlanOption | null
  /** "Deliver every 3 months" / "One-time purchase". */
  title: string
}

/** Every choice, all shown at once: one-time first, then each plan's options in order. */
export function purchaseChoices(plans: SellingPlan[], subscriptionOnly: boolean): PurchaseChoice[] {
  return [
    ...(subscriptionOnly ? [] : [{ key: ONE_TIME_KEY, plan: null, option: null, title: 'One-time purchase' }]),
    ...plans.flatMap((plan) => plan.options.map((option) => ({
      key: `${plan.id}:${intervalKey(option)}`,
      plan,
      option,
      title: `Deliver ${frequencyLabel(option)}`,
    }))),
  ]
}

/**
 * The pre-selected choice from the block's default. Settings are store-wide, so
 * a subscription default names an interval ("3-month"); a product without that
 * interval falls back to its first plan's default option.
 */
export function defaultChoiceKey(choices: PurchaseChoice[], settings: Pick<PurchaseBlockSettings, 'defaultSelection' | 'defaultInterval'>): string {
  const subs = choices.filter((c) => c.plan)
  if (settings.defaultSelection === 'one_time' && choices[0]?.key === ONE_TIME_KEY) return ONE_TIME_KEY
  const byInterval = settings.defaultInterval ? subs.find((c) => intervalKey(c.option!) === settings.defaultInterval) : undefined
  const firstPlan = subs[0]?.plan
  const planDefault = firstPlan ? subs.find((c) => c.plan === firstPlan && c.option === defaultOption(firstPlan)) : undefined
  return (byInterval ?? planDefault ?? choices[0])?.key ?? ONE_TIME_KEY
}
</script>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { formatMoney, money, parseDecimal, zero } from '@/maropay/money'
import type { Money } from '@/maropay/money'
import { discountedMoney, track, useSellingPlansStore } from '@/stores/useSellingPlans'
import { fromBase } from '@/stores/subscriptions/currency'
import { useSubscriptionOpsStore } from '@/stores/useSubscriptionOps'
import type { WidgetConfig } from '@/stores/useSubscriptionOps'
import StorefrontAnchor from './StorefrontAnchor.vue'

// Subscribe and save on the product page (PRD: the PDP "Purchase options"
// block). Every choice is visible at once: one-time purchase, then each plan
// option of each active plan (MVP: up to 3 plans) with its own price and saving.
// The settings (style, default selection, policy text, terms link) come from the
// theme block in the store builder, held store-wide in useSellingPlans.blockSettings.
// The parent renders this only when the product (and variant) has a plan.

const props = defineProps<{
  productId: number
  variantId?: number
  /** Active plans for the product and variant, already capped. */
  plans: SellingPlan[]
  subscriptionOnly: boolean
  /** One-time unit price (variant price when there is one), decimal string. */
  price: string
  currency: string
  /** The widget configuration this product uses (the pilot merchant has 5); overrides the store-wide block settings. */
  config?: WidgetConfig
}>()

const choice = defineModel<SubscriptionChoice | null>({ required: true })
/** Quantity upsell: the shopper takes 2 per delivery for an extra discount. */
const upsell = defineModel<boolean>('upsell', { default: false })

const store = useSellingPlansStore()
const ops = useSubscriptionOpsStore()
const settings = computed(() => ({
  ...store.blockSettings,
  ...(props.config ? { widgetStyle: props.config.style, defaultSelection: props.config.defaultSelection } : {}),
}))
/** Block style from the builder: cards (default), plain radio buttons, or one dropdown. */
const widgetStyle = computed(() => settings.value.widgetStyle ?? 'cards')
const hasSubscriptions = computed(() => store.shopperSubscriptions.some((s) => s.status !== 'cancelled'))

const choices = computed(() => purchaseChoices(props.plans, props.subscriptionOnly))
const oneTime = computed(() => choices.value.find((c) => !c.plan) ?? null)
/** Subscription choices grouped by plan, under the plan's shopper label. */
const groups = computed(() => props.plans.map((plan) => ({ plan, choices: choices.value.filter((c) => c.plan === plan) })))

const selectedKey = ref<string>(ONE_TIME_KEY)
const selected = computed(() => choices.value.find((c) => c.key === selectedKey.value) ?? null)

const oneTimePrice = computed(() => parseDecimal(props.price, props.currency) ?? zero(props.currency))

function emitChoice(): void {
  const c = selected.value
  choice.value = c?.plan && c.option ? { plan: c.plan, option: c.option } : null
}

/** New product or variant: start from the block's default selection. */
function resetSelection(): void {
  selectedKey.value = defaultChoiceKey(choices.value, settings.value)
  emitChoice()
}

watch(
  () => [props.productId, props.variantId, props.plans.map((p) => p.id).join(), settings.value.defaultSelection, settings.value.defaultInterval],
  resetSelection,
  { immediate: true },
)

// Viewed once per product view (a variant switch doesn't count again).
let viewedFor: number | null = null
watch(() => props.productId, (id) => {
  if (viewedFor === id) return
  viewedFor = id
  track('subscription_option_viewed', {
    product_id: id,
    plan_count: props.plans.length,
    purchase_option: props.subscriptionOnly ? 'subscription_only' : 'both',
    default_selection: selected.value?.plan ? 'subscription' : 'one_time',
  })
}, { immediate: true })

function select(key: string): void {
  if (selectedKey.value === key) return
  selectedKey.value = key
  emitChoice()
  const c = selected.value
  track('subscription_option_selected', {
    product_id: props.productId,
    variant_id: props.variantId ?? null,
    purchase_type: c?.plan ? 'subscription' : 'one_time',
    plan_id: c?.plan?.id ?? null,
    frequency: c?.option ? frequencyLabel(c.option) : null,
    discount_pct: c?.option?.discountPct ?? 0,
  })
}

/**
 * A plan with a fixed quantity is priced per delivery (3 × unit − discount),
 * unless the merchant set a delivery price (the pilot merchant's 880 kr on the 3-month supply).
 */
function deliveryMoneyOf(c: PurchaseChoice): Money | null {
  if (!c.plan || !c.option) return null
  const override = store.priceOverrideFor(props.productId, c.plan.id, props.variantId)
  if (override) return parseDecimal(fromBase(override, props.currency), props.currency)
  const qty = c.plan.quantity ?? 1
  if (qty <= 1) return null
  const unit = discountedMoney(props.price, c.option.discountPct, props.currency)
  return money(unit.amount * qty, props.currency)
}

function priceOf(c: PurchaseChoice): string {
  const delivery = deliveryMoneyOf(c)
  if (delivery) return formatMoney(delivery)
  return c.option ? formatMoney(discountedMoney(props.price, c.option.discountPct, props.currency)) : formatMoney(oneTimePrice.value)
}

/** "Was" price for the choice: one-time price × the plan's quantity. */
function wasOf(c: PurchaseChoice): string {
  const qty = c.plan?.quantity ?? 1
  return formatMoney(money(oneTimePrice.value.amount * qty, props.currency))
}

function perLabel(c: PurchaseChoice): string {
  const qty = c.plan?.quantity ?? 1
  return qty > 1 ? `per delivery of ${qty}` : ''
}

const renewsAs = computed(() => {
  const c = selected.value
  if (!c?.plan || props.config?.showRenewsAs === false) return ''
  return ops.renewsAsForChoice(props.productId, props.variantId, c.plan, upsell.value ? 2 : 1)
})

/** Upsell offered on single-quantity plans only. */
const showUpsell = computed(() => !!props.config?.quantityUpsell && !!selected.value?.plan && (selected.value.plan.quantity ?? 1) === 1)
watch(showUpsell, (on) => { if (!on) upsell.value = false })

/** Dropdown text: "Deliver every 3 months · save 30% · $20.30". */
function dropdownText(c: PurchaseChoice): string {
  const save = c.option?.discountPct ? ` · save ${c.option.discountPct}%` : ''
  const plan = c.plan && props.plans.length > 1 ? `${c.plan.shopperLabel}: ` : ''
  return `${plan}${c.title}${save} · ${priceOf(c)}`
}
</script>

<template>
  <fieldset class="sf-po">
    <legend class="sf-po__legend">Purchase options</legend>

    <!-- Dropdown style: every choice in one select. -->
    <label v-if="widgetStyle === 'dropdown'" class="sf-po__freq-field">
      <span class="d-sr-only">Purchase option</span>
      <select class="sf-input sf-po__select" :value="selectedKey" @change="select(($event.target as HTMLSelectElement).value)">
        <option v-for="c in choices" :key="c.key" :value="c.key">{{ dropdownText(c) }}</option>
      </select>
    </label>

    <!-- Cards / radio buttons: every choice visible. -->
    <div v-else class="sf-po__options" :class="{ 'sf-po__options--radio': widgetStyle === 'radio' }">
      <label v-if="oneTime" class="sf-po__card" :class="{ 'is-selected': selectedKey === oneTime.key }">
        <input type="radio" name="sf-po" :value="oneTime.key" :checked="selectedKey === oneTime.key" @change="select(oneTime.key)">
        <span class="sf-po__label">{{ oneTime.title }}</span>
        <span class="sf-po__price">{{ priceOf(oneTime) }}</span>
      </label>

      <template v-for="g in groups" :key="g.plan.id">
        <p class="sf-po__group">
          {{ optionLabel(g.plan) }}
          <span v-if="config?.badge && g.plan === plans[plans.length - 1] && plans.length > 1" class="sf-po__badge">{{ config.badge }}</span>
        </p>
        <label v-for="c in g.choices" :key="c.key" class="sf-po__card" :class="{ 'is-selected': selectedKey === c.key }">
          <input type="radio" name="sf-po" :value="c.key" :checked="selectedKey === c.key" @change="select(c.key)">
          <span class="sf-po__label">
            {{ c.title }}
            <span v-if="c.option?.discountPct" class="sf-po__save">Save {{ c.option.discountPct }}%</span>
          </span>
          <span class="sf-po__price">
            <s v-if="c.option?.discountPct" class="sf-muted sf-po__was"><span class="d-sr-only">Was </span>{{ wasOf(c) }}</s>
            {{ priceOf(c) }}
            <span v-if="perLabel(c)" class="sf-muted sf-po__per">{{ perLabel(c) }}</span>
          </span>
        </label>
      </template>
    </div>

    <p v-if="renewsAs" class="sf-po__renews" aria-live="polite">
      <v-icon size="14" aria-hidden="true">repeat</v-icon>
      <span><strong>Renews as:</strong> {{ renewsAs }}</span>
    </p>

    <label v-if="showUpsell" class="sf-po__upsell">
      <input v-model="upsell" type="checkbox">
      <span>Get <strong>2 per delivery</strong> and save an extra {{ config?.upsellExtraPct }}%</span>
    </label>

    <p v-if="settings.policyText || settings.termsUrl || hasSubscriptions" class="sf-po__policy sf-muted">
      <v-icon size="14" aria-hidden="true">refresh-cw</v-icon>
      <span>
        {{ settings.policyText }}
        <template v-if="settings.termsUrl">
          <StorefrontAnchor :href="settings.termsUrl" class="sf-po__link">Subscription terms</StorefrontAnchor>
        </template>
        <template v-if="hasSubscriptions">
          <span v-if="settings.termsUrl" aria-hidden="true"> · </span>
          <StorefrontAnchor href="/account/subscriptions" class="sf-po__link">My subscriptions</StorefrontAnchor>
        </template>
      </span>
    </p>
  </fieldset>
</template>

<style scoped src="./storefront-controls.css"></style>
<style scoped>
/* P4-8 — out of system on purpose: see StorefrontLayout.vue. */
.sf-po__renews {
  display: flex;
  gap: 6px;
  align-items: flex-start;
  margin: 0;
  padding: 10px 12px;
  border-radius: 8px;
  background: #f1f5ff;
  color: #1e3a8a;
  font-size: 13px;
}

.sf-po__renews .v-icon {
  margin-top: 2px;
}

.sf-po__upsell {
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 10px 12px;
  border: 1px dashed #c9c9c9;
  border-radius: 8px;
  font-size: 13px;
  cursor: pointer;
}

.sf-po__badge {
  margin-left: 6px;
  padding: 1px 8px;
  border-radius: 999px;
  background: #111;
  color: #fff;
  font-size: 11px;
  font-weight: 700;
}

.sf-po__per {
  display: block;
  font-size: 11px;
  font-weight: 400;
}

.sf-po {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

.sf-po__legend {
  float: left;
  width: 100%;
  margin: 0 0 2px;
  padding: 0;
  font-size: 14px;
  font-weight: 600;
}

.sf-po__options {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.sf-po__card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 16px;
  border: 1px solid var(--sf-input-border, #c9c9c9);
  border-radius: 8px;
  cursor: pointer;
}



.sf-po__options--radio {
  gap: 4px;
}

.sf-po__options--radio .sf-po__card {
  padding: 8px 0;
  border: 0;
  border-radius: 0;
}

.sf-po__options--radio .sf-po__card.is-selected {
  box-shadow: none;
}

.sf-po__card.is-selected {
  border-color: var(--sf-brand, #121011);
  box-shadow: inset 0 0 0 1px var(--sf-brand, #121011);
}

.sf-po input[type='radio'] {
  width: 18px;
  height: 18px;
  margin: 0;
  flex-shrink: 0;
  accent-color: var(--sf-brand, #121011);
}

.sf-po input[type='radio']:focus-visible {
  outline: 2px solid var(--sf-accent, #2563eb);
  outline-offset: 2px;
}

.sf-po__label {
  flex: 1;
  min-width: 0;
  font-size: 15px;
  font-weight: 500;
}

.sf-po__price {
  display: inline-flex;
  align-items: baseline;
  gap: 8px;
  font-size: 15px;
  font-weight: 600;
  white-space: nowrap;
}

.sf-po__group {
  margin: 6px 0 0;
  font-size: 13px;
  font-weight: 600;
}

.sf-po__save {
  display: inline-block;
  margin-left: 6px;
  padding: 1px 6px;
  border-radius: 4px;
  background: #e7f4ea;
  color: #1d6b34;
  font-size: 12px;
  font-weight: 600;
  vertical-align: 1px;
}

.sf-po__was {
  font-size: 13px;
  font-weight: 400;
}


.sf-po__freq-field {
  display: block;
}

.sf-po__select {
  height: 44px;
}


.sf-po__policy {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: 0;
  font-size: 13px;
  line-height: 18px;
}

.sf-po__policy .v-icon {
  margin-top: 2px;
}

.sf-po__link {
  text-decoration: underline !important;
}
</style>
