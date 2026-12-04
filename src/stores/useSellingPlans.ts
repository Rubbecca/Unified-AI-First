import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { formatMoney, money, parseDecimal } from '@/maropay/money'
import type { Money } from '@/maropay/money'
import type { CheckoutLineSubscription } from '@/maropay/model'
import { clockOffsetDays, nowDate, nowIso } from './subscriptions/clock'
import { BASE_CURRENCY, fromBase } from './subscriptions/currency'

// Subscribe and save ("selling plans"). PRD: Recurring product purchase -
// subscription management (Confluence, MUPRM-578).
//
// Named "selling plans", not "subscriptions", on purpose: MCC already uses
// "product subscriptions" for merchants buying Maropost products (PLG). This
// module is shoppers buying a merchant's product on a repeating schedule.
//
// Scope in this prototype: the MVP (plans, product assignment, the PDP block,
// the cart line) plus the shopper's My subscriptions page. Recurring billing,
// retries and emails belong to Checkout and Billing; here they are simulated.
//
// Persists to localStorage so a demo survives reloads. `reset()` restores the seed.

// ── Types ─────────────────────────────────────────────────────────────────────

export type FrequencyUnit = 'week' | 'month'

export interface Frequency {
  count: number
  unit: FrequencyUnit
}

/**
 * A plan option: a delivery interval with its own discount ("every 1 month,
 * 20% off"; "every 3 months, 30% off"). Merchants call these plan options.
 */
export interface PlanOption extends Frequency {
  /** Percentage off the selling price, 0–90. */
  discountPct: number
  isDefault: boolean
}

export type PlanStatus = 'active' | 'inactive'

export interface SellingPlan {
  id: string
  /** Internal, unique per store. */
  name: string
  /** Shown on the PDP and in the cart, e.g. "Subscribe and save". */
  shopperLabel: string
  /** Plan options, each with its own discount. One is the default. */
  options: PlanOption[]
  status: PlanStatus
  /** Fixed quantity per delivery (the pilot merchant: 1 on Monthly, 3 on the 3-month supply). Undefined = shopper picks. */
  quantity?: number
  /** Minimum commitment in months before the shopper can cancel. Undefined = none. */
  minimumMonths?: number
  createdAt: string
  updatedAt: string
}

/** One-time and subscription (default), or subscription only. */
export type PurchaseOption = 'both' | 'subscription_only'

export interface ProductPlanAssignment {
  productId: number
  planIds: string[]
  purchaseOption: PurchaseOption
  /** Variant ids (ProductVariant.id) the plans do not apply to. */
  excludedVariantIds: number[]
  /**
   * Variant-level plans: variant id → plan ids. When set for a variant, it
   * replaces planIds for that variant (the pilot merchant: the 3-month supply is on the Can only).
   */
  variantPlanIds?: Record<string, string[]>
  /**
   * A delivery price that overrides the discount maths, keyed `planId:variantId`
   * (SEK, tax included). The pilot merchant's live PDP shows 880 kr for the 3-month supply.
   */
  priceOverrides?: Record<string, string>
}

/** Settings on the PDP "Purchase options" theme block (store builder). */
export type PurchaseWidgetStyle = 'cards' | 'radio' | 'dropdown'

export interface PurchaseBlockSettings {
  /** How the options are drawn: bordered cards, a plain radio list, or one dropdown. */
  widgetStyle: PurchaseWidgetStyle
  defaultSelection: 'one_time' | 'subscription'
  /** With a subscription default: the interval to pre-select ("3-month"); '' = the plan's default option. */
  defaultInterval: string
  policyText: string
  termsUrl: string
  /** "Subscribe available" badge on product cards. Off by default. */
  showCardBadge: boolean
}

/** Merchant controls for shopper self-service (later phase in the PRD; modelled now). */
export interface SelfServiceSettings {
  allowSkip: boolean
  allowPause: boolean
  allowFrequencyChange: boolean
  allowQuantityChange: boolean
  /** Cancel is always on (EU: as easy to cancel as to sign up). Not a setting. */
  cutoffDays: number
  maxPauseDeliveries: number
  cancelReasons: string[]
}

export type SubscriptionStatus = 'active' | 'paused' | 'cancelled' | 'payment_issue'

/** Failed payment recovery on a subscription (dunning). */
export interface RecoveryState {
  state: 'retrying' | 'hard_decline' | 'recovered' | 'exhausted'
  /** Failed attempts so far on this charge. */
  attempts: number
  nextRetryDate?: string
  declineReason?: string
  /** When the "update your card" email went out. */
  notifiedAt?: string
  recoveredAt?: string
}

export interface SubscriptionActivity {
  at: string
  actor: 'shopper' | 'merchant' | 'system'
  action: string
  detail?: string
}

export interface ShopperSubscription {
  id: string
  customerName: string
  customerEmail: string
  productId: number
  productName: string
  /** ProductVariant.id, when the product has variants. */
  variantId?: number
  variantTitle?: string
  qty: number
  planId: string
  /** Snapshots taken when the subscription was created; a later plan edit doesn't change them. */
  planLabel: string
  frequency: Frequency
  discountPct: number
  /** Unit price before discount, decimal string. */
  unitPrice: string
  status: SubscriptionStatus
  /** ISO date (yyyy-mm-dd) of the next order. Empty when cancelled. */
  nextOrderDate: string
  /** Deliveries still to skip while paused. */
  pausedDeliveriesLeft: number
  /**
   * Set when a skip or pause is made inside the cut-off: the next order is
   * already being prepared and still ships, and this is the order after it.
   */
  followingOrderDate?: string
  address: string
  paymentMethod: string
  deliveriesCompleted: number
  createdAt: string
  cancelledAt?: string
  cancelReason?: string
  activity: SubscriptionActivity[]
  // ── Added for the pilot merchant / Recharge parity build ──
  /** Shopper's currency: recurring orders charge in it. Prices are held in SEK. Default SEK. */
  currency?: string
  /** ISO country of the delivery address (shipping zone). Default SE. */
  country?: string
  /** Renewal rule attached at sign-up, and the version it runs. */
  ruleId?: string
  ruleVersion?: number
  /** Why the rule stopped for this subscription ("Shopper changed product", "Sequence complete"). */
  ruleEnded?: string
  /** Rule steps applied so far. */
  ruleStepsDone?: number
  /** Rule steps for orders up to this count have been applied (a step after order N changes order N+1). */
  ruleOrderApplied?: number
  /** Orders skipped since sign-up (a skip does not advance the rule step by default). */
  skippedOrders?: number
  minimumMonths?: number
  minimumReachedAt?: string
  recovery?: RecoveryState
  /** Simulation: what the next charge attempt will do. */
  nextChargeOutcome?: 'success' | 'soft_decline' | 'hard_decline'
  /** Set when a renewal can't be charged (e.g. "Variant removed"). */
  blockedReason?: string
  /** Mock customer segment for incentive discounts. */
  segment?: string
  /** What the first box held, when it differed from renewals ("1 can + 2 refills"). */
  firstBox?: string
  /** One-time products added to a chosen future order. */
  oneTimeAddOns?: { onOrder: number; title: string; qty: number; price: string }[]
  /** A save offer accepted in the cancel flow: extra % off for the next N orders. */
  saveOffer?: { pct: number; ordersLeft: number }
  source?: 'storefront' | 'recharge_import' | 'seed'
  reactivatedAt?: string
}

