import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { formatMoney, money, parseDecimal } from '@/maropay/money'
import type { Money } from '@/maropay/money'
import { useCommerceStore } from './useCommerce'
import {
  STARTER_KIT_ID, CALM_ID, VARIANT_BAG, VARIANT_CAN,
  addInterval, daysUntil, deliveryMoney, discountedPrice, formatDate, frequencyLabel, itemNoun, toIsoDate, today, upcomingOrders,
  useSellingPlansStore,
} from './useSellingPlans'
import type { Frequency, FrequencyUnit, PurchaseWidgetStyle, SellingPlan, ShopperSubscription, SubscriptionLineData } from './useSellingPlans'
import { clockOffsetDays, nowIso } from './subscriptions/clock'
import { BASE_CURRENCY, DEFAULT_SHIPPING_ZONES, convert, fromBase, liveRate, zoneFor } from './subscriptions/currency'
import type { ShippingZone } from './subscriptions/currency'

// Subscription operations for the pilot merchant / Recharge parity build: renewal rules
// (automation), the renewal simulator and its event log, failed payment
// recovery, shipping on renewals, widget configurations, segments, migration
// state and reporting. It works on the subscriptions held in useSellingPlans and
// hooks into it for sign-ups, skips and card updates.
//
// Mock data and mock payments only. Persists to localStorage; `resetAll()`
// restores the pilot seed and the real date.

// ── Types ─────────────────────────────────────────────────────────────────────

/** Scope badge on every new screen. */
export type ScopeTag = 'P0' | 'P1' | 'P2' | 'Pilot unknown'

export type RuleTemplate =
  | 'starter_to_refill' | 'trial_to_subscription' | 'welcome_offer'
  | 'fixed_sequence' | 'ongoing_sequence' | 'kit_unpacking' | 'custom'

export type RuleAction =
  | { kind: 'swap'; toProductId: number; toVariantId?: number }
  | { kind: 'price'; mode: 'discount_pct' | 'fixed_price'; value: number }
  | { kind: 'quantity'; qty: number }
  | { kind: 'frequency'; count: number; unit: FrequencyUnit }
  | { kind: 'add_one_time'; productId: number; variantId?: number; qty: number; onOrder: number }
  | { kind: 'unpack'; into: { productId: number; variantId?: number; qty: number }[] }

export interface RuleStep {
  /** Runs after this order is charged; the change shows on the next order. */
  afterOrder: number
  actions: RuleAction[]
}

export interface RuleVersion {
  version: number
  createdAt: string
  steps: RuleStep[]
  /** Ongoing sequence: after the last step, start again from the first. */
  loop: boolean
  /** Optional end condition: the rule stops after this many orders. */
  endAfterOrders?: number
  changeNote?: string
}

export interface RuleTrigger {
  productId: number
  /** Undefined = any variant. */
  variantId?: number
  /** Undefined = any plan. */
  planId?: string
}

export type RuleStatus = 'active' | 'paused' | 'draft'

export interface RenewalRule {
  id: string
  name: string
  template: RuleTemplate
  status: RuleStatus
  /** 1 = checked first. One rule attaches per subscription, at sign-up. */
  priority: number
  trigger: RuleTrigger
  versions: RuleVersion[]
  lastRunAt?: string
  /** What we don't know about the pilot merchant's version of this rule. */
  pilotNote?: string
}

export type OpsEventKind =
  | 'charged' | 'rule_applied' | 'rule_ended' | 'minimum_reached'
  | 'payment_failed' | 'hard_decline' | 'payment_recovered' | 'retries_exhausted'
  | 'blocked' | 'skipped' | 'paused_skip' | 'cancelled' | 'reactivated' | 'merchant_change'
  | 'imported' | 'rule_version' | 'email' | 'clock'

export interface OpsEvent {
  id: string
  at: string
  kind: OpsEventKind
  subscriptionId?: string
  customer?: string
  title: string
  detail?: string
  ruleId?: string
  orderNumber?: string
}

export interface RuleSettings {
  /** A skipped order does not advance the rule step. */
  skipDoesNotAdvance: boolean
  /** A shopper changing product in the portal ends the rule for that subscription. */
  productChangeEndsRule: boolean
  /** Rules run on prepaid plans. */
  rulesOnPrepaid: boolean
  /** How the 3-month plan's first box (1 can + 2 refills) is sold. */
  mixedFirstOrder: 'kit_sku' | 'mixed_delivery'
}

export interface RecoverySettings {
  /** Days after the failed charge for each retry. */
  retryDays: number[]
  afterFinal: 'pause' | 'cancel' | 'keep'
  hardDeclineNoRetry: boolean
  notifyEachFailure: boolean
}

export interface ShippingSettings {
  chargeOnRenewals: boolean
  liveRates: boolean
  /** Simulates the carrier API being down: zone rates are charged instead. */
  liveRatesDown: boolean
  zones: ShippingZone[]
}

export interface WidgetConfig {
  id: string
  name: string
  style: PurchaseWidgetStyle
  defaultSelection: 'one_time' | 'subscription'
  showRenewsAs: boolean
  quantityUpsell: boolean
  /** Extra % off when the shopper takes 2 per delivery (quantity upsell). */
  upsellExtraPct: number
  badge: string
}

export interface Segment {
  id: string
  name: string
  /** Extra incentive % on renewals for members. */
  extraPct: number
  description: string
}

export interface MerchantAlert {
  id: string
  at: string
  subscriptionId: string
  text: string
  resolved: boolean
}

export interface AutomationError {
  subscriptionId: string
  customer: string
  kind: OpsEventKind
  label: string
  detail: string
  nextStep: string
  retryDate?: string
}

/** Rebuild record for a simulated renewal order (Commerce isn't persisted). */
interface RenewalOrderRecord {
  id: number
  orderNumber: string
  date: string
  customer: { name: string; email: string }
  lines: { product: string; sku: string; qty: number; price: string; subscriptionId: string; sequence: number }[]
  shipping: string
  total: string
  currency: string
  paymentMethod: string
}

/** One future order of a subscription, after the rules have run. */
export interface ProjectedOrder {
  date: string
  orderNumber: number
  contents: string
  goods: Money
  shipping: Money
  total: Money
  /** "Renewal rule: Can → Bag (refill) from this order". */
  ruleNote?: string
  addOns: string[]
}

// ── Pure helpers ──────────────────────────────────────────────────────────────

export const TEMPLATE_INFO: Record<RuleTemplate, { title: string; description: string; scope: ScopeTag }> = {
  starter_to_refill: { title: 'Starter to refill', description: 'The first order ships product X; renewals ship product Y.', scope: 'P0' },
  trial_to_subscription: { title: 'Trial to subscription', description: 'A trial size first, then the full product at the standard price.', scope: 'P0' },
  welcome_offer: { title: 'Welcome offer', description: 'A first-order price, then the standard subscription price.', scope: 'P0' },
  fixed_sequence: { title: 'Fixed sequence', description: 'A set series of changes, order by order, then it stops.', scope: 'P1' },
  ongoing_sequence: { title: 'Ongoing sequence', description: 'A series of changes that loops back to the start.', scope: 'P1' },
  kit_unpacking: { title: 'Kit unpacking', description: 'One kit becomes separate subscriptions for each item.', scope: 'P1' },
  custom: { title: 'Custom', description: 'Start from a blank rule.', scope: 'P0' },
}

export const EVENT_LABELS: Record<OpsEventKind, string> = {
  charged: 'Charged', rule_applied: 'Rule applied', rule_ended: 'Rule ended', minimum_reached: 'Minimum reached',
  payment_failed: 'Payment failed', hard_decline: 'Hard decline', payment_recovered: 'Payment recovered',
  retries_exhausted: 'Retries used up', blocked: 'Charge blocked', skipped: 'Skipped', paused_skip: 'Paused',
  cancelled: 'Cancelled', reactivated: 'Reactivated', merchant_change: 'Merchant change', imported: 'Imported',
  rule_version: 'Rule version', email: 'Email', clock: 'Time advanced',
}

export function latestVersion(rule: RenewalRule): RuleVersion {
  return rule.versions[rule.versions.length - 1]!
}

