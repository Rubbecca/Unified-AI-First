import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { formatMoney, money, parseDecimal } from '@/maropay/money'
import type { Money } from '@/maropay/money'
import type { CheckoutLineSubscription } from '@/maropay/model'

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

/** Price per delivery for a subscription (discounted unit × qty), formatted. */
export function pricePerDelivery(sub: Pick<ShopperSubscription, 'unitPrice' | 'discountPct' | 'qty'>, currency: string): string {
  const unit = discountedMoney(sub.unitPrice, sub.discountPct, currency)
  return formatMoney(money(unit.amount * sub.qty, currency))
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

export function today(): string {
  return toIsoDate(new Date())
}

export function daysFromToday(n: number): string {
  const d = new Date()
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
  console.info(`[amplitude] ${event}`, { merchant_id: '2000290', store_id: 'online-store', platform: 'mcc', environment: 'prototype', currency: 'USD', ...props })
}

// ── Seed ──────────────────────────────────────────────────────────────────────

const SEED_TIME = '2026-10-01T09:00:00.000Z'

function seedPlans(): SellingPlan[] {
  return [
    {
      id: 'plan-monthly', name: 'Subscribe and save', shopperLabel: 'Subscribe and save',
      options: [
        { count: 1, unit: 'month', discountPct: 20, isDefault: true },
        { count: 2, unit: 'month', discountPct: 20, isDefault: false },
        { count: 3, unit: 'month', discountPct: 30, isDefault: false },
      ],
      status: 'active', createdAt: SEED_TIME, updatedAt: SEED_TIME,
    },
    {
      id: 'plan-weekly-coffee', name: 'Weekly coffee (paused trial)', shopperLabel: 'Weekly delivery',
      options: [
        { count: 1, unit: 'week', discountPct: 10, isDefault: true },
        { count: 2, unit: 'week', discountPct: 5, isDefault: false },
      ],
      status: 'inactive', createdAt: SEED_TIME, updatedAt: SEED_TIME,
    },
  ]
}

function seedAssignments(): ProductPlanAssignment[] {
  return [
    { productId: 5001, planIds: ['plan-monthly'], purchaseOption: 'both', excludedVariantIds: [] },
    { productId: 5002, planIds: ['plan-monthly'], purchaseOption: 'both', excludedVariantIds: [] },
    { productId: 5003, planIds: ['plan-monthly'], purchaseOption: 'subscription_only', excludedVariantIds: [] },
    // Vanilla has no plan: the PRD's "variant without a plan" edge case.
    { productId: 5004, planIds: ['plan-monthly'], purchaseOption: 'both', excludedVariantIds: [2] },
    // Sold out: add to cart disabled for both options.
    { productId: 5005, planIds: ['plan-monthly'], purchaseOption: 'both', excludedVariantIds: [] },
    // Unpublished: existing subscribers see "No longer available".
    { productId: 5006, planIds: ['plan-monthly'], purchaseOption: 'both', excludedVariantIds: [] },
  ]
}

/** The signed-in demo shopper on the storefront. */
export const DEMO_SHOPPER = {
  name: 'Emma Johnson',
  email: 'emma.johnson@email.com',
  addresses: ['12 Harbour St, Boston, MA 02110', '400 Market St, Apt 5, San Francisco, CA 94105'],
  paymentMethod: 'Visa •••• 4242',
}

function sub(partial: Partial<ShopperSubscription> & Pick<ShopperSubscription, 'id' | 'productId' | 'productName' | 'unitPrice' | 'planId' | 'planLabel' | 'frequency' | 'discountPct'>): ShopperSubscription {
  return {
    customerName: DEMO_SHOPPER.name, customerEmail: DEMO_SHOPPER.email, qty: 1, status: 'active',
    nextOrderDate: daysFromToday(9), pausedDeliveriesLeft: 0, address: DEMO_SHOPPER.addresses[0]!,
    paymentMethod: DEMO_SHOPPER.paymentMethod, deliveriesCompleted: 3, createdAt: SEED_TIME,
    activity: [{ at: SEED_TIME, actor: 'shopper', action: 'Subscribed', detail: 'First order placed at checkout' }],
    ...partial,
  }
}

/**
 * The demo shopper's first order (Commerce › Orders #10060) started sub-1001 and
 * sub-1002 a month ago; the next Magnesium order is tomorrow, inside the cut-off.
 */
const FIRST_ORDER_DATE = addInterval(daysFromToday(1), { count: 1, unit: 'month' }, -1)
const COLLAGEN_ORDER_DATE = daysFromToday(-40)

function seedSubscriptions(): ShopperSubscription[] {
  const started = `${FIRST_ORDER_DATE}T10:24:00.000Z`
  return [
    sub({ id: 'sub-1001', productId: 5001, productName: 'Daily Magnesium Complex', unitPrice: '29.00', qty: 2,
      planId: 'plan-monthly', planLabel: 'Subscribe and save', frequency: { count: 1, unit: 'month' }, discountPct: 20,
      nextOrderDate: daysFromToday(1), deliveriesCompleted: 1, createdAt: started,
      activity: [{ at: started, actor: 'shopper', action: 'Subscribed', detail: 'First order #10060' }] }),
    sub({ id: 'sub-1002', productId: 5002, productName: 'Omega-3 Fish Oil', variantId: 2, variantTitle: '120 capsules', unitPrice: '59.00',
      planId: 'plan-monthly', planLabel: 'Subscribe and save', frequency: { count: 2, unit: 'month' }, discountPct: 20,
      nextOrderDate: addInterval(FIRST_ORDER_DATE, { count: 2, unit: 'month' }), deliveriesCompleted: 1, createdAt: started,
      activity: [{ at: started, actor: 'shopper', action: 'Subscribed', detail: 'First order #10060' }] }),
    sub({ id: 'sub-1003', productId: 5004, productName: 'Collagen Peptides Powder', variantId: 1, variantTitle: 'Unflavoured', unitPrice: '45.00',
      planId: 'plan-monthly', planLabel: 'Subscribe and save', frequency: { count: 1, unit: 'month' }, discountPct: 20,
      status: 'paused', pausedDeliveriesLeft: 2, nextOrderDate: daysFromToday(68), deliveriesCompleted: 4,
      activity: [
        { at: SEED_TIME, actor: 'shopper', action: 'Subscribed' },
        { at: '2026-11-02T10:12:00.000Z', actor: 'shopper', action: 'Paused', detail: 'For 2 deliveries' },
      ] }),
    sub({ id: 'sub-1004', productId: 5003, productName: 'Vitamin D3 + K2 Drops', unitPrice: '24.00',
      planId: 'plan-monthly', planLabel: 'Subscribe and save', frequency: { count: 2, unit: 'month' }, discountPct: 20,
      status: 'payment_issue', nextOrderDate: daysFromToday(-2), paymentMethod: 'Mastercard •••• 8888', deliveriesCompleted: 1,
      activity: [
        { at: SEED_TIME, actor: 'shopper', action: 'Subscribed' },
        { at: '2026-11-16T06:00:00.000Z', actor: 'system', action: 'Payment failed', detail: 'Card declined. Retrying in 3 days.' },
      ] }),
    sub({ id: 'sub-1005', productId: 5006, productName: 'Green Superfood Blend', unitPrice: '42.00',
      planId: 'plan-monthly', planLabel: 'Subscribe and save', frequency: { count: 1, unit: 'month' }, discountPct: 20,
      nextOrderDate: daysFromToday(22), deliveriesCompleted: 6 }),
    sub({ id: 'sub-0990', productId: 5001, productName: 'Daily Magnesium Complex', unitPrice: '29.00',
      planId: 'plan-monthly', planLabel: 'Subscribe and save', frequency: { count: 3, unit: 'month' }, discountPct: 30,
      status: 'cancelled', nextOrderDate: '', deliveriesCompleted: 2, cancelledAt: '2026-08-20T12:00:00.000Z', cancelReason: 'I have too much product',
      activity: [
        { at: '2026-02-03T09:00:00.000Z', actor: 'shopper', action: 'Subscribed' },
        { at: '2026-08-20T12:00:00.000Z', actor: 'shopper', action: 'Cancelled', detail: 'I have too much product' },
      ] }),
  ]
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
  lines: SeedOrderLine[]
}

function seedLine(subscriptionId: string, productId: number, productName: string, unitPrice: string, frequency: Frequency, discountPct: number, sequence: number, variant?: { id: number; title: string }): CheckoutLineSubscription {
  return {
    subscriptionId, productId, productName, variantId: variant?.id, variantTitle: variant?.title,
    planId: 'plan-monthly', planLabel: 'Subscribe and save', frequency, discountPct,
    unitPriceBefore: unitPrice, unitPriceAfter: discountedPrice(unitPrice, discountPct), sequence,
  }
}

/**
 * Orders for the demo shopper, read by Commerce (useCommerce) so they show in
 * Orders and in the shopper's account. #10060 is the dummy order the PRD walk-
 * through uses: two subscriptions started beside a one-time item.
 */
export const SEED_SUBSCRIPTION_ORDERS: SeedSubscriptionOrder[] = [
  {
    id: 61, orderNumber: '#10060', date: FIRST_ORDER_DATE, status: 'Completed', tracking: '1Z999AA10123456784',
    lines: [
      { product: 'Daily Magnesium Complex', sku: 'NL-5001', qty: 2, price: discountedPrice('29.00', 20),
        subscription: seedLine('sub-1001', 5001, 'Daily Magnesium Complex', '29.00', { count: 1, unit: 'month' }, 20, 1) },
      { product: 'Omega-3 Fish Oil (120 capsules)', sku: 'NL-5002', qty: 1, price: discountedPrice('59.00', 20),
        subscription: seedLine('sub-1002', 5002, 'Omega-3 Fish Oil', '59.00', { count: 2, unit: 'month' }, 20, 1, { id: 2, title: '120 capsules' }) },
      { product: 'Probiotic 30 Billion', sku: 'NL-5005', qty: 1, price: '39.00' },
    ],
  },
  {
    id: 62, orderNumber: '#10061', date: COLLAGEN_ORDER_DATE, status: 'Completed', tracking: '1Z999AA10123456791',
    lines: [
      { product: 'Collagen Peptides Powder (Unflavoured)', sku: 'NL-5004', qty: 1, price: discountedPrice('45.00', 20),
        subscription: seedLine('sub-1003', 5004, 'Collagen Peptides Powder', '45.00', { count: 1, unit: 'month' }, 20, 4, { id: 1, title: 'Unflavoured' }) },
    ],
  },
]

function seedBlockSettings(): PurchaseBlockSettings {
  return { widgetStyle: 'cards', defaultSelection: 'one_time', defaultInterval: '', policyText: 'Pause or cancel any time.', termsUrl: '/policies/subscription-terms', showCardBadge: false }
}

function seedSelfService(): SelfServiceSettings {
  return {
    allowSkip: true, allowPause: true, allowFrequencyChange: true, allowQuantityChange: true,
    cutoffDays: 2, maxPauseDeliveries: 3,
    cancelReasons: ['I have too much product', 'It is too expensive', 'I want to try something else', 'Delivery issues', 'Other'],
  }
}

// ── Store ─────────────────────────────────────────────────────────────────────

// v2: discounts moved from the plan onto each plan option.
const KEY = 'mp.sellingPlans.v2'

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
    return a.planIds.map(planById).filter((p): p is SellingPlan => !!p && p.status === 'active')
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
  function lineData(plan: SellingPlan, option: PlanOption, unitPrice: string): SubscriptionLineData {
    return {
      purchaseType: 'subscription', planId: plan.id, planLabel: plan.shopperLabel,
      frequency: { count: option.count, unit: option.unit }, discountPct: option.discountPct,
      unitPriceBefore: unitPrice, unitPriceAfter: discountedPrice(unitPrice, option.discountPct),
    }
  }

  // ── Shopper subscriptions ──

  const shopperSubscriptions = computed(() => subscriptions.value.filter((s) => s.customerEmail === DEMO_SHOPPER.email))

  function subscriptionById(id: string): ShopperSubscription | undefined {
    return subscriptions.value.find((s) => s.id === id)
  }

  function log(s: ShopperSubscription, action: string, detail?: string, actor: SubscriptionActivity['actor'] = 'shopper'): void {
    s.activity.push({ at: new Date().toISOString(), actor, action, detail })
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
  function createFromCheckout(lines: { id?: string; productId: number; productName: string; variantId?: number; variantTitle?: string; qty: number; sub: SubscriptionLineData; customer?: { name: string; email: string }; address?: string; paymentMethod?: string; orderNumber?: string }[]): ShopperSubscription[] {
    const created = lines.filter((l) => !l.id || !subscriptionById(l.id)).map((l) => {
      const s: ShopperSubscription = sub({
        id: l.id ?? newSubscriptionId(l.productId, l.variantId),
        ...(l.customer ? { customerName: l.customer.name, customerEmail: l.customer.email } : {}),
        ...(l.address ? { address: l.address } : {}),
        ...(l.paymentMethod ? { paymentMethod: l.paymentMethod } : {}),
        productId: l.productId, productName: l.productName, variantId: l.variantId, variantTitle: l.variantTitle, qty: l.qty,
        unitPrice: l.sub.unitPriceBefore, planId: l.sub.planId, planLabel: l.sub.planLabel, frequency: l.sub.frequency,
        discountPct: l.sub.discountPct, nextOrderDate: addInterval(today(), l.sub.frequency), deliveriesCompleted: 1,
        createdAt: new Date().toISOString(),
        activity: [{ at: new Date().toISOString(), actor: 'shopper', action: 'Subscribed', detail: l.orderNumber ? `First order ${l.orderNumber}` : 'First order placed at checkout' }],
      })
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
    log(s, 'Updated payment method', label)
    if (s.status === 'payment_issue') {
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
    s.cancelledAt = new Date().toISOString()
    s.cancelReason = reason
    s.nextOrderDate = ''
    s.followingOrderDate = undefined
    s.pausedDeliveriesLeft = 0
    log(s, 'Cancelled', reason, actor)
    track('subscription_cancelled', { subscription_id: id, reason: reason ?? null, actor, alternative_offered: alternativeOffered, deliveries_completed: s.deliveriesCompleted })
  }

  return {
    plans, assignments, subscriptions, blockSettings, selfService, reset,
    planById, activeSubscriberCount, productCountForPlan, isNameTaken, createPlan, updatePlan, setPlanStatus, deletePlan,
    assignmentFor, setAssignment, assignPlans, unassignPlan, activePlansFor, hasActivePlan, purchaseOptionFor, lineData,
    shopperSubscriptions, subscriptionById, changeAppliesFrom, createFromCheckout,
    skipNext, pause, resume, changeFrequency, changeQuantity, changeAddress, updatePaymentMethod, startCancel, cancel,
  }
})