/** What the cart line carries to Checkout: the handoff contract in the PRD. */
export interface SubscriptionLineData {
  purchaseType: 'subscription'
  planId: string
  planLabel: string
  frequency: Frequency
  /** Discount % at add-to-cart: a price snapshot. */
  discountPct: number
  /** Unit price before and after discount, decimal strings. */
  unitPriceBefore: string
  unitPriceAfter: string
  /** Unit price in SEK, the store currency (unitPriceBefore is in the shopper's currency). */
  baseUnitPrice?: string
  /** Fixed quantity per delivery; the cart line is one delivery at deliveryPrice. */
  quantityPerDelivery?: number
  /** Price of one delivery in the shopper's currency, when the plan fixes the quantity. */
  deliveryPrice?: string
  /** First box contents when it differs from renewals ("1 can + 2 refills"). */
  firstBox?: string
  /** "First box: 1 can + 2 refills. Then every 3 months: 3 refills." */
  renewsAs?: string
}

// ── Pure helpers ──────────────────────────────────────────────────────────────

/** "every month", "every 2 months", "every week". */
export function frequencyLabel(f: Frequency): string {
  return f.count === 1 ? `every ${f.unit}` : `every ${f.count} ${f.unit}s`
}

/** "Delivered every 2 months" — the cart and order wording. */
export function deliveredLabel(f: Frequency): string {
  return `Delivered ${frequencyLabel(f)}`
}

export function sameFrequency(a: Frequency, b: Frequency): boolean {
  return a.count === b.count && a.unit === b.unit
}

export function defaultOption(plan: SellingPlan): PlanOption {
  return plan.options.find((x) => x.isDefault) ?? plan.options[0]!
}

/** The plan option matching an interval, if the plan offers it. */
export function optionFor(plan: SellingPlan, f: Frequency): PlanOption | undefined {
  return plan.options.find((o) => sameFrequency(o, f))
}

/** Highest discount across a plan's options ("Save up to 30%"). */
export function maxDiscount(plan: SellingPlan): number {
  return Math.max(0, ...plan.options.map((o) => o.discountPct))
}

/** Lowest discount across a plan's options. */
export function minDiscount(plan: SellingPlan): number {
  return plan.options.length ? Math.min(...plan.options.map((o) => o.discountPct)) : 0
}

/** Discounted unit price as a decimal string, rounded to the cent. */
export function discountedPrice(price: string, pct: number): string {
  const cents = Math.round(parseFloat(price || '0') * 100)
  return (Math.round(cents * (100 - pct) / 100) / 100).toFixed(2)
}

export function discountedMoney(price: string, pct: number, currency: string): Money {
  return parseDecimal(discountedPrice(price, pct), currency) ?? money(0, currency)
}

/**
 * Price per delivery (discounted unit × qty), formatted in the subscription's
 * own currency: unit prices are held in SEK and converted.
 */
export function pricePerDelivery(sub: Pick<ShopperSubscription, 'unitPrice' | 'discountPct' | 'qty'> & { currency?: string; saveOffer?: ShopperSubscription['saveOffer'] }, currency?: string): string {
  return formatMoney(deliveryMoney(sub, currency))
}

/** One delivery's goods (no shipping) as Money in the subscription's currency. */
export function deliveryMoney(sub: Pick<ShopperSubscription, 'unitPrice' | 'discountPct' | 'qty'> & { currency?: string; saveOffer?: ShopperSubscription['saveOffer'] }, currency?: string): Money {
  const cur = sub.currency ?? currency ?? BASE_CURRENCY
  const extra = sub.saveOffer && sub.saveOffer.ordersLeft > 0 ? sub.saveOffer.pct : 0
  const sek = parseFloat(discountedPrice(sub.unitPrice, Math.min(90, sub.discountPct + extra))) * sub.qty
  return parseDecimal(fromBase(sek, cur), cur) ?? money(0, cur)
}

/** Adds one frequency interval to an ISO date. */
export function addInterval(isoDate: string, f: Frequency, times = 1): string {
  const d = new Date(`${isoDate}T00:00:00`)
  if (f.unit === 'week') d.setDate(d.getDate() + 7 * f.count * times)
  else d.setMonth(d.getMonth() + f.count * times)
  return toIsoDate(d)
}

export function toIsoDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Today on the simulated clock (subscriptions/clock.ts). */
export function today(): string {
  void clockOffsetDays.value // reactive dependency
  return toIsoDate(nowDate())
}

export function daysFromToday(n: number): string {
  const d = nowDate()
  d.setDate(d.getDate() + n)
  return toIsoDate(d)
}