/** Steps that run after the given order count, honouring loops. */
export function stepsAfter(version: RuleVersion, orderCount: number): RuleStep[] {
  if (!version.steps.length) return []
  if (version.loop) {
    const cycle = Math.max(...version.steps.map((s) => s.afterOrder))
    const n = ((orderCount - 1) % cycle) + 1
    return version.steps.filter((s) => s.afterOrder === n)
  }
  return version.steps.filter((s) => s.afterOrder === orderCount)
}

export function lastStepOrder(version: RuleVersion): number {
  return version.steps.length ? Math.max(...version.steps.map((s) => s.afterOrder)) : 0
}

/** A subscription's line as rules see it. */
interface LineState {
  productId: number
  variantId?: number
  qty: number
  unitPrice: string
  discountPct: number
  frequency: Frequency
}

function plain<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T
}

function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

// ── Seed ──────────────────────────────────────────────────────────────────────

const SEED_AT = '2026-03-01T09:00:00.000Z'

function swapStep(toVariantId: number, toProductId = CALM_ID, qty?: number): RuleStep {
  const actions: RuleAction[] = [{ kind: 'swap', toProductId, toVariantId }]
  if (qty) actions.push({ kind: 'quantity', qty })
  return { afterOrder: 1, actions }
}

function v1(steps: RuleStep[], extra: Partial<RuleVersion> = {}): RuleVersion[] {
  return [{ version: 1, createdAt: SEED_AT, steps, loop: false, ...extra }]
}

/** Six active rules, matching the pilot merchant's count: five can-to-refill swaps and one general swap. */
function seedRules(): RenewalRule[] {
  return [
    { id: 'rule-monthly-can', name: 'Monthly: Can → Bag (refill)', template: 'starter_to_refill', status: 'active', priority: 1,
      trigger: { productId: CALM_ID, variantId: VARIANT_CAN, planId: 'plan-monthly' }, versions: v1([swapStep(VARIANT_BAG)]), lastRunAt: `${addInterval(today(), { count: 1, unit: 'week' }, -1)}T06:00:00.000Z` },
    { id: 'rule-3m-can', name: '3-month: first box → 3 refills', template: 'starter_to_refill', status: 'active', priority: 2,
      trigger: { productId: CALM_ID, variantId: VARIANT_CAN, planId: 'plan-3month' }, versions: v1([swapStep(VARIANT_BAG)]), lastRunAt: `${addInterval(today(), { count: 1, unit: 'week' }, -2)}T06:00:00.000Z` },
    { id: 'rule-3m-kit', name: '3-month: starter kit → 3 refills', template: 'starter_to_refill', status: 'active', priority: 3,
      trigger: { productId: STARTER_KIT_ID, planId: 'plan-3month' }, versions: v1([swapStep(VARIANT_BAG, CALM_ID, 3)]),
      pilotNote: 'Used when the first box is sold as a kit SKU (Option A).' },
    { id: 'rule-legacy-monthly', name: 'Monthly (2025): Can → Bag (refill)', template: 'starter_to_refill', status: 'active', priority: 4,
      trigger: { productId: CALM_ID, variantId: VARIANT_CAN, planId: 'plan-monthly-legacy' }, versions: v1([swapStep(VARIANT_BAG)]), lastRunAt: '2026-11-02T06:00:00.000Z',
      pilotNote: 'Pilot unknown: we assume the older Recharge plans carry their own swap rules.' },
    { id: 'rule-legacy-3m', name: '3-month (2025): first box → 3 refills', template: 'starter_to_refill', status: 'active', priority: 5,
      trigger: { productId: CALM_ID, variantId: VARIANT_CAN, planId: 'plan-3month-legacy' }, versions: v1([swapStep(VARIANT_BAG)]),
      pilotNote: 'Pilot unknown: we assume the older Recharge plans carry their own swap rules.' },
    { id: 'rule-general', name: 'General: any plan, Can → Bag (refill)', template: 'custom', status: 'active', priority: 6,
      trigger: { productId: CALM_ID, variantId: VARIANT_CAN }, versions: v1([swapStep(VARIANT_BAG)]),
      pilotNote: 'Pilot unknown: what the pilot merchant’s general swap rule covers. Modelled as a catch-all for any plan.' },
  ]
}

function seedRuleSettings(): RuleSettings {
  return { skipDoesNotAdvance: true, productChangeEndsRule: true, rulesOnPrepaid: true, mixedFirstOrder: 'mixed_delivery' }
}

function seedRecovery(): RecoverySettings {
  return { retryDays: [1, 3, 7], afterFinal: 'pause', hardDeclineNoRetry: true, notifyEachFailure: true }
}

function seedShipping(): ShippingSettings {
  return { chargeOnRenewals: true, liveRates: true, liveRatesDown: false, zones: plain(DEFAULT_SHIPPING_ZONES) }
}

function seedWidgets(): WidgetConfig[] {
  return [
    { id: 'w-calm-blend', name: 'Calm Blend PDP (default)', style: 'cards', defaultSelection: 'subscription', showRenewsAs: true, quantityUpsell: true, upsellExtraPct: 5, badge: 'Most popular' },
    { id: 'w-compact', name: 'Compact radio', style: 'radio', defaultSelection: 'subscription', showRenewsAs: true, quantityUpsell: false, upsellExtraPct: 0, badge: '' },
    { id: 'w-dropdown', name: 'Dropdown (landing pages)', style: 'dropdown', defaultSelection: 'subscription', showRenewsAs: true, quantityUpsell: false, upsellExtraPct: 0, badge: '' },
    { id: 'w-onetime-first', name: 'One-time first', style: 'cards', defaultSelection: 'one_time', showRenewsAs: true, quantityUpsell: false, upsellExtraPct: 0, badge: '' },
    { id: 'w-kit', name: 'Starter kit (subscription only)', style: 'cards', defaultSelection: 'subscription', showRenewsAs: true, quantityUpsell: false, upsellExtraPct: 0, badge: 'Best value' },
  ]
}

function seedSegments(): Segment[] {
  return [
    { id: 'VIP', name: 'VIP', extraPct: 5, description: '6+ orders. Extra 5% off renewals.' },
    { id: 'New customer', name: 'New customer', extraPct: 0, description: 'First 60 days. No extra incentive.' },
    { id: 'Win-back', name: 'Win-back', extraPct: 10, description: 'Reactivated after a cancel. Extra 10% for 2 orders.' },
  ]
}

// ── Store ─────────────────────────────────────────────────────────────────────

const KEY = 'mp.subscriptionOps.v1'

interface Persisted {
  rules: RenewalRule[]
  events: OpsEvent[]
  ruleSettings: RuleSettings
  recovery: RecoverySettings
  shipping: ShippingSettings
  widgets: WidgetConfig[]
  widgetAssignments: Record<string, string>
  segments: Segment[]
  bundlesEnabled: boolean
  alerts: MerchantAlert[]
  renewalOrders: RenewalOrderRecord[]
  nextOrderSeq: number
  shopperCurrency: string
  rechargeChargingDisabledAt: string | null
}

function load(): Partial<Persisted> | null {
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? (JSON.parse(raw) as Partial<Persisted>) : null
  } catch {
    return null
  }
}

