import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import { money, sum, parseDecimal } from '@/maropay/money'
import type { Money } from '@/maropay/money'
import type { Product, ProductVariant } from './useCommerce'
import type { SubscriptionLineData } from './useSellingPlans'

// A shopper's cart on a storefront, one per store. It lives for the browser tab
// (sessionStorage), like a guest cart, and keeps each line's price as it was added.
//
// Subscribe and save (useSellingPlans): a line can carry `subscription`, the
// handoff record Checkout reads. The same product bought once and on a
// subscription (or on another plan, frequency or variant) is a separate line —
// see `lineKey`. A subscription line's price is the discounted unit price at
// add-to-cart, a snapshot.

export interface CartLine {
  productId: number
  name: string
  sku: string
  /** Unit price as a decimal string, as added. */
  price: string
  qty: number
  /** ProductVariant.id, when the product has variants. */
  variantId?: number
  variantTitle?: string
  /** Set when the shopper chose a subscription option on the product page. */
  subscription?: SubscriptionLineData
}

const KEY = 'mp.storefront.cart.v1'
export const MAX_QTY = 99

/** What makes a line distinct: product, variant, and one-time vs plan + frequency. */
export function lineKey(line: Pick<CartLine, 'productId' | 'variantId' | 'subscription'>): string {
  const sub = line.subscription
  const purchase = sub ? `sub:${sub.planId}:${sub.frequency.count}${sub.frequency.unit}` : 'once'
  return `${line.productId}:${line.variantId ?? 0}:${purchase}`
}

function read(): Record<string, CartLine[]> {
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? '{}')
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, CartLine[]>) : {}
  } catch {
    return {}
  }
}

export function lineTotal(line: Pick<CartLine, 'price' | 'qty'>, currency: string): Money {
  const unit = parseDecimal(line.price, currency) ?? money(0, currency)
  return money(unit.amount * line.qty, currency)
}

export interface AddOptions {
  variant?: ProductVariant
  subscription?: SubscriptionLineData
  /** One-time unit price in the shopper's currency (catalogue prices are SEK). */
  unitPrice?: string
  /** Line name override ("Calm Blend Starter Kit"). */
  name?: string
}

export const useStorefrontCartStore = defineStore('storefrontCart', () => {
  const carts = ref<Record<string, CartLine[]>>(read())

  watch(carts, (value) => {
    try {
      sessionStorage.setItem(KEY, JSON.stringify(value))
    } catch {
      // Storage blocked: the cart still works for this page view.
    }
  }, { deep: true })

  function linesFor(channelId: string): CartLine[] {
    return carts.value[channelId] ?? []
  }

  /** `key` is a lineKey; a bare product id still works for one-time lines without a variant. */
  function find(channelId: string, key: string | number): CartLine | undefined {
    const k = typeof key === 'number' ? lineKey({ productId: key }) : key
    return linesFor(channelId).find((l) => lineKey(l) === k)
  }

  function add(channelId: string, product: Product, qty = 1, options: AddOptions = {}): void {
    const { variant, subscription } = options
    // A plan with a fixed quantity is sold as deliveries: one line = one delivery at its delivery price.
    const perDelivery = !!subscription?.deliveryPrice
    const candidate: CartLine = {
      productId: product.id,
      name: options.name ?? product.name,
      sku: variant?.sku || product.sku,
      price: subscription?.deliveryPrice ?? subscription?.unitPriceAfter ?? options.unitPrice ?? variant?.price ?? product.price,
      qty: perDelivery ? 1 : Math.min(MAX_QTY, qty),
      ...(variant ? { variantId: variant.id, variantTitle: variant.title } : {}),
      ...(subscription ? { subscription: structuredClone(subscription) } : {}),
    }
    const line = find(channelId, lineKey(candidate))
    if (line) line.qty = Math.min(MAX_QTY, line.qty + (perDelivery ? 1 : qty))
    else carts.value[channelId] = [...linesFor(channelId), candidate]
  }

  function setQty(channelId: string, key: string | number, qty: number): void {
    if (qty < 1) return remove(channelId, key)
    const line = find(channelId, key)
    if (line) line.qty = Math.min(MAX_QTY, Math.floor(qty))
  }

  function remove(channelId: string, key: string | number): void {
    const k = typeof key === 'number' ? lineKey({ productId: key }) : key
    carts.value[channelId] = linesFor(channelId).filter((l) => lineKey(l) !== k)
  }

  /**
   * A subscription line whose plan is no longer active becomes a one-time line at
   * the normal price (merging into an existing one-time line). Returns the names
   * of the lines it changed, for the cart's notice.
   */
  function dropInactivePlans(channelId: string, isActive: (planId: string) => boolean): string[] {
    const changed: string[] = []
    const next = new Map<string, CartLine>()
    for (const line of linesFor(channelId)) {
      let kept = line
      if (line.subscription && !isActive(line.subscription.planId)) {
        changed.push(line.variantTitle ? `${line.name} (${line.variantTitle})` : line.name)
        const { subscription, ...rest } = line
        kept = { ...rest, price: subscription.unitPriceBefore }
      }
      const same = next.get(lineKey(kept))
      if (same) same.qty = Math.min(MAX_QTY, same.qty + kept.qty)
      else next.set(lineKey(kept), { ...kept })
    }
    if (changed.length) carts.value[channelId] = [...next.values()]
    return changed
  }

  function clear(channelId: string): void {
    carts.value[channelId] = []
  }

  function count(channelId: string): number {
    return linesFor(channelId).reduce((n, l) => n + l.qty, 0)
  }

  function subtotal(channelId: string, currency: string): Money {
    return sum(linesFor(channelId).map((l) => lineTotal(l, currency)), currency)
  }

  /** Cart drawer: switch a one-time line to a subscription (or back) in place. */
  function setSubscription(channelId: string, key: string, subscription: SubscriptionLineData | undefined, oneTimePrice?: string): void {
    const line = find(channelId, key)
    if (!line) return
    const qty = line.qty
    remove(channelId, key)
    const next: CartLine = { ...line, subscription: subscription ? structuredClone(subscription) : undefined }
    if (subscription) {
      next.price = subscription.deliveryPrice ?? subscription.unitPriceAfter
      next.qty = subscription.deliveryPrice ? 1 : qty
    } else {
      next.price = oneTimePrice ?? line.subscription?.unitPriceBefore ?? line.price
      delete next.subscription
    }
    const same = find(channelId, lineKey(next))
    if (same) same.qty = Math.min(MAX_QTY, same.qty + next.qty)
    else carts.value[channelId] = [...linesFor(channelId), next]
  }

  return { carts, linesFor, add, setQty, remove, setSubscription, dropInactivePlans, clear, count, subtotal }
})