/** "18 Dec 2026". */
export function formatDate(isoDate: string): string {
  if (!isoDate) return '—'
  return new Date(`${isoDate}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

/** Days between today and an ISO date (negative when past). */
export function daysUntil(isoDate: string): number {
  const ms = new Date(`${isoDate}T00:00:00`).getTime() - new Date(`${today()}T00:00:00`).getTime()
  return Math.round(ms / 86_400_000)
}

/**
 * The next few order dates for a subscription, for its page. A pause or skip made
 * inside the cut-off keeps the order being prepared, then jumps to
 * followingOrderDate. Paused subscriptions start at the resume date.
 */
export function upcomingOrders(sub: Pick<ShopperSubscription, 'status' | 'nextOrderDate' | 'followingOrderDate' | 'frequency'>, count = 4): string[] {
  if (sub.status === 'cancelled' || !sub.nextOrderDate) return []
  const dates = [sub.nextOrderDate]
  let cursor = sub.followingOrderDate ?? addInterval(sub.nextOrderDate, sub.frequency)
  while (dates.length < count) {
    dates.push(cursor)
    cursor = addInterval(cursor, sub.frequency)
  }
  return dates
}

/** A new subscription id, fixed when the shopper pays so the order and the subscription agree. */
export function newSubscriptionId(productId: number, variantId?: number): string {
  return `sub-${Date.now().toString(36)}-${productId}-${variantId ?? 0}`
}

/**
 * Amplitude stand-in. Event names follow the PRD's table (snake_case, object
 * then action, outcome events only). Logged to the console so engineering can
 * see where each one fires. Global properties are added here.
 */
export function track(event: string, props: Record<string, unknown> = {}): void {
  // eslint-disable-next-line no-console
  console.info(`[amplitude] ${event}`, { merchant_id: '2000290', store_id: 'online-store', platform: 'mcc', environment: 'prototype', currency: 'SEK', ...props })
}

// ── Seed ──────────────────────────────────────────────────────────────────────

const SEED_TIME = '2026-03-01T09:00:00.000Z'

// ── pilot seed ──────────────────────────────────────────────────────────────────
// Seeded from how Northleaf Nutrition runs subscriptions on Recharge today: one product
// (Calm Blend) with a Can and a Bag (refill), two variant-level plans, six renewal
// rules (useSubscriptionOps) and ~25 subscribers in a mix of states. Prices are
// SEK and include tax. Where the pilot merchant's setup is unknown the UI says so.

export const CALM_ID = 7001
export const STARTER_KIT_ID = 7002
export const VARIANT_CAN = 1
export const VARIANT_BAG = 2
/** A Bag 2-pack the pilot merchant used to sell; removed from the catalogue. Subscriptions on it can't renew. */
export const VARIANT_REMOVED = 3

/** Short shopper names for box contents: "1 can + 2 refills". */
export function itemNoun(productId: number, variantId: number | undefined, qty: number): string {
  if (productId === STARTER_KIT_ID) return qty === 1 ? 'starter kit (1 can + 2 refills)' : `${qty} starter kits`
  if (productId === CALM_ID && variantId === VARIANT_CAN) return qty === 1 ? '1 can' : `${qty} cans`
  if (productId === CALM_ID && variantId === VARIANT_BAG) return qty === 1 ? '1 refill' : `${qty} refills`
  if (productId === CALM_ID && variantId === VARIANT_REMOVED) return `${qty} × Bag 2-pack (removed)`
  return `${qty} ×`
}

function seedPlans(): SellingPlan[] {
  return [
    {
      id: 'plan-monthly', name: 'Monthly', shopperLabel: 'Monthly subscription',
      options: [{ count: 1, unit: 'month', discountPct: 20, isDefault: true }],
      quantity: 1, status: 'active', createdAt: SEED_TIME, updatedAt: SEED_TIME,
    },
    {
      id: 'plan-3month', name: '3-month supply', shopperLabel: '3-month supply',
      options: [{ count: 3, unit: 'month', discountPct: 30, isDefault: true }],
      quantity: 3, minimumMonths: 3, status: 'active', createdAt: SEED_TIME, updatedAt: SEED_TIME,
    },
    // Older plans that existing subscribers still renew on (closed to new sign-ups).
    {
      id: 'plan-monthly-legacy', name: 'Monthly (2025, closed)', shopperLabel: 'Monthly subscription',
      options: [{ count: 1, unit: 'month', discountPct: 15, isDefault: true }],
      quantity: 1, status: 'inactive', createdAt: '2025-01-10T09:00:00.000Z', updatedAt: SEED_TIME,
    },
    {
      id: 'plan-3month-legacy', name: '3-month supply (2025, closed)', shopperLabel: '3-month supply',
      options: [{ count: 3, unit: 'month', discountPct: 25, isDefault: true }],
      quantity: 3, minimumMonths: 3, status: 'inactive', createdAt: '2025-01-10T09:00:00.000Z', updatedAt: SEED_TIME,
    },
  ]
}

function seedAssignments(): ProductPlanAssignment[] {
  return [
    {
      productId: CALM_ID, planIds: ['plan-monthly', 'plan-3month'], purchaseOption: 'both', excludedVariantIds: [],
      // Variant-level plans: the 3-month supply starts with a can, so it's on the Can only.
      variantPlanIds: { [VARIANT_CAN]: ['plan-monthly', 'plan-3month'], [VARIANT_BAG]: ['plan-monthly'] },
      // The pilot merchant's live PDP price for the 3-month supply. The discount maths gives 879,90 kr.
      priceOverrides: { [`plan-3month:${VARIANT_CAN}`]: '880.00' },
    },
    // Option A: the starter kit SKU (1 can + 2 refills) carries the 3-month plan.
    { productId: STARTER_KIT_ID, planIds: ['plan-3month'], purchaseOption: 'subscription_only', excludedVariantIds: [] },
  ]
}

/** The signed-in demo shopper on the storefront. */
export const DEMO_SHOPPER = {
  name: 'Elsa Lindqvist',
  email: 'elsa.lindqvist@example.se',
  addresses: ['Storgatan 12, Stockholm, SE 11451', 'Kungsgatan 4, Göteborg, SE 41119'],
  paymentMethod: 'Visa •••• 4242',
}

function sub(partial: Partial<ShopperSubscription> & Pick<ShopperSubscription, 'id' | 'productId' | 'productName' | 'unitPrice' | 'planId' | 'planLabel' | 'frequency' | 'discountPct'>): ShopperSubscription {
  return {
    customerName: DEMO_SHOPPER.name, customerEmail: DEMO_SHOPPER.email, qty: 1, status: 'active',
    nextOrderDate: daysFromToday(9), pausedDeliveriesLeft: 0, address: DEMO_SHOPPER.addresses[0]!,
    paymentMethod: DEMO_SHOPPER.paymentMethod, deliveriesCompleted: 3, createdAt: SEED_TIME,
    activity: [{ at: SEED_TIME, actor: 'shopper', action: 'Subscribed', detail: 'First order placed at checkout' }],
    currency: 'SEK', country: 'SE', skippedOrders: 0, source: 'seed', nextChargeOutcome: 'success',
    ...partial,
  }
}

function isoDaysAgo(n: number): string {
  return `${daysFromToday(-n)}T09:00:00.000Z`
}

type Kind = 'monthly_can' | 'monthly_bag' | '3m_first' | '3m_refills' | '3m_kit' | 'legacy_monthly' | 'legacy_3m' | 'removed'

interface Row {
  id: string; name: string; email: string; country: string; currency: string; kind: Kind
  deliveries: number; next: number; started: number; qty?: number
  status?: SubscriptionStatus; extra?: Partial<ShopperSubscription>
}

/** Builds one seeded subscriber from a compact row. */
function fromRow(r: Row): ShopperSubscription {
  const monthly = { planId: 'plan-monthly', planLabel: 'Monthly subscription', frequency: { count: 1, unit: 'month' as const }, discountPct: 20 }
  const threeM = { planId: 'plan-3month', planLabel: '3-month supply', frequency: { count: 3, unit: 'month' as const }, discountPct: 30, minimumMonths: 3 }
  const can = { productId: CALM_ID, productName: 'Calm Blend', variantId: VARIANT_CAN, variantTitle: 'Can', unitPrice: '419.00' }
  const bag = { productId: CALM_ID, productName: 'Calm Blend', variantId: VARIANT_BAG, variantTitle: 'Bag (refill)', unitPrice: '399.00' }
  const kit = { productId: STARTER_KIT_ID, productName: 'Calm Blend Starter Kit', variantId: undefined, variantTitle: undefined, unitPrice: '1257.00' }
  const byKind: Record<Kind, Partial<ShopperSubscription>> = {
    monthly_can: { ...monthly, ...can, ruleId: 'rule-monthly-can', ruleVersion: 1, ruleStepsDone: 0 },
    monthly_bag: { ...monthly, ...bag, ruleId: 'rule-monthly-can', ruleVersion: 1, ruleStepsDone: 1, ruleEnded: 'Sequence complete' },
    '3m_first': { ...threeM, ...can, qty: 3, firstBox: '1 can + 2 refills', ruleId: 'rule-3m-can', ruleVersion: 1, ruleStepsDone: 0 },
    '3m_refills': { ...threeM, ...bag, qty: 3, firstBox: '1 can + 2 refills', ruleId: 'rule-3m-can', ruleVersion: 1, ruleStepsDone: 1, ruleEnded: 'Sequence complete' },
    '3m_kit': { ...threeM, ...kit, qty: 1, firstBox: '1 can + 2 refills', ruleId: 'rule-3m-kit', ruleVersion: 1, ruleStepsDone: 0 },
    legacy_monthly: { ...monthly, planId: 'plan-monthly-legacy', discountPct: 15, ...bag, ruleId: 'rule-legacy-monthly', ruleVersion: 1, ruleStepsDone: 1, ruleEnded: 'Sequence complete' },
    legacy_3m: { ...threeM, planId: 'plan-3month-legacy', discountPct: 25, ...can, qty: 3, firstBox: '1 can + 2 refills', ruleId: 'rule-legacy-3m', ruleVersion: 1, ruleStepsDone: 0 },
    removed: { ...monthly, ...bag, variantId: VARIANT_REMOVED, variantTitle: 'Bag 2-pack', unitPrice: '749.00', blockedReason: 'Variant removed' },
  }
  const base = byKind[r.kind]
  const started = isoDaysAgo(r.started)
  const activity: SubscriptionActivity[] = [{ at: started, actor: 'shopper', action: 'Subscribed', detail: base.firstBox ? `First box: ${base.firstBox}` : 'First order placed at checkout' }]
  if ((base.ruleStepsDone ?? 0) > 0) activity.push({ at: isoDaysAgo(Math.max(1, r.started - 2)), actor: 'system', action: 'Renewal rule applied', detail: 'Can → Bag (refill) after order 1' })
  return sub({
    ...(base as ShopperSubscription), id: r.id, customerName: r.name, customerEmail: r.email, country: r.country, currency: r.currency,
    qty: r.qty ?? base.qty ?? 1, deliveriesCompleted: r.deliveries, createdAt: started, status: r.status ?? 'active',
    ruleOrderApplied: (base.ruleStepsDone ?? 0) > 0 ? r.deliveries : 0,
    nextOrderDate: r.status === 'cancelled' ? '' : daysFromToday(r.next), address: r.country === 'SE' ? 'Storgatan 1, Stockholm, SE 11122' : `Main street 1, ${r.country}`,
    paymentMethod: r.id.endsWith('7') ? 'Mastercard •••• 5454' : 'Visa •••• 4242',
    activity, ...r.extra,
  } as unknown as ShopperSubscription)
}

const ROWS: Row[] = [
  // The demo shopper: a 3-month box in month 2 (cancel blocked by the minimum) and a monthly sub already on refills.
  { id: 'sub-2001', name: DEMO_SHOPPER.name, email: DEMO_SHOPPER.email, country: 'SE', currency: 'SEK', kind: '3m_first', deliveries: 1, next: 57, started: 35 },
  { id: 'sub-2002', name: DEMO_SHOPPER.name, email: DEMO_SHOPPER.email, country: 'SE', currency: 'SEK', kind: 'monthly_bag', deliveries: 3, next: 25, started: 65 },
  { id: 'sub-2003', name: 'Oskar Berg', email: 'oskar.berg@example.se', country: 'SE', currency: 'SEK', kind: 'monthly_can', deliveries: 1, next: 12, started: 18 },
  { id: 'sub-2004', name: 'Maja Nilsson', email: 'maja.nilsson@example.se', country: 'SE', currency: 'SEK', kind: 'monthly_bag', deliveries: 4, next: 6, started: 115 },
  { id: 'sub-2005', name: 'Lucas Andersson', email: 'lucas.andersson@example.se', country: 'SE', currency: 'SEK', kind: 'monthly_can', deliveries: 1, next: 20, started: 40,
    extra: { skippedOrders: 1, activity: [{ at: isoDaysAgo(40), actor: 'shopper', action: 'Subscribed' }, { at: isoDaysAgo(14), actor: 'shopper', action: 'Skipped a delivery', detail: 'Rule step not advanced: still on the Can' }] } },
  { id: 'sub-2006', name: 'Alva Johansson', email: 'alva.johansson@example.se', country: 'SE', currency: 'SEK', kind: '3m_refills', deliveries: 2, next: 44, started: 136 },
  { id: 'sub-2007', name: 'Hugo Karlsson', email: 'hugo.karlsson@example.se', country: 'SE', currency: 'SEK', kind: 'monthly_bag', deliveries: 2, next: 1, started: 62, status: 'payment_issue',
    extra: { nextChargeOutcome: 'soft_decline', recovery: { state: 'retrying', attempts: 1, nextRetryDate: daysFromToday(1), declineReason: 'Insufficient funds', notifiedAt: isoDaysAgo(2) } } },
  { id: 'sub-2008', name: 'Ebba Svensson', email: 'ebba.svensson@example.se', country: 'SE', currency: 'SEK', kind: 'monthly_bag', deliveries: 5, next: -1, started: 152, status: 'payment_issue',
    extra: { nextChargeOutcome: 'hard_decline', recovery: { state: 'hard_decline', attempts: 1, declineReason: 'Card reported stolen', notifiedAt: isoDaysAgo(1) } } },
  { id: 'sub-2009', name: 'Wilma Persson', email: 'wilma.persson@example.se', country: 'SE', currency: 'SEK', kind: 'monthly_bag', deliveries: 3, next: 0, started: 120, status: 'cancelled',
    extra: { cancelledAt: isoDaysAgo(20), cancelReason: 'It is too expensive' } },
  { id: 'sub-2010', name: 'Liam Olsson', email: 'liam.olsson@example.se', country: 'SE', currency: 'SEK', kind: 'monthly_bag', deliveries: 6, next: 9, started: 210,
    extra: { reactivatedAt: isoDaysAgo(30), activity: [{ at: isoDaysAgo(210), actor: 'shopper', action: 'Subscribed' }, { at: isoDaysAgo(70), actor: 'shopper', action: 'Cancelled', detail: 'I have too much product' }, { at: isoDaysAgo(30), actor: 'shopper', action: 'Reactivated', detail: 'Win-back email: 25% off the first order back' }] } },
  { id: 'sub-2011', name: 'Astrid Gustafsson', email: 'astrid.gustafsson@example.se', country: 'SE', currency: 'SEK', kind: 'monthly_bag', deliveries: 3, next: 48, started: 100, status: 'paused',
    extra: { pausedDeliveriesLeft: 1 } },
  { id: 'sub-2012', name: 'Noah Larsson', email: 'noah.larsson@example.se', country: 'SE', currency: 'SEK', kind: '3m_kit', deliveries: 1, next: 70, started: 22 },
  { id: 'sub-2013', name: 'Freja Eriksson', email: 'freja.eriksson@example.se', country: 'SE', currency: 'SEK', kind: 'monthly_bag', deliveries: 7, next: 3, started: 215, qty: 2, extra: { segment: 'VIP' } },
  { id: 'sub-2014', name: 'Elias Jonsson', email: 'elias.jonsson@example.se', country: 'SE', currency: 'SEK', kind: 'legacy_monthly', deliveries: 11, next: 15, started: 330 },
  { id: 'sub-2015', name: 'Saga Petersson', email: 'saga.petersson@example.se', country: 'SE', currency: 'SEK', kind: 'legacy_3m', deliveries: 1, next: 33, started: 58 },
  { id: 'sub-2016', name: 'Anna Müller', email: 'anna.mueller@example.de', country: 'DE', currency: 'EUR', kind: 'monthly_can', deliveries: 1, next: 26, started: 4 },
  { id: 'sub-2017', name: 'Jonas Weber', email: 'jonas.weber@example.de', country: 'DE', currency: 'EUR', kind: '3m_refills', deliveries: 3, next: 19, started: 255 },
  { id: 'sub-2018', name: 'Aino Virtanen', email: 'aino.virtanen@example.fi', country: 'FI', currency: 'EUR', kind: 'monthly_bag', deliveries: 2, next: 11, started: 50 },
  { id: 'sub-2019', name: 'Sanne de Vries', email: 'sanne.devries@example.nl', country: 'NL', currency: 'EUR', kind: '3m_refills', deliveries: 2, next: 0, started: 190, status: 'cancelled',
    extra: { cancelledAt: isoDaysAgo(8), cancelReason: 'I want to try something else' } },
  { id: 'sub-2020', name: 'Mette Hansen', email: 'mette.hansen@example.dk', country: 'DK', currency: 'DKK', kind: 'monthly_bag', deliveries: 3, next: 7, started: 92 },
  { id: 'sub-2021', name: 'Ingrid Haugen', email: 'ingrid.haugen@example.no', country: 'NO', currency: 'NOK', kind: '3m_first', deliveries: 1, next: 80, started: 12 },
  { id: 'sub-2022', name: 'Oliver Smith', email: 'oliver.smith@example.co.uk', country: 'GB', currency: 'GBP', kind: 'monthly_bag', deliveries: 2, next: 14, started: 47, extra: { segment: 'New customer' } },
  { id: 'sub-2023', name: 'Maria Borg', email: 'maria.borg@example.mt', country: 'MT', currency: 'EUR', kind: 'monthly_bag', deliveries: 5, next: 2, started: 150 },
  { id: 'sub-2024', name: 'Sigrún Jónsdóttir', email: 'sigrun.jonsdottir@example.is', country: 'IS', currency: 'ISK', kind: 'removed', deliveries: 4, next: 0, started: 125,
    extra: { activity: [{ at: isoDaysAgo(125), actor: 'shopper', action: 'Subscribed' }, { at: isoDaysAgo(0), actor: 'system', action: 'Renewal blocked', detail: 'Variant removed: Bag 2-pack is no longer in the catalogue' }] } },
  { id: 'sub-2025', name: 'Emily Clark', email: 'emily.clark@example.com', country: 'US', currency: 'USD', kind: '3m_refills', deliveries: 2, next: 38, started: 143 },
]

function seedSubscriptions(): ShopperSubscription[] {
  return ROWS.map((r) => {
    const s = fromRow(r)
    if (s.minimumMonths && addInterval(s.createdAt.slice(0, 10), { count: s.minimumMonths, unit: 'month' }) <= today()) s.minimumReachedAt = s.createdAt
    return s
  })
}

/** A demo order line: price is the unit price paid (discounted on subscription lines). */
export interface SeedOrderLine {
  product: string
  sku: string
  qty: number
  price: string
  subscription?: CheckoutLineSubscription
}

export interface SeedSubscriptionOrder {
  id: number
  orderNumber: string
  date: string
  status: 'Completed' | 'Processing'
  tracking: string
  /** Shipping charged, SEK. */
  shipping: string
  lines: SeedOrderLine[]
}

function seedLine(subscriptionId: string, planId: string, planLabel: string, variant: { id: number; title: string }, unitPrice: string, frequency: Frequency, discountPct: number, sequence: number): CheckoutLineSubscription {
  return {
    subscriptionId, productId: CALM_ID, productName: 'Calm Blend', variantId: variant.id, variantTitle: variant.title,
    planId, planLabel, frequency, discountPct,
    unitPriceBefore: unitPrice, unitPriceAfter: discountedPrice(unitPrice, discountPct), sequence,
  }
}

const CAN = { id: VARIANT_CAN, title: 'Can' }
const BAG = { id: VARIANT_BAG, title: 'Bag (refill)' }
const MONTH: Frequency = { count: 1, unit: 'month' }
const QUARTER: Frequency = { count: 3, unit: 'month' }

/**
 * Orders for the demo shopper, read by Commerce (useCommerce) so they show in
 * Orders and in the shopper's account: the monthly subscription's can then two
 * refills (the renewal rule swapped it after order 1), and the 3-month box.
 */
export const SEED_SUBSCRIPTION_ORDERS: SeedSubscriptionOrder[] = [
  {
    id: 61, orderNumber: '#10052', date: daysFromToday(-65), status: 'Completed', tracking: 'PN104422318SE', shipping: '49.00',
    lines: [{ product: 'Calm Blend (Can)', sku: 'CLM-CAN', qty: 1, price: discountedPrice('419.00', 20),
      subscription: seedLine('sub-2002', 'plan-monthly', 'Monthly subscription', CAN, '419.00', MONTH, 20, 1) }],
  },
  {
    id: 62, orderNumber: '#10057', date: daysFromToday(-35), status: 'Completed', tracking: 'PN104498812SE', shipping: '49.00',
    lines: [
      { product: 'Calm Blend (Bag (refill))', sku: 'CLM-BAG', qty: 1, price: discountedPrice('399.00', 20),
        subscription: seedLine('sub-2002', 'plan-monthly', 'Monthly subscription', BAG, '399.00', MONTH, 20, 2) },
      { product: 'Calm Blend, 3-month supply: first box (1 can + 2 refills)', sku: 'CLM-3M-FIRST', qty: 1, price: '880.00',
        subscription: { ...seedLine('sub-2001', 'plan-3month', '3-month supply', CAN, '419.00', QUARTER, 30, 1), unitPriceAfter: '880.00' } },
    ],
  },
  {
    id: 63, orderNumber: '#10061', date: daysFromToday(-5), status: 'Processing', tracking: 'PN104533007SE', shipping: '49.00',
    lines: [{ product: 'Calm Blend (Bag (refill))', sku: 'CLM-BAG', qty: 1, price: discountedPrice('399.00', 20),
      subscription: seedLine('sub-2002', 'plan-monthly', 'Monthly subscription', BAG, '399.00', MONTH, 20, 3) }],
  },
]

function seedBlockSettings(): PurchaseBlockSettings {
  return { widgetStyle: 'cards', defaultSelection: 'subscription', defaultInterval: '', policyText: 'Cancel any time after the minimum period.', termsUrl: '/policies/subscription-terms', showCardBadge: true }
}

function seedSelfService(): SelfServiceSettings {
  return {
    allowSkip: true, allowPause: true, allowFrequencyChange: false, allowQuantityChange: false,
    cutoffDays: 2, maxPauseDeliveries: 3,
    cancelReasons: ['I have too much product', 'It is too expensive', 'I want to try something else', 'It didn’t work for me', 'Delivery issues', 'Other'],
  }
}

// ── Store ─────────────────────────────────────────────────────────────────────

// v2: discounts moved from the plan onto each plan option.
// v3: pilot seed (Calm Blend, variant-level plans, renewal rules).
const KEY = 'mp.sellingPlans.v3'

interface Persisted {
  plans: SellingPlan[]
  assignments: ProductPlanAssignment[]
  subscriptions: ShopperSubscription[]
  blockSettings: PurchaseBlockSettings
  selfService: SelfServiceSettings
}

function load(): Persisted | null {
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? (JSON.parse(raw) as Persisted) : null
  } catch {
    return null
  }
}

/**
 * A deep, plain copy. structuredClone throws on Vue's reactive proxies
 * (form state, store arrays), so copy through JSON: the data is all plain.
 */
function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export const MAX_PLANS_PER_PRODUCT = 3
export const MAX_DISCOUNT_PCT = 90

export const useSellingPlansStore = defineStore('sellingPlans', () => {
  const saved = load()
  const plans = ref<SellingPlan[]>(saved?.plans ?? seedPlans())
  const assignments = ref<ProductPlanAssignment[]>(saved?.assignments ?? seedAssignments())
  const subscriptions = ref<ShopperSubscription[]>(saved?.subscriptions ?? seedSubscriptions())
  const blockSettings = ref<PurchaseBlockSettings>({ ...seedBlockSettings(), ...saved?.blockSettings })
  const selfService = ref<SelfServiceSettings>(saved?.selfService ?? seedSelfService())

  watch([plans, assignments, subscriptions, blockSettings, selfService], () => {
    try {
      localStorage.setItem(KEY, JSON.stringify({
        plans: plans.value, assignments: assignments.value, subscriptions: subscriptions.value,
        blockSettings: blockSettings.value, selfService: selfService.value,
      } satisfies Persisted))
    } catch {
      // Storage blocked: changes last for this page view.
    }
  }, { deep: true })

  function reset(): void {
    plans.value = seedPlans()
    assignments.value = seedAssignments()
    subscriptions.value = seedSubscriptions()
    blockSettings.value = seedBlockSettings()
    selfService.value = seedSelfService()
  }

  // ── Plans ──

  function planById(id: string): SellingPlan | undefined {
    return plans.value.find((p) => p.id === id)
  }

  /** Subscriptions still running on a plan (active, paused or payment issue). */
  function activeSubscriberCount(planId: string): number {
    return subscriptions.value.filter((s) => s.planId === planId && s.status !== 'cancelled').length
  }

  function productCountForPlan(planId: string): number {
    return assignments.value.filter((a) => a.planIds.includes(planId)).length
  }

  function isNameTaken(name: string, exceptId?: string): boolean {
    const n = name.trim().toLowerCase()
    return plans.value.some((p) => p.id !== exceptId && p.name.trim().toLowerCase() === n)
  }

  type PlanInput = Pick<SellingPlan, 'name' | 'shopperLabel' | 'options' | 'status'>

  function createPlan(input: PlanInput): SellingPlan {
    const now = new Date().toISOString()
    const plan: SellingPlan = { ...plain(input), id: `plan-${Date.now().toString(36)}`, createdAt: now, updatedAt: now }
    plans.value.unshift(plan)
    track('subscription_plan_created', { plan_id: plan.id, option_count: plan.options.length, discount_pct: plan.options.map((o) => o.discountPct) })
    return plan
  }

  /** Edits apply to new subscriptions only; existing ones keep their snapshot. */
  function updatePlan(id: string, input: PlanInput): void {
    const plan = planById(id)
    if (!plan) return
    const changed = (Object.keys(input) as (keyof PlanInput)[]).filter((k) => JSON.stringify(plan[k]) !== JSON.stringify(input[k]))
    const wasStatus = plan.status
    Object.assign(plan, plain(input), { updatedAt: new Date().toISOString() })
    track('subscription_plan_updated', { plan_id: id, changed_fields: changed, has_active_subscribers: activeSubscriberCount(id) > 0 })
    if (wasStatus !== plan.status) track('subscription_plan_status_changed', { plan_id: id, from_status: wasStatus, to_status: plan.status })
  }

  function setPlanStatus(id: string, status: PlanStatus): void {
    const plan = planById(id)
    if (!plan || plan.status === status) return
    track('subscription_plan_status_changed', { plan_id: id, from_status: plan.status, to_status: status })
    plan.status = status
    plan.updatedAt = new Date().toISOString()
  }

  /** Blocked while the plan has active subscribers: deactivate it instead. Returns false when blocked. */
  function deletePlan(id: string): boolean {
    if (activeSubscriberCount(id) > 0) return false
    plans.value = plans.value.filter((p) => p.id !== id)
    for (const a of assignments.value) a.planIds = a.planIds.filter((pid) => pid !== id)
    assignments.value = assignments.value.filter((a) => a.planIds.length > 0)
    return true
  }

  // ── Product assignment ──

  function assignmentFor(productId: number): ProductPlanAssignment | undefined {
    return assignments.value.find((a) => a.productId === productId)
  }

  /** Replace a product's assignment (product editor). Empty planIds removes it. */
  function setAssignment(productId: number, value: Omit<ProductPlanAssignment, 'productId'>): void {
    const rest = assignments.value.filter((a) => a.productId !== productId)
    assignments.value = value.planIds.length
      ? [...rest, { productId, ...plain(value), planIds: value.planIds.slice(0, MAX_PLANS_PER_PRODUCT) }]
      : rest
  }

  /** Add plans to many products (bulk, collection or category). Keeps each product's other settings. */
  function assignPlans(productIds: number[], planIds: string[], method: 'single' | 'bulk' | 'collection' | 'category'): void {
    for (const productId of productIds) {
      const current = assignmentFor(productId)
      const merged = [...new Set([...(current?.planIds ?? []), ...planIds])].slice(0, MAX_PLANS_PER_PRODUCT)
      setAssignment(productId, { planIds: merged, purchaseOption: current?.purchaseOption ?? 'both', excludedVariantIds: current?.excludedVariantIds ?? [] })
    }
    for (const planId of planIds) {
      track('subscription_plan_assigned', { plan_id: planId, product_count: productIds.length, variant_count: 0, method })
    }
  }

  function unassignPlan(productIds: number[], planId: string): void {
    for (const productId of productIds) {
      const current = assignmentFor(productId)
      if (current) setAssignment(productId, { ...current, planIds: current.planIds.filter((id) => id !== planId) })
    }
  }

  /** Active plans a shopper can pick for a product (and variant). Inactive plans disappear from the storefront. */
  function activePlansFor(productId: number, variantId?: number): SellingPlan[] {
    const a = assignmentFor(productId)
    if (!a) return []
    if (variantId !== undefined && a.excludedVariantIds.includes(variantId)) return []
    // Variant-level plans replace the product's list for that variant.
    const ids = (variantId !== undefined ? a.variantPlanIds?.[String(variantId)] : undefined) ?? a.planIds
    return ids.map(planById).filter((p): p is SellingPlan => !!p && p.status === 'active')
  }

  /** The merchant's delivery price override for a plan on a variant (SEK), if any. */
  function priceOverrideFor(productId: number, planId: string, variantId?: number): string | undefined {
    return assignmentFor(productId)?.priceOverrides?.[`${planId}:${variantId ?? 0}`]
  }

  /** Every plan id assigned to a variant, active or not (merchant views). */
  function planIdsForVariant(productId: number, variantId?: number): string[] {
    const a = assignmentFor(productId)
    if (!a) return []
    return (variantId !== undefined ? a.variantPlanIds?.[String(variantId)] : undefined) ?? a.planIds
  }

  /** Has at least one active plan (Products list "Subscription" tag, card badge). */
  function hasActivePlan(productId: number): boolean {
    return activePlansFor(productId).length > 0
  }

  function purchaseOptionFor(productId: number): PurchaseOption {
    return assignmentFor(productId)?.purchaseOption ?? 'both'
  }

  /** The cart-line record for a subscription add-to-cart. */
  /** The cart-line record for the plan option the shopper picked. */
  function lineData(plan: SellingPlan, option: PlanOption, unitPrice: string, extra: Partial<SubscriptionLineData> = {}): SubscriptionLineData {
    return {
      purchaseType: 'subscription', planId: plan.id, planLabel: plan.shopperLabel,
      frequency: { count: option.count, unit: option.unit }, discountPct: option.discountPct,
      unitPriceBefore: unitPrice, unitPriceAfter: discountedPrice(unitPrice, option.discountPct),
      ...(plan.quantity ? { quantityPerDelivery: plan.quantity } : {}),
      ...extra,
    }
  }

  // ── Hooks: the subscriptions ops store (rules, recovery) listens here ──
  const hooks: {
    created?: (s: ShopperSubscription) => void
    cardUpdated?: (s: ShopperSubscription) => void
    skipped?: (s: ShopperSubscription) => void
  } = {}
  function registerHooks(h: typeof hooks): void {
    Object.assign(hooks, h)
  }

  // ── Shopper subscriptions ──

  const shopperSubscriptions = computed(() => subscriptions.value.filter((s) => s.customerEmail === DEMO_SHOPPER.email))

  function subscriptionById(id: string): ShopperSubscription | undefined {
    return subscriptions.value.find((s) => s.id === id)
  }

  function log(s: ShopperSubscription, action: string, detail?: string, actor: SubscriptionActivity['actor'] = 'shopper'): void {
    s.activity.push({ at: nowIso(), actor, action, detail })
  }

  /**
   * The order a change applies to. Within the cut-off (default 2 days before the
   * next order) a change applies to the order after; the page says so.
   */
  function changeAppliesFrom(s: ShopperSubscription): { date: string; afterCutoff: boolean } {
    const afterCutoff = !!s.nextOrderDate && daysUntil(s.nextOrderDate) <= selfService.value.cutoffDays
    return { date: afterCutoff ? addInterval(s.nextOrderDate, s.frequency) : s.nextOrderDate, afterCutoff }
  }

  function updated(s: ShopperSubscription, action: string, actor: SubscriptionActivity['actor'] = 'shopper'): void {
    track('subscription_updated', { subscription_id: s.id, action, actor })
  }

  /** Created by checkout when an order with subscription lines is placed (simulates Checkout and Billing). */
  function createFromCheckout(lines: { id?: string; productId: number; productName: string; variantId?: number; variantTitle?: string; qty: number; sub: SubscriptionLineData; customer?: { name: string; email: string }; address?: string; paymentMethod?: string; orderNumber?: string; currency?: string; country?: string }[]): ShopperSubscription[] {
    const created = lines.filter((l) => !l.id || !subscriptionById(l.id)).map((l) => {
      const s: ShopperSubscription = sub({
        id: l.id ?? newSubscriptionId(l.productId, l.variantId),
        ...(l.customer ? { customerName: l.customer.name, customerEmail: l.customer.email } : {}),
        ...(l.address ? { address: l.address } : {}),
        ...(l.paymentMethod ? { paymentMethod: l.paymentMethod } : {}),
        productId: l.productId, productName: l.productName, variantId: l.variantId, variantTitle: l.variantTitle, qty: l.qty,
        unitPrice: l.sub.baseUnitPrice ?? l.sub.unitPriceBefore, planId: l.sub.planId, planLabel: l.sub.planLabel, frequency: l.sub.frequency,
        discountPct: l.sub.discountPct, nextOrderDate: addInterval(today(), l.sub.frequency), deliveriesCompleted: 1,
        ...(l.sub.quantityPerDelivery ? { qty: l.sub.quantityPerDelivery } : {}),
        ...(l.sub.firstBox ? { firstBox: l.sub.firstBox } : {}),
        minimumMonths: planById(l.sub.planId)?.minimumMonths,
        currency: l.currency ?? BASE_CURRENCY, country: l.country ?? 'SE', source: 'storefront', skippedOrders: 0, nextChargeOutcome: 'success',
        createdAt: nowIso(),
        activity: [{ at: nowIso(), actor: 'shopper', action: 'Subscribed', detail: l.orderNumber ? `First order ${l.orderNumber}` : 'First order placed at checkout' }],
      })
      hooks.created?.(s)
      track('subscription_created', { subscription_id: s.id, plan_id: s.planId, product_id: s.productId, frequency: frequencyLabel(s.frequency), price: l.sub.unitPriceAfter, discount_pct: s.discountPct })
      return s
    })
    subscriptions.value.unshift(...created)
    return created
  }

  /**
   * Skips one delivery. Inside the cut-off the order being prepared still ships,
   * so the skip lands on the order after it (followingOrderDate).
   */
  function skipNext(id: string): void {
    const s = subscriptionById(id)
    if (!s || !s.nextOrderDate) return
    const { date, afterCutoff } = changeAppliesFrom(s)
    const after = addInterval(date, s.frequency)
    if (afterCutoff) {
      s.followingOrderDate = after
      log(s, 'Skipped a delivery', `Order on ${formatDate(s.nextOrderDate)} still ships. Then ${formatDate(after)}`)
    } else {
      s.nextOrderDate = after
      s.followingOrderDate = undefined
      log(s, 'Skipped a delivery', `Next order ${formatDate(after)}`)
    }
    s.skippedOrders = (s.skippedOrders ?? 0) + 1
    hooks.skipped?.(s)
    updated(s, 'skip')
  }

  function pause(id: string, deliveries: number): void {
    const s = subscriptionById(id)
    if (!s || !s.nextOrderDate) return
    const n = Math.min(Math.max(1, deliveries), selfService.value.maxPauseDeliveries)
    const { date, afterCutoff } = changeAppliesFrom(s)
    const resumes = addInterval(date, s.frequency, n)
    const what = `For ${n} ${n === 1 ? 'delivery' : 'deliveries'}. Resumes ${formatDate(resumes)}`
    s.pausedDeliveriesLeft = n
    if (afterCutoff) {
      // The order being prepared still ships; the pause starts after it.
      s.followingOrderDate = resumes
      log(s, 'Paused', `${what}. Order on ${formatDate(s.nextOrderDate)} still ships`)
    } else {
      s.status = 'paused'
      s.nextOrderDate = resumes
      s.followingOrderDate = undefined
      log(s, 'Paused', what)
    }
    updated(s, 'pause')
  }

  /** Resume now: the next order is one interval from today (or the next date, if sooner). */
  function resume(id: string): void {
    const s = subscriptionById(id)
    if (!s || s.status !== 'paused') return
    const candidate = addInterval(today(), s.frequency)
    s.status = 'active'
    s.pausedDeliveriesLeft = 0
    s.followingOrderDate = undefined
    if (candidate < s.nextOrderDate) s.nextOrderDate = candidate
    log(s, 'Resumed', `Next order ${formatDate(s.nextOrderDate)}`)
    updated(s, 'resume')
  }

  function changeFrequency(id: string, frequency: Frequency): void {
    const s = subscriptionById(id)
    if (!s || sameFrequency(s.frequency, frequency)) return
    const from = frequencyLabel(s.frequency)
    s.frequency = { count: frequency.count, unit: frequency.unit }
    // Each plan option has its own discount: switching option takes that option's discount.
    const plan = planById(s.planId)
    const option = plan ? optionFor(plan, frequency) : undefined
    const discount = option ? ` · ${option.discountPct}% off` : ''
    if (option) s.discountPct = option.discountPct
    log(s, 'Changed frequency', `${from} → ${frequencyLabel(frequency)}${discount}`)
    updated(s, 'frequency')
  }

  function changeQuantity(id: string, qty: number): void {
    const s = subscriptionById(id)
    if (!s || qty < 1 || qty === s.qty) return
    log(s, 'Changed quantity', `${s.qty} → ${qty}`)
    s.qty = qty
    updated(s, 'quantity')
  }

  function changeAddress(id: string, address: string): void {
    const s = subscriptionById(id)
    if (!s || !address.trim() || address === s.address) return
    s.address = address.trim()
    log(s, 'Changed delivery address', s.address)
    updated(s, 'address')
  }

  /** Simulates Checkout and Billing's secure card form returning a new card. Clears a payment issue. */
  function updatePaymentMethod(id: string, label: string): void {
    const s = subscriptionById(id)
    if (!s) return
    s.paymentMethod = label
    s.nextChargeOutcome = 'success'
    log(s, 'Updated payment method', label)
    if (hooks.cardUpdated && s.status === 'payment_issue') {
      hooks.cardUpdated(s)
    } else if (s.status === 'payment_issue') {
      s.status = 'active'
      if (daysUntil(s.nextOrderDate) < 0) s.nextOrderDate = daysFromToday(1)
      log(s, 'Payment recovered', 'Retry scheduled for tomorrow', 'system')
      track('subscription_payment_recovered', { subscription_id: s.id, attempt: 2 })
    }
    updated(s, 'payment_method')
  }

  function startCancel(id: string): void {
    const s = subscriptionById(id)
    if (s) track('subscription_cancel_started', { subscription_id: id, deliveries_completed: s.deliveriesCompleted })
  }

  function cancel(id: string, reason: string | undefined, alternativeOffered: 'skip' | 'pause' | null, actor: 'shopper' | 'merchant' = 'shopper'): void {
    const s = subscriptionById(id)
    if (!s || s.status === 'cancelled') return
    s.status = 'cancelled'
    s.cancelledAt = nowIso()
    s.cancelReason = reason
    s.nextOrderDate = ''
    s.followingOrderDate = undefined
    s.pausedDeliveriesLeft = 0
    log(s, 'Cancelled', reason, actor)
    track('subscription_cancelled', { subscription_id: id, reason: reason ?? null, actor, alternative_offered: alternativeOffered, deliveries_completed: s.deliveriesCompleted })
  }

  return {
    plans, assignments, subscriptions, blockSettings, selfService, reset,
    priceOverrideFor, planIdsForVariant, registerHooks, log,
    planById, activeSubscriberCount, productCountForPlan, isNameTaken, createPlan, updatePlan, setPlanStatus, deletePlan,
    assignmentFor, setAssignment, assignPlans, unassignPlan, activePlansFor, hasActivePlan, purchaseOptionFor, lineData,
    shopperSubscriptions, subscriptionById, changeAppliesFrom, createFromCheckout,
    skipNext, pause, resume, changeFrequency, changeQuantity, changeAddress, updatePaymentMethod, startCancel, cancel,
  }
})