export const useSubscriptionOpsStore = defineStore('subscriptionOps', () => {
  const plans = useSellingPlansStore()
  const commerce = useCommerceStore()
  const saved = load()

  const rules = ref<RenewalRule[]>(saved?.rules ?? seedRules())
  const events = ref<OpsEvent[]>(saved?.events ?? [])
  const ruleSettings = ref<RuleSettings>({ ...seedRuleSettings(), ...saved?.ruleSettings })
  const recovery = ref<RecoverySettings>({ ...seedRecovery(), ...saved?.recovery })
  const shipping = ref<ShippingSettings>(saved?.shipping ?? seedShipping())
  const widgets = ref<WidgetConfig[]>(saved?.widgets ?? seedWidgets())
  const widgetAssignments = ref<Record<string, string>>(saved?.widgetAssignments ?? { [CALM_ID]: 'w-calm-blend', [STARTER_KIT_ID]: 'w-kit' })
  const segments = ref<Segment[]>(saved?.segments ?? seedSegments())
  const bundlesEnabled = ref<boolean>(saved?.bundlesEnabled ?? false)
  const alerts = ref<MerchantAlert[]>(saved?.alerts ?? [{ id: 'alert-seed', at: `${today()}T06:00:00.000Z`, subscriptionId: 'sub-2024', text: 'Renewal blocked for Sigrún Jónsdóttir: variant removed (Bag 2-pack).', resolved: false }])
  const renewalOrders = ref<RenewalOrderRecord[]>(saved?.renewalOrders ?? [])
  const nextOrderSeq = ref<number>(saved?.nextOrderSeq ?? 10100)
  const shopperCurrency = ref<string>(saved?.shopperCurrency ?? BASE_CURRENCY)
  const rechargeChargingDisabledAt = ref<string | null>(saved?.rechargeChargingDisabledAt ?? null)

  watch([rules, events, ruleSettings, recovery, shipping, widgets, widgetAssignments, segments, bundlesEnabled, alerts, renewalOrders, nextOrderSeq, shopperCurrency, rechargeChargingDisabledAt], () => {
    try {
      localStorage.setItem(KEY, JSON.stringify({
        rules: rules.value, events: events.value, ruleSettings: ruleSettings.value, recovery: recovery.value,
        shipping: shipping.value, widgets: widgets.value, widgetAssignments: widgetAssignments.value, segments: segments.value,
        bundlesEnabled: bundlesEnabled.value, alerts: alerts.value, renewalOrders: renewalOrders.value,
        nextOrderSeq: nextOrderSeq.value, shopperCurrency: shopperCurrency.value, rechargeChargingDisabledAt: rechargeChargingDisabledAt.value,
      } satisfies Persisted))
    } catch {
      // Storage blocked: the demo lasts for this page view.
    }
  }, { deep: true })

  // Rebuild simulated renewal orders in Commerce after a reload.
  function rebuildOrder(r: RenewalOrderRecord): void {
    if (commerce.getOrderById(r.id)) return
    commerce.createCheckoutOrder({
      id: r.id, orderNumber: r.orderNumber, date: r.date, channelId: 'neelam-store', customer: r.customer,
      lineItems: r.lines.map((l) => {
        const s = plans.subscriptionById(l.subscriptionId)
        return {
          product: l.product, sku: l.sku, qty: l.qty, price: l.price,
          subscription: s ? {
            subscriptionId: s.id, productId: s.productId, productName: s.productName, variantId: s.variantId, variantTitle: s.variantTitle,
            planId: s.planId, planLabel: s.planLabel, frequency: s.frequency, discountPct: s.discountPct,
            unitPriceBefore: s.unitPrice, unitPriceAfter: l.price, sequence: l.sequence,
          } : undefined,
        }
      }),
      shipping: r.shipping, total: r.total, currency: r.currency,
      payment: { provider: 'maropay', paymentId: `pay_renewal_${r.id}`, paymentStatus: 'Paid', paymentMethod: r.paymentMethod, paymentCapturedAt: r.date },
      timeline: [{ text: `Recurring order created by subscription ${r.lines.map((l) => l.subscriptionId).join(', ')}`, date: r.date }],
    })
  }
  renewalOrders.value.forEach(rebuildOrder)

  // ── Lookups ──

  function ruleById(id: string | undefined): RenewalRule | undefined {
    return id ? rules.value.find((r) => r.id === id) : undefined
  }

  function versionOf(rule: RenewalRule, version?: number): RuleVersion {
    return rule.versions.find((v) => v.version === version) ?? latestVersion(rule)
  }

  const sortedRules = computed(() => [...rules.value].sort((a, b) => a.priority - b.priority))

  /** Highest-priority active rule whose trigger matches. */
  function matchRule(productId: number, variantId: number | undefined, planId: string): RenewalRule | undefined {
    return sortedRules.value.find((r) => r.status === 'active'
      && r.trigger.productId === productId
      && (r.trigger.variantId === undefined || r.trigger.variantId === variantId)
      && (r.trigger.planId === undefined || r.trigger.planId === planId))
  }

  function subscribersOn(ruleId: string): ShopperSubscription[] {
    return plans.subscriptions.filter((s) => s.ruleId === ruleId && s.status !== 'cancelled')
  }

  function productTitle(productId: number, variantId?: number): string {
    const p = commerce.products.find((x) => x.id === productId)
    const v = variantId !== undefined ? p?.detail?.variantsList.find((x) => x.id === variantId) : undefined
    const name = p?.name ?? `Product ${productId}`
    return v ? `${name} (${v.title})` : name
  }

  function variantExists(productId: number, variantId?: number): boolean {
    const p = commerce.products.find((x) => x.id === productId)
    if (!p) return false
    if (variantId === undefined) return true
    return !!p.detail?.variantsList.some((v) => v.id === variantId)
  }

  function unitPriceOf(productId: number, variantId?: number): string {
    const p = commerce.products.find((x) => x.id === productId)
    const v = variantId !== undefined ? p?.detail?.variantsList.find((x) => x.id === variantId) : undefined
    return v?.price || p?.price || '0'
  }

  /** "1 can", "3 refills", "2 × Calm Tea". */
  function contentsOf(productId: number, variantId: number | undefined, qty: number): string {
    const noun = itemNoun(productId, variantId, qty)
    return noun.endsWith('×') ? `${noun} ${productTitle(productId, variantId)}` : noun
  }

  function actionText(a: RuleAction, from?: LineState): string {
    switch (a.kind) {
      case 'swap': return `Swap ${from ? productTitle(from.productId, from.variantId) : 'product'} → ${productTitle(a.toProductId, a.toVariantId)}`
      case 'price': return a.mode === 'discount_pct' ? `Discount → ${a.value}% off` : `Price → ${formatMoney(parseDecimal(String(a.value), BASE_CURRENCY) ?? money(0, BASE_CURRENCY))} per item`
      case 'quantity': return `Quantity → ${a.qty}`
      case 'frequency': return `Frequency → ${frequencyLabel(a)}`
      case 'add_one_time': return `Add ${a.qty} × ${productTitle(a.productId, a.variantId)} to order ${a.onOrder}`
      case 'unpack': return `Unpack into ${a.into.map((i) => `${i.qty} × ${productTitle(i.productId, i.variantId)}`).join(' and ')}`
    }
  }

  function applyActions(state: LineState, actions: RuleAction[]): LineState {
    const next = { ...state, frequency: { ...state.frequency } }
    for (const a of actions) {
      if (a.kind === 'swap') {
        next.productId = a.toProductId
        next.variantId = a.toVariantId
        next.unitPrice = unitPriceOf(a.toProductId, a.toVariantId)
      } else if (a.kind === 'price') {
        if (a.mode === 'discount_pct') next.discountPct = a.value
        else { next.unitPrice = String(a.value); next.discountPct = 0 }
      } else if (a.kind === 'quantity') next.qty = a.qty
      else if (a.kind === 'frequency') next.frequency = { count: a.count, unit: a.unit }
      else if (a.kind === 'unpack' && a.into[0]) {
        // The kit's first item stays on this subscription; the rest become new ones (engine).
        next.productId = a.into[0].productId
        next.variantId = a.into[0].variantId
        next.qty = a.into[0].qty
        next.unitPrice = unitPriceOf(next.productId, next.variantId)
      }
    }
    return next
  }

  function stateOf(s: ShopperSubscription): LineState {
    return { productId: s.productId, variantId: s.variantId, qty: s.qty, unitPrice: s.unitPrice, discountPct: s.discountPct, frequency: { ...s.frequency } }
  }

  /** Orders the rule counts: skips don't advance the step unless the setting is off. */
  function ruleOrderCount(s: ShopperSubscription): number {
    return s.deliveriesCompleted + (ruleSettings.value.skipDoesNotAdvance ? 0 : (s.skippedOrders ?? 0))
  }

  function ruleRunsOn(s: ShopperSubscription): RenewalRule | undefined {
    const rule = ruleById(s.ruleId)
    if (!rule || s.ruleEnded || rule.status !== 'active') return undefined
    return rule
  }

  // ── Shipping ──

  function shippingSek(country: string | undefined, items: number): string {
    if (!shipping.value.chargeOnRenewals) return '0.00'
    const zone = zoneFor(shipping.value.zones, country)
    return shipping.value.liveRates && !shipping.value.liveRatesDown ? liveRate(zone, items) : zone.rate
  }

  function shippingLabel(country: string | undefined): string {
    const zone = zoneFor(shipping.value.zones, country)
    if (!shipping.value.chargeOnRenewals) return 'Free shipping'
    return shipping.value.liveRates && !shipping.value.liveRatesDown ? `Live rate (mock carrier), ${zone.name} zone` : `${zone.name} zone rate`
  }

  function segmentPct(s: ShopperSubscription): number {
    return segments.value.find((g) => g.id === s.segment)?.extraPct ?? 0
  }

  // ── Projection ("Renews as", upcoming orders) ──

  /** The next few orders after the rules have run, in the subscription's currency. */
  function project(s: ShopperSubscription, count = 4): ProjectedOrder[] {
    const cur = s.currency ?? BASE_CURRENCY
    const dates = upcomingOrders(s, count)
    let state = stateOf(s)
    const rule = ruleRunsOn(s)
    const version = rule ? versionOf(rule, s.ruleVersion) : undefined
    let ruleCount = ruleOrderCount(s)
    let applied = s.ruleOrderApplied ?? 0
    const out: ProjectedOrder[] = []
    dates.forEach((date, i) => {
      const orderNumber = s.deliveriesCompleted + 1 + i
      // Steps due after the orders so far run before this order is charged.
      let note: string | undefined
      if (version) {
        for (let n = applied + 1; n <= ruleCount; n++) {
          if (version.endAfterOrders && n > version.endAfterOrders) break
          for (const step of stepsAfter(version, n)) {
            const before = state
            state = applyActions(state, step.actions)
            note = `Renewal rule: ${step.actions.map((a) => actionText(a, before)).join(', ')}`
          }
        }
        applied = Math.max(applied, ruleCount)
      }
      const extra = Math.min(90, (s.saveOffer && s.saveOffer.ordersLeft > i ? s.saveOffer.pct : 0) + segmentPct(s))
      const goodsSek = parseFloat(discountedPrice(state.unitPrice, Math.min(90, state.discountPct + extra))) * state.qty
      const addOns = (s.oneTimeAddOns ?? []).filter((a) => a.onOrder === orderNumber)
      const addSek = addOns.reduce((n, a) => n + parseFloat(a.price) * a.qty, 0)
      const goods = parseDecimal(fromBase(goodsSek + addSek, cur), cur) ?? money(0, cur)
      const ship = parseDecimal(fromBase(shippingSek(s.country, state.qty), cur), cur) ?? money(0, cur)
      out.push({
        date, orderNumber, contents: contentsOf(state.productId, state.variantId, state.qty),
        goods, shipping: ship, total: money(goods.amount + ship.amount, cur), ruleNote: note,
        addOns: addOns.map((a) => `${a.qty} × ${a.title} (one-time)`),
      })
      ruleCount += 1
    })
    return out
  }

  /** "First box: 1 can + 2 refills. Then every 3 months: 3 refills." for a subscription. */
  function renewsAsFor(s: ShopperSubscription): string {
    if (s.status === 'cancelled') return ''
    const next = project(s, 2)
    if (!next.length) return ''
    const later = next[1] ?? next[0]!
    const freq = frequencyLabel(s.frequency)
    const cap = freq.charAt(0).toUpperCase() + freq.slice(1)
    if (s.deliveriesCompleted <= 1 && s.firstBox) return `First box: ${s.firstBox}. Then ${freq}: ${next[0]!.contents}.`
    if (next[0]!.contents !== later.contents) return `Next order: ${next[0]!.contents}. Then ${freq}: ${later.contents}.`
    return `${cap}: ${next[0]!.contents}.`
  }

  /** First box for a plan on a variant before purchase (mixed first box on the 3-month Can). */
  function firstBoxFor(productId: number, variantId: number | undefined, plan: SellingPlan): string {
    if (productId === STARTER_KIT_ID) return '1 can + 2 refills'
    if (productId === CALM_ID && variantId === VARIANT_CAN && plan.quantity === 3) return '1 can + 2 refills'
    return contentsOf(productId, variantId, plan.quantity ?? 1)
  }

  /** "Renews as" for a PDP / cart choice, before a subscription exists. */
  function renewsAsForChoice(productId: number, variantId: number | undefined, plan: SellingPlan, qty = 1): string {
    const option = plan.options.find((o) => o.isDefault) ?? plan.options[0]
    if (!option) return ''
    const useKit = productId === CALM_ID && variantId === VARIANT_CAN && plan.quantity === 3 && ruleSettings.value.mixedFirstOrder === 'kit_sku'
    const start: LineState = useKit
      ? { productId: STARTER_KIT_ID, qty: 1, unitPrice: unitPriceOf(STARTER_KIT_ID), discountPct: option.discountPct, frequency: option }
      : { productId, variantId, qty: plan.quantity ?? qty, unitPrice: unitPriceOf(productId, variantId), discountPct: option.discountPct, frequency: option }
    const rule = matchRule(start.productId, start.variantId, plan.id)
    const renewal = rule ? stepsAfter(latestVersion(rule), 1).reduce((st, step) => applyActions(st, step.actions), start) : start
    const first = firstBoxFor(productId, variantId, plan)
    const firstText = first === contentsOf(start.productId, start.variantId, start.qty) || useKit ? first : first
    return `First box: ${firstText}. Then ${frequencyLabel(renewal.frequency)}: ${contentsOf(renewal.productId, renewal.variantId, renewal.qty)}.`
  }

  /** Rule editor preview: what a new subscriber on the trigger gets, order by order. */
  function previewVersion(trigger: RuleTrigger, version: Pick<RuleVersion, 'steps' | 'loop' | 'endAfterOrders'>, orders = 6): { order: number; contents: string; price: string; frequency: string; note?: string }[] {
    const plan = (trigger.planId ? plans.planById(trigger.planId) : undefined) ?? plans.planById('plan-monthly')
    const option = plan?.options.find((o) => o.isDefault) ?? plan?.options[0] ?? { count: 1, unit: 'month' as const, discountPct: 0 }
    const variantId = trigger.variantId ?? commerce.products.find((p) => p.id === trigger.productId)?.detail?.variantsList[0]?.id
    let state: LineState = { productId: trigger.productId, variantId, qty: plan?.quantity ?? 1, unitPrice: unitPriceOf(trigger.productId, variantId), discountPct: option.discountPct, frequency: { count: option.count, unit: option.unit } }
    const v: RuleVersion = { version: 0, createdAt: '', ...version }
    const out: { order: number; contents: string; price: string; frequency: string; note?: string }[] = []
    let note: string | undefined
    for (let n = 1; n <= orders; n++) {
      const sek = parseFloat(discountedPrice(state.unitPrice, state.discountPct)) * state.qty
      out.push({ order: n, contents: contentsOf(state.productId, state.variantId, state.qty), price: formatMoney(parseDecimal(sek.toFixed(2), BASE_CURRENCY)!), frequency: frequencyLabel(state.frequency), note })
      note = undefined
      if (v.endAfterOrders && n >= v.endAfterOrders) continue
      for (const step of stepsAfter(v, n)) {
        const before = state
        state = applyActions(state, step.actions)
        note = step.actions.map((a) => actionText(a, before)).join(', ')
      }
      for (const step of stepsAfter(v, n)) {
        for (const a of step.actions) if (a.kind === 'add_one_time' && a.onOrder > n) note = `${note ? `${note}. ` : ''}Order ${a.onOrder} gets ${a.qty} × ${productTitle(a.productId, a.variantId)}`
      }
    }
    return out
  }

  /** Price of one renewal (after the matching rule's first step) in a currency, before shipping. */
  function renewalMoneyFor(productId: number, variantId: number | undefined, planId: string, discountPct: number, qty: number, currency: string): { money: Money; items: number } {
    const plan = plans.planById(planId)
    const option = plan?.options.find((o) => o.isDefault) ?? plan?.options[0]
    const start: LineState = { productId, variantId, qty, unitPrice: unitPriceOf(productId, variantId), discountPct, frequency: option ? { count: option.count, unit: option.unit } : { count: 1, unit: 'month' } }
    const rule = matchRule(productId, variantId, planId)
    const after = rule ? stepsAfter(latestVersion(rule), 1).reduce((st, step) => applyActions(st, step.actions), start) : start
    const sek = parseFloat(discountedPrice(after.unitPrice, after.discountPct)) * after.qty
    return { money: parseDecimal(fromBase(sek, currency), currency) ?? money(0, currency), items: after.qty }
  }

  /** A cart subscription record for a plan on a variant, in the shopper's currency (cart drawer switch). */
  function subscriptionLineFor(productId: number, variantId: number | undefined, plan: SellingPlan, currency: string): SubscriptionLineData {
    const option = plan.options.find((o) => o.isDefault) ?? plan.options[0]!
    const base = unitPriceOf(productId, variantId)
    const unit = fromBase(base, currency)
    const qty = plan.quantity ?? 1
    const override = plans.priceOverrideFor(productId, plan.id, variantId)
    const delivery = override ? fromBase(override, currency) : qty > 1 ? (parseFloat(discountedPrice(unit, option.discountPct)) * qty).toFixed(2) : undefined
    return plans.lineData(plan, option, unit, {
      baseUnitPrice: base,
      ...(delivery ? { deliveryPrice: delivery } : {}),
      firstBox: firstBoxFor(productId, variantId, plan),
      renewsAs: renewsAsForChoice(productId, variantId, plan),
    })
  }

  // ── Events and alerts ──

  function emit(kind: OpsEventKind, title: string, s?: ShopperSubscription, extra: Partial<OpsEvent> = {}): void {
    events.value.unshift({ id: uid('ev'), at: nowIso(), kind, title, subscriptionId: s?.id, customer: s?.customerName, ...extra })
    if (events.value.length > 400) events.value.length = 400
  }

  function alert(s: ShopperSubscription, text: string): void {
    if (alerts.value.some((a) => !a.resolved && a.subscriptionId === s.id && a.text === text)) return
    alerts.value.unshift({ id: uid('alert'), at: nowIso(), subscriptionId: s.id, text, resolved: false })
  }

  // ── Sign-up: attach the rule ──

  function attachRule(s: ShopperSubscription): void {
    if (s.ruleId) return
    const rule = matchRule(s.productId, s.variantId, s.planId)
    if (!rule) return
    s.ruleId = rule.id
    s.ruleVersion = latestVersion(rule).version
    s.ruleStepsDone = 0
    s.ruleOrderApplied = 0
    plans.log(s, 'Renewal rule attached', `${rule.name} (v${s.ruleVersion})`, 'system')
  }

  plans.registerHooks({
    created: (s) => {
      attachRule(s)
      emit('charged', `First order: ${s.firstBox ?? contentsOf(s.productId, s.variantId, s.qty)}`, s, { detail: `${s.planLabel}, ${s.currency ?? BASE_CURRENCY}`, orderNumber: undefined })
      emit('email', 'Welcome email sent (Maropost Marketing)', s, { detail: renewsAsFor(s) })
    },
    skipped: (s) => {
      emit('skipped', 'Order skipped', s, {
        detail: ruleSettings.value.skipDoesNotAdvance ? 'The rule step did not advance' : 'The skip counted as an order for the rule step',
      })
      emit('email', 'Order skipped email sent (Maropost Marketing)', s)
    },
    cardUpdated: (s) => {
      emit('merchant_change', 'Shopper updated the card', s, { detail: s.paymentMethod })
      s.status = 'active'
      s.nextChargeOutcome = 'success'
      // Retry straight away with the new card.
      processCharge(s.id, { advanceClock: false, reason: 'Retry after card update' })
    },
  })

  // ── The renewal engine ──

  function newOrderNumber(): string {
    nextOrderSeq.value += 1
    return `#${nextOrderSeq.value}`
  }

  function setNextDate(s: ShopperSubscription, chargedOn: string): void {
    if (s.followingOrderDate) {
      s.nextOrderDate = s.followingOrderDate
      s.followingOrderDate = undefined
    } else {
      s.nextOrderDate = addInterval(chargedOn, s.frequency)
    }
  }

  /** Moves the simulated clock forward to a date (never back). */
  function advanceTo(date: string): void {
    const d = daysUntil(date)
    if (d > 0) clockOffsetDays.value += d
  }

  function advanceDays(n: number): void {
    if (n <= 0) return
    clockOffsetDays.value += n
    emit('clock', `Time moved ${n} days ahead`, undefined, { detail: `Today is now ${formatDate(today())}` })
    checkMinimums()
  }

  function checkMinimums(): void {
    for (const s of plans.subscriptions) {
      if (s.status === 'cancelled' || !s.minimumMonths || s.minimumReachedAt) continue
      if (addInterval(s.createdAt.slice(0, 10), { count: s.minimumMonths, unit: 'month' }) <= today()) {
        s.minimumReachedAt = nowIso()
        plans.log(s, 'Minimum commitment reached', `${s.minimumMonths} months`, 'system')
        emit('minimum_reached', 'Minimum commitment reached', s, { detail: `${s.minimumMonths} months: the shopper can now cancel` })
      }
    }
  }

  /** Earliest date the shopper may cancel, when a minimum applies and isn't met. */
  function cancelBlockedUntil(s: ShopperSubscription): string | null {
    if (!s.minimumMonths || s.minimumReachedAt) return null
    const until = addInterval(s.createdAt.slice(0, 10), { count: s.minimumMonths, unit: 'month' })
    return until > today() ? until : null
  }

  /** The date the next attempt runs: a retry date while recovering. */
  function nextAttemptDate(s: ShopperSubscription): string {
    return s.recovery?.state === 'retrying' && s.recovery.nextRetryDate ? s.recovery.nextRetryDate : s.nextOrderDate
  }

  /**
   * Processes the next charge for one subscription: moves the clock to its date,
   * charges (or fails, per the simulation outcome), creates the renewal order and
   * runs the renewal rule. Returns a one-line result.
   */
  function processCharge(id: string, opts: { advanceClock?: boolean; reason?: string } = {}): string {
    const s = plans.subscriptionById(id)
    if (!s) return 'Not found'
    if (s.status === 'cancelled') return `${s.customerName}: cancelled, nothing to charge`
    const date = nextAttemptDate(s)
    if (opts.advanceClock !== false && date) advanceTo(date)
    const chargedOn = today()
    checkMinimums()

    if (s.status === 'paused') {
      s.pausedDeliveriesLeft = Math.max(0, s.pausedDeliveriesLeft - 1)
      setNextDate(s, chargedOn)
      if (!s.pausedDeliveriesLeft) s.status = 'active'
      plans.log(s, 'Delivery skipped (paused)', s.status === 'active' ? `Resumes ${formatDate(s.nextOrderDate)}` : undefined, 'system')
      emit('paused_skip', 'Paused: no charge', s, { detail: ruleSettings.value.skipDoesNotAdvance ? 'Rule step not advanced' : undefined })
      return `${s.customerName}: paused, delivery skipped`
    }

    if (s.blockedReason || !variantExists(s.productId, s.variantId)) {
      s.blockedReason = s.blockedReason ?? 'Variant removed'
      plans.log(s, 'Renewal blocked', `${s.blockedReason}: ${productTitle(s.productId)} ${s.variantTitle ?? ''}`.trim(), 'system')
      emit('blocked', `Charge blocked: ${s.blockedReason}`, s, { detail: `${s.variantTitle ?? 'Variant'} is no longer in the catalogue. Merchant alerted.` })
      alert(s, `Renewal blocked for ${s.customerName}: ${s.blockedReason.toLowerCase()} (${s.variantTitle ?? 'variant'}).`)
      return `${s.customerName}: blocked (${s.blockedReason})`
    }

    const outcome = s.nextChargeOutcome ?? 'success'
    const cur = s.currency ?? BASE_CURRENCY
    if (outcome === 'hard_decline') {
      s.status = 'payment_issue'
      s.recovery = { state: 'hard_decline', attempts: (s.recovery?.attempts ?? 0) + 1, declineReason: 'Do not honour (hard decline)', notifiedAt: nowIso() }
      plans.log(s, 'Payment failed: hard decline', 'No automatic retry. The shopper must update the card.', 'system')
      emit('hard_decline', 'Hard decline: no retry', s, { detail: 'Card can’t be charged again. Hard decline email sent.' })
      emit('email', 'Hard decline email sent (Maropost Marketing)', s, { detail: 'Card update link to the portal' })
      return `${s.customerName}: hard decline`
    }
    if (outcome === 'soft_decline') {
      const attempts = (s.recovery?.state === 'retrying' ? s.recovery.attempts : 0) + 1
      const schedule = recovery.value.retryDays
      if (attempts > schedule.length) {
        s.recovery = { ...s.recovery!, state: 'exhausted', attempts, nextRetryDate: undefined }
        const action = recovery.value.afterFinal
        if (action === 'cancel') {
          plans.cancel(s.id, 'Payment failed after all retries', null, 'merchant')
        } else if (action === 'pause') {
          s.status = 'paused'
          s.pausedDeliveriesLeft = 1
          setNextDate(s, chargedOn)
        }
        plans.log(s, 'Retries used up', `After ${schedule.length} retries: ${action}`, 'system')
        emit('retries_exhausted', 'Retries used up', s, { detail: `Subscription ${action === 'keep' ? 'kept on payment issue' : action === 'pause' ? 'paused' : 'cancelled'}` })
        return `${s.customerName}: retries used up`
      }
      const retryIn = schedule[attempts - 1]!
      const retryDate = addInterval(chargedOn, { count: 1, unit: 'week' }, 0)
      const d = new Date(`${retryDate}T00:00:00`)
      d.setDate(d.getDate() + retryIn)
      const nextRetry = toIsoDate(d)
      s.status = 'payment_issue'
      s.recovery = { state: 'retrying', attempts, nextRetryDate: nextRetry, declineReason: 'Insufficient funds (soft decline)', notifiedAt: nowIso() }
      plans.log(s, 'Payment failed', `Attempt ${attempts}. Retrying ${formatDate(nextRetry)}`, 'system')
      emit('payment_failed', `Payment failed (attempt ${attempts})`, s, { detail: `Soft decline. Retry on ${formatDate(nextRetry)} (day +${retryIn}).` })
      if (recovery.value.notifyEachFailure || attempts === 1) emit('email', 'Payment failed email sent (Maropost Marketing)', s, { detail: 'With a card update link to the portal' })
      return `${s.customerName}: payment failed, retry ${formatDate(nextRetry)}`
    }

    // ── Success ──
    const wasRecovering = s.status === 'payment_issue' || s.recovery?.state === 'retrying' || s.recovery?.state === 'hard_decline'
    if (wasRecovering) {
      s.recovery = { ...(s.recovery ?? { attempts: 0 }), state: 'recovered', recoveredAt: nowIso(), nextRetryDate: undefined }
      s.status = 'active'
      emit('payment_recovered', 'Payment recovered', s, { detail: opts.reason ?? `After ${s.recovery.attempts} failed attempt(s)` })
    }
    const sequence = s.deliveriesCompleted + 1
    const orderNumber = newOrderNumber()
    applyPendingRuleSteps(s, sequence, orderNumber)
    const projected = project(s, 1)[0]
    const goods = projected?.goods ?? deliveryMoney(s)
    const ship = projected?.shipping ?? money(0, cur)
    const unitPaid = (goods.amount / 10 ** 2 / Math.max(1, s.qty)).toFixed(2)
    const record: RenewalOrderRecord = {
      id: 900000 + nextOrderSeq.value, orderNumber, date: chargedOn,
      customer: { name: s.customerName, email: s.customerEmail },
      lines: [{ product: productTitle(s.productId, s.variantId), sku: `${s.productId}-${s.variantId ?? 0}`, qty: s.qty, price: unitPaid, subscriptionId: s.id, sequence }],
      shipping: (ship.amount / 100).toFixed(2), total: ((goods.amount + ship.amount) / 100).toFixed(2), currency: cur, paymentMethod: s.paymentMethod,
    }
    for (const a of projected?.addOns ?? []) {
      record.lines.push({ product: a, sku: 'ADDON', qty: 1, price: '0.00', subscriptionId: s.id, sequence })
    }
    renewalOrders.value.unshift(record)
    rebuildOrder(record)
    s.deliveriesCompleted = sequence
    if (s.saveOffer && s.saveOffer.ordersLeft > 0) s.saveOffer.ordersLeft -= 1
    plans.log(s, 'Renewal charged', `Order ${orderNumber}: ${projected?.contents ?? ''} · ${formatMoney(money(goods.amount + ship.amount, cur))} (incl. ${formatMoney(ship)} shipping)`, 'system')
    emit('charged', `Renewal charged: ${projected?.contents ?? ''}`, s, {
      orderNumber, detail: `${formatMoney(money(goods.amount + ship.amount, cur))} in ${cur}, incl. ${formatMoney(ship)} shipping (${shippingLabel(s.country)})`,
    })

    setNextDate(s, chargedOn)
    checkMinimums()
    return `${s.customerName}: charged ${orderNumber}`
  }

  /**
   * Runs the rule steps due after the orders charged so far (a step "after
   * order N" changes order N+1). Called just before a renewal is charged, so the
   * renewal ships the new contents.
   */
  function applyPendingRuleSteps(s: ShopperSubscription, sequence: number, orderNumber: string): void {
    const rule = ruleRunsOn(s)
    if (!rule) return
    const version = versionOf(rule, s.ruleVersion)
    const through = ruleOrderCount(s)
    for (let n = (s.ruleOrderApplied ?? 0) + 1; n <= through; n++) {
      if (version.endAfterOrders && n > version.endAfterOrders) break
      for (const step of stepsAfter(version, n)) {
        const before = stateOf(s)
        const after = applyActions(before, step.actions)
        const fromTitle = productTitle(before.productId, before.variantId)
        const toTitle = productTitle(after.productId, after.variantId)
        s.productId = after.productId
        s.variantId = after.variantId
        s.productName = commerce.products.find((p) => p.id === after.productId)?.name ?? s.productName
        s.variantTitle = after.variantId !== undefined ? commerce.products.find((p) => p.id === after.productId)?.detail?.variantsList.find((v) => v.id === after.variantId)?.title : undefined
        s.qty = after.qty
        s.unitPrice = after.unitPrice
        s.discountPct = after.discountPct
        s.frequency = after.frequency
        for (const a of step.actions) {
          if (a.kind === 'add_one_time') {
            s.oneTimeAddOns = [...(s.oneTimeAddOns ?? []), { onOrder: a.onOrder, title: productTitle(a.productId, a.variantId), qty: a.qty, price: unitPriceOf(a.productId, a.variantId) }]
          }
          if (a.kind === 'unpack') unpackKit(s, a.into.slice(1))
        }
        s.ruleStepsDone = (s.ruleStepsDone ?? 0) + 1
        rule.lastRunAt = nowIso()
        const what = step.actions.map((a) => actionText(a, before)).join(', ')
        plans.log(s, 'Renewal rule applied', `${rule.name} v${version.version}: ${what}. Applies to order ${sequence}`, 'system')
        emit('rule_applied', `Rule applied: ${fromTitle} → ${toTitle}`, s, {
          ruleId: rule.id, orderNumber,
          detail: `${s.planLabel} · step “after order ${n}” · ${what} · ships on order ${sequence} (${orderNumber}) · ${rule.name} v${version.version}`,
        })
      }
      s.ruleOrderApplied = n
    }
    const applied = s.ruleOrderApplied ?? 0
    const ended = (!version.loop && applied >= lastStepOrder(version)) || (!!version.endAfterOrders && applied >= version.endAfterOrders)
    if (ended && !s.ruleEnded) {
      s.ruleEnded = version.endAfterOrders && applied >= version.endAfterOrders ? 'End condition reached' : 'Sequence complete'
      emit('rule_ended', `Rule finished: ${s.ruleEnded}`, s, { ruleId: rule.id })
    }
  }

  /** Kit unpacking: the other items become their own subscriptions. */
  function unpackKit(parent: ShopperSubscription, items: { productId: number; variantId?: number; qty: number }[]): void {
    for (const item of items) {
      const child: ShopperSubscription = plain({
        ...parent, id: `${parent.id}-u${item.productId}${item.variantId ?? ''}`,
        productId: item.productId, variantId: item.variantId, qty: item.qty,
        productName: commerce.products.find((p) => p.id === item.productId)?.name ?? 'Item',
        unitPrice: unitPriceOf(item.productId, item.variantId), ruleEnded: 'Unpacked from a kit', activity: [],
      })
      plans.subscriptions.unshift(child)
      plans.log(child, 'Created from kit unpacking', `From ${parent.id}`, 'system')
      emit('rule_applied', `Kit unpacked: new subscription for ${productTitle(item.productId, item.variantId)}`, child)
    }
  }

  /** Runs every subscription due on or before the given date (default today). */
  function runDue(until = today()): string[] {
    const due = plans.subscriptions.filter((s) => s.status !== 'cancelled' && nextAttemptDate(s) && nextAttemptDate(s) <= until)
    return due.map((s) => processCharge(s.id, { advanceClock: false }))
  }

  // ── Merchant actions (subscriber detail) ──

  function merchantLog(s: ShopperSubscription, action: string, detail?: string): void {
    plans.log(s, action, detail, 'merchant')
    emit('merchant_change', action, s, { detail })
  }

  function moveDate(id: string, date: string): void {
    const s = plans.subscriptionById(id)
    if (!s || !date || s.status === 'cancelled') return
    const from = s.nextOrderDate
    s.nextOrderDate = date
    s.followingOrderDate = undefined
    merchantLog(s, 'Changed next order date', `${formatDate(from)} → ${formatDate(date)}`)
  }

  /** One click: the next order moves a month later (the pilot merchant does this by hand in Recharge today). */
  function moveMonthAhead(id: string): void {
    const s = plans.subscriptionById(id)
    if (!s?.nextOrderDate) return
    moveDate(id, addInterval(s.nextOrderDate, { count: 1, unit: 'month' }))
  }

  /** Product or variant change. Ends the renewal rule for this subscription (setting). */
  function changeProduct(id: string, productId: number, variantId: number | undefined, actor: 'merchant' | 'shopper' = 'merchant'): void {
    const s = plans.subscriptionById(id)
    if (!s) return
    const from = productTitle(s.productId, s.variantId)
    s.productId = productId
    s.variantId = variantId
    s.productName = commerce.products.find((p) => p.id === productId)?.name ?? s.productName
    s.variantTitle = variantId !== undefined ? commerce.products.find((p) => p.id === productId)?.detail?.variantsList.find((v) => v.id === variantId)?.title : undefined
    s.unitPrice = unitPriceOf(productId, variantId)
    s.blockedReason = undefined
    alerts.value.filter((a) => a.subscriptionId === id).forEach((a) => { a.resolved = true })
    const to = productTitle(productId, variantId)
    if (actor === 'merchant') merchantLog(s, 'Changed product', `${from} → ${to}`)
    else plans.log(s, 'Changed product', `${from} → ${to}`)
    if (s.ruleId && !s.ruleEnded && (actor === 'merchant' || ruleSettings.value.productChangeEndsRule)) {
      s.ruleEnded = actor === 'merchant' ? 'Merchant changed product' : 'Shopper changed product'
      plans.log(s, 'Renewal rule ended', s.ruleEnded, 'system')
      emit('rule_ended', `Rule ended: ${s.ruleEnded}`, s, { ruleId: s.ruleId, detail: `${from} → ${to}. Later orders keep ${to}.` })
    }
  }

  function merchantQuantity(id: string, qty: number): void {
    const s = plans.subscriptionById(id)
    if (!s || qty < 1 || qty === s.qty) return
    const from = s.qty
    s.qty = qty
    merchantLog(s, 'Changed quantity', `${from} → ${qty}`)
  }

  function merchantFrequency(id: string, f: Frequency): void {
    const s = plans.subscriptionById(id)
    if (!s) return
    const from = frequencyLabel(s.frequency)
    s.frequency = { ...f }
    merchantLog(s, 'Changed frequency', `${from} → ${frequencyLabel(f)}`)
  }

  function merchantPause(id: string, deliveries: number): void {
    const s = plans.subscriptionById(id)
    if (!s || s.status === 'cancelled') return
    s.status = 'paused'
    s.pausedDeliveriesLeft = deliveries
    merchantLog(s, 'Paused', `For ${deliveries} ${deliveries === 1 ? 'delivery' : 'deliveries'}`)
  }

  function merchantResume(id: string): void {
    const s = plans.subscriptionById(id)
    if (!s || s.status !== 'paused') return
    s.status = 'active'
    s.pausedDeliveriesLeft = 0
    merchantLog(s, 'Resumed')
  }

  function merchantCancel(id: string, reason: string): void {
    const s = plans.subscriptionById(id)
    if (!s) return
    plans.cancel(id, reason, null, 'merchant')
    emit('cancelled', 'Cancelled by merchant', s, { detail: reason })
  }

  /** Reactivation (merchant, or the shopper's win-back page). An offer adds % off the next orders. */
  function reactivate(id: string, actor: 'merchant' | 'shopper', offer?: { pct: number; orders: number }): void {
    const s = plans.subscriptionById(id)
    if (!s || s.status !== 'cancelled') return
    s.status = 'active'
    s.cancelledAt = undefined
    s.cancelReason = undefined
    s.reactivatedAt = nowIso()
    s.nextOrderDate = addInterval(today(), { count: 1, unit: 'week' }, 0)
    const d = new Date(`${s.nextOrderDate}T00:00:00`)
    d.setDate(d.getDate() + 3)
    s.nextOrderDate = toIsoDate(d)
    if (offer) {
      s.saveOffer = { pct: offer.pct, ordersLeft: offer.orders }
      s.segment = 'Win-back'
    }
    plans.log(s, 'Reactivated', offer ? `Win-back offer: ${offer.pct}% off the next ${offer.orders} order(s)` : undefined, actor)
    emit('reactivated', actor === 'shopper' ? 'Reactivated through win-back' : 'Reactivated by merchant', s, { detail: `Next order ${formatDate(s.nextOrderDate)}` })
  }

  /** Cancel-flow save offer: extra % off the next N orders. */
  function acceptSaveOffer(id: string, pct: number, orders: number): void {
    const s = plans.subscriptionById(id)
    if (!s) return
    s.saveOffer = { pct, ordersLeft: orders }
    plans.log(s, 'Accepted a save offer', `${pct}% off the next ${orders} order(s)`)
    emit('merchant_change', 'Cancellation saved: discount offer', s, { detail: `${pct}% off the next ${orders} order(s)` })
  }

  function recordSaved(s: ShopperSubscription, how: string): void {
    emit('merchant_change', `Cancellation saved: ${how}`, s)
  }

  function recordShopperCancel(s: ShopperSubscription): void {
    emit('cancelled', 'Cancelled by shopper', s, { detail: s.cancelReason })
    emit('email', 'Cancellation email sent (Maropost Marketing)', s)
  }

  // ── Rules: create, edit (versioned), order ──

  type RuleInput = Pick<RenewalRule, 'name' | 'template' | 'status' | 'trigger'> & Pick<RuleVersion, 'steps' | 'loop' | 'endAfterOrders'>

  function createRule(input: RuleInput): RenewalRule {
    const rule: RenewalRule = {
      id: uid('rule'), name: input.name, template: input.template, status: input.status, trigger: plain(input.trigger),
      priority: Math.max(0, ...rules.value.map((r) => r.priority)) + 1,
      versions: [{ version: 1, createdAt: nowIso(), steps: plain(input.steps), loop: input.loop, endAfterOrders: input.endAfterOrders }],
    }
    rules.value.push(rule)
    return rule
  }

  /**
   * Editing an active rule creates a new version: new subscribers get it,
   * existing subscribers keep theirs. A draft is edited in place.
   */
  function updateRule(id: string, input: RuleInput, changeNote?: string): { newVersion: boolean } {
    const rule = ruleById(id)
    if (!rule) return { newVersion: false }
    rule.name = input.name
    rule.template = input.template
    rule.trigger = plain(input.trigger)
    const content = { steps: plain(input.steps), loop: input.loop, endAfterOrders: input.endAfterOrders }
    const latest = latestVersion(rule)
    const changed = JSON.stringify({ steps: latest.steps, loop: latest.loop, endAfterOrders: latest.endAfterOrders }) !== JSON.stringify(content)
    const wasActive = rule.status === 'active'
    rule.status = input.status
    if (!changed) return { newVersion: false }
    if (wasActive) {
      const version = latest.version + 1
      rule.versions.push({ version, createdAt: nowIso(), ...content, changeNote })
      emit('rule_version', `${rule.name}: version ${version} created`, undefined, {
        ruleId: rule.id, detail: `${subscribersOn(rule.id).length} existing subscriber(s) stay on their version. New subscribers get v${version}.`,
      })
      return { newVersion: true }
    }
    Object.assign(latest, content)
    return { newVersion: false }
  }

  function setRuleStatus(id: string, status: RuleStatus): void {
    const rule = ruleById(id)
    if (rule) rule.status = status
  }

  function moveRule(id: string, dir: -1 | 1): void {
    const list = sortedRules.value
    const i = list.findIndex((r) => r.id === id)
    const j = i + dir
    if (i < 0 || j < 0 || j >= list.length) return
    const a = list[i]!
    const b = list[j]!
    ;[a.priority, b.priority] = [b.priority, a.priority]
  }

  function deleteRule(id: string): boolean {
    if (subscribersOn(id).length) return false
    rules.value = rules.value.filter((r) => r.id !== id)
    return true
  }

  // ── Currency (storefront) ──

  function setShopperCurrency(code: string, carts?: Record<string, { price: string; subscription?: { unitPriceBefore: string; unitPriceAfter: string; deliveryPrice?: string } }[]>): void {
    const from = shopperCurrency.value
    if (from === code) return
    // Reprice cart lines so the cart reads in the new currency.
    for (const lines of Object.values(carts ?? {})) {
      for (const l of lines) {
        l.price = convert(l.price, from, code)
        if (l.subscription) {
          l.subscription.unitPriceBefore = convert(l.subscription.unitPriceBefore, from, code)
          l.subscription.unitPriceAfter = convert(l.subscription.unitPriceAfter, from, code)
          if (l.subscription.deliveryPrice) l.subscription.deliveryPrice = convert(l.subscription.deliveryPrice, from, code)
        }
      }
    }
    shopperCurrency.value = code
  }

  /** A SEK catalogue price in the shopper's currency (decimal string). */
  function localPrice(sek: string): string {
    return fromBase(sek, shopperCurrency.value)
  }

  // ── Widgets ──

  function widgetFor(productId: number): WidgetConfig | undefined {
    const id = widgetAssignments.value[String(productId)]
    return widgets.value.find((w) => w.id === id)
  }

  // ── Migration ──

  function importSubscription(s: ShopperSubscription): void {
    plans.subscriptions.unshift(s)
    emit('imported', 'Imported from Recharge', s, { detail: `${s.planLabel} · ${contentsOf(s.productId, s.variantId, s.qty)} · rule step ${s.ruleStepsDone ?? 0}` })
  }

  function goLive(): void {
    rechargeChargingDisabledAt.value = nowIso()
    emit('imported', 'Go live: Recharge charging disabled', undefined, { detail: 'Maropost now charges imported subscribers on their next charge dates' })
  }

  // ── Reporting ──

  const report = computed(() => {
    const subs = plans.subscriptions
    const live = subs.filter((s) => s.status !== 'cancelled')
    const active = subs.filter((s) => s.status === 'active')
    const cancelled = subs.filter((s) => s.status === 'cancelled')
    const failed = events.value.filter((e) => e.kind === 'payment_failed' || e.kind === 'hard_decline')
    const recovered = events.value.filter((e) => e.kind === 'payment_recovered')
    const saved = events.value.filter((e) => e.kind === 'merchant_change' && e.title.startsWith('Cancellation saved'))
    const cancels = events.value.filter((e) => e.kind === 'cancelled')
    const mrrSek = live.reduce((n, s) => n + parseFloat(discountedPrice(s.unitPrice, s.discountPct)) * s.qty / (s.frequency.unit === 'month' ? s.frequency.count : s.frequency.count / 4.33), 0)
    const byStep = rules.value.map((r) => {
      const on = subs.filter((s) => s.ruleId === r.id && s.status !== 'cancelled')
      return { rule: r, starter: on.filter((s) => !s.ruleStepsDone).length, done: on.filter((s) => (s.ruleStepsDone ?? 0) > 0).length }
    })
    return {
      active: active.length, live: live.length, cancelled: cancelled.length,
      // Mock baseline: the pilot merchant's share of revenue from subscriptions (not known). Shown as a placeholder trend.
      revenueShare: 0.62,
      churn: subs.length ? cancelled.length / subs.length : 0,
      mrrSek,
      recoveryRate: failed.length ? recovered.length / failed.length : 0.71,
      recoverySample: failed.length,
      savedCount: saved.length,
      saveRate: saved.length + cancels.length ? saved.length / (saved.length + cancels.length) : 0.24,
      byStep,
    }
  })

  // ── Reset ──

  function resetAll(): void {
    plans.reset()
    rules.value = seedRules()
    events.value = []
    ruleSettings.value = seedRuleSettings()
    recovery.value = seedRecovery()
    shipping.value = seedShipping()
    widgets.value = seedWidgets()
    widgetAssignments.value = { [CALM_ID]: 'w-calm-blend', [STARTER_KIT_ID]: 'w-kit' }
    segments.value = seedSegments()
    bundlesEnabled.value = false
    alerts.value = []
    renewalOrders.value = []
    nextOrderSeq.value = 10100
    shopperCurrency.value = BASE_CURRENCY
    rechargeChargingDisabledAt.value = null
    clockOffsetDays.value = 0
  }

  /** Subscriptions the automation could not renew as planned, newest first. */
  const automationErrors = computed<AutomationError[]>(() => {
    const out: AutomationError[] = []
    for (const s of plans.subscriptions) {
      if (s.status === 'cancelled') continue
      if (s.blockedReason) {
        out.push({ subscriptionId: s.id, customer: s.customerName, kind: 'blocked', label: 'Charge blocked', detail: s.blockedReason, nextStep: 'Change the product or variant, then retry.' })
      }
      const r = s.recovery
      if (r && r.state !== 'recovered') {
        const label = r.state === 'hard_decline' ? 'Hard decline' : r.state === 'exhausted' ? 'Retries used up' : 'Payment retrying'
        const nextStep = r.state === 'retrying'
          ? 'Retrying on the recovery schedule. The customer has the card update email.'
          : 'Waiting for the customer to add a new card.'
        out.push({ subscriptionId: s.id, customer: s.customerName, kind: r.state === 'retrying' ? 'payment_failed' : r.state === 'hard_decline' ? 'hard_decline' : 'retries_exhausted', label, detail: r.declineReason ?? '', nextStep, retryDate: r.state === 'retrying' ? r.nextRetryDate : undefined })
      }
    }
    return out
  })

  return {
    automationErrors,
    rules, sortedRules, events, ruleSettings, recovery, shipping, widgets, widgetAssignments, segments, bundlesEnabled,
    alerts, renewalOrders, shopperCurrency, rechargeChargingDisabledAt, report,
    ruleById, versionOf, matchRule, subscribersOn, productTitle, variantExists, unitPriceOf, contentsOf, actionText,
    ruleOrderCount, previewVersion, subscriptionLineFor, renewalMoneyFor, shippingSek, shippingLabel, segmentPct, project, renewsAsFor, renewsAsForChoice, firstBoxFor,
    emit, attachRule, processCharge, runDue, advanceDays, advanceTo, cancelBlockedUntil, nextAttemptDate, checkMinimums,
    moveDate, moveMonthAhead, changeProduct, merchantQuantity, merchantFrequency, merchantPause, merchantResume, merchantCancel,
    reactivate, acceptSaveOffer, recordSaved, recordShopperCancel,
    createRule, updateRule, setRuleStatus, moveRule, deleteRule,
    setShopperCurrency, localPrice, widgetFor, importSubscription, goLive, resetAll,
  }
})
