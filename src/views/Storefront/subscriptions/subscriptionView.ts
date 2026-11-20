import type { Product } from '@/stores/useCommerce'
import type { Frequency, SelfServiceSettings, SellingPlan, ShopperSubscription, SubscriptionStatus } from '@/stores/useSellingPlans'
import { sameFrequency } from '@/stores/useSellingPlans'

// What the shopper's My subscriptions page shows for a subscription and which
// actions it offers. Pure, so the card and the action sheet agree.

export type SubscriptionAction = 'skip' | 'pause' | 'resume' | 'frequency' | 'quantity' | 'address' | 'payment' | 'cancel'

export const ENTRY_POINTS = ['menu', 'email', 'order_page', 'pdp'] as const

export function entryPointFrom(value: unknown): string {
  const v = Array.isArray(value) ? value[0] : value
  return typeof v === 'string' && (ENTRY_POINTS as readonly string[]).includes(v) ? v : 'direct'
}

export const STATUS_LABELS: Record<SubscriptionStatus, string> = {
  active: 'Active',
  paused: 'Paused',
  cancelled: 'Cancelled',
  payment_issue: 'Payment issue',
}

/** Unpublished or deleted: the shopper can only cancel. */
export function isAvailable(product: Product | undefined): boolean {
  return !!product && product.publishStatus === 'Published'
}

/**
 * The frequencies a shopper can switch to: the plan's own options, even when the
 * plan has been deactivated. A deleted plan leaves only the current frequency.
 */
export function frequencyOptions(sub: ShopperSubscription, plan: SellingPlan | undefined): Frequency[] {
  const options: Frequency[] = (plan?.options ?? []).map((f) => ({ count: f.count, unit: f.unit }))
  if (!options.some((f) => sameFrequency(f, sub.frequency))) options.unshift({ ...sub.frequency })
  return options
}

/** Actions in display order. Cancel is always offered (it is not a merchant setting). */
export function actionsFor(
  sub: ShopperSubscription,
  available: boolean,
  settings: SelfServiceSettings,
  freqOptions: Frequency[],
): SubscriptionAction[] {
  if (sub.status === 'cancelled') return []
  if (!available) return ['cancel']
  if (sub.status === 'payment_issue') return ['payment', 'address', 'cancel']
  const list: SubscriptionAction[] = []
  if (sub.status === 'paused') list.push('resume')
  if (sub.status === 'active' && settings.allowSkip) list.push('skip')
  if (sub.status === 'active' && settings.allowPause) list.push('pause')
  if (settings.allowFrequencyChange && freqOptions.length > 1) list.push('frequency')
  if (settings.allowQuantityChange) list.push('quantity')
  list.push('address', 'payment', 'cancel')
  return list
}

export const ACTION_LABELS: Record<SubscriptionAction, string> = {
  skip: 'Skip next delivery',
  pause: 'Pause',
  resume: 'Resume',
  frequency: 'Change frequency',
  quantity: 'Change quantity',
  address: 'Change delivery address',
  payment: 'Update payment method',
  cancel: 'Cancel subscription',
}

/** The one alternative offered while cancelling: skip, else pause, else none. */
export function cancelAlternative(sub: ShopperSubscription, settings: SelfServiceSettings): 'skip' | 'pause' | null {
  if (sub.status !== 'active') return null
  if (settings.allowSkip) return 'skip'
  if (settings.allowPause) return 'pause'
  return null
}

/** Stand-in card returned by Checkout and Billing's secure form. */
export const NEW_CARD = 'Visa •••• 1881'
