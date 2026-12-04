<script setup lang="ts">
import { computed, inject, nextTick, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { formatMoney, money, parseDecimal, sum } from '@/maropay/money'
import type { CheckoutLineItem } from '@/maropay/model'
import { isEmail } from '@/maropay/onboarding'
import { MAROPAY_STORE_ROUTE } from '@/maropay/readiness'
import { cardErrors, cardLabel, flowForMethod, payButtonText } from '@/maropay/storefront'
import type { CardInput, ShopperMethod } from '@/maropay/storefront'
import { useCommerceStore } from '@/stores/useCommerce'
import { useMaropayStore } from '@/stores/useMaropay'
import { DEMO_SHOPPER, addInterval, deliveredLabel, formatDate, frequencyLabel, newSubscriptionId, today, track, useSellingPlansStore } from '@/stores/useSellingPlans'
import type { ShopperSubscription } from '@/stores/useSellingPlans'
import { MAX_QTY, lineTotal, useStorefrontCartStore } from '@/stores/useStorefrontCart'
import { COUNTRIES as SHIP_COUNTRIES, fromBase } from '@/stores/subscriptions/currency'
import { useSubscriptionOpsStore } from '@/stores/useSubscriptionOps'
import StorefrontAnchor from './StorefrontAnchor.vue'
import StorefrontCardFields from './StorefrontCardFields.vue'
import StorefrontCheckoutSheet from './StorefrontCheckoutSheet.vue'
import StorefrontExpressButtons from './StorefrontExpressButtons.vue'
import StorefrontPayButton from './StorefrontPayButton.vue'
import StorefrontPaymentOptions from './StorefrontPaymentOptions.vue'
import StorefrontReceipt from './StorefrontReceipt.vue'
import { STOREFRONT } from './storefrontContext'
import { CATEGORY_ICONS, productHandle } from './storefrontCatalog'
import { signIn, signOut, signedIn } from './shopperSession'

// The store's checkout (/checkout). One page in the real checkout's order —
// express buttons, then Contact, Delivery and Payment — beside the order summary.
// Payment follows the store's Maropay setup (Store › Payments): the methods in the
// merchant's order with the default chosen, cards offered as Maropay, the pay
// button's words, and express buttons when they're on. Each payment runs through
// Maropay like a real one and lands as an order in Commerce and a payment in
// Maropay Transactions. `?session=` keeps the outcome across a reload.

const route = useRoute()
const router = useRouter()
const storefront = inject(STOREFRONT)!
const maropay = useMaropayStore()
const commerce = useCommerceStore()
const cart = useStorefrontCartStore()
const sellingPlans = useSellingPlansStore()
const ops = useSubscriptionOpsStore()

const channelId = computed(() => storefront.channel.value.id)
const accountId = computed(() => String(route.params.accountId ?? '2000290'))
const currency = computed(() => storefront.currency.value)
const storeName = computed(() => storefront.chrome.value.wordmark)

function query(key: string): string | null {
  const value = route.query[key]
  return typeof value === 'string' ? value : null
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

// ── What's being bought ─────────────────────────────────────────────
// Express "buy now" on a product page buys that item alone; otherwise the cart.

const buyNow = computed(() => {
  const product = commerce.products.find((p) => p.id === Number(query('buy')) && p.publishStatus === 'Published')
  if (!product) return null
  // The size picked on the product page: its own price and name.
  const variant = product.detail?.hasVariants ? product.detail.variantsList.find((v) => v.id === Number(query('variant'))) : undefined
  return {
    product,
    name: variant ? `${product.name} (${variant.title})` : product.name,
    price: fromBase(variant?.price || product.price, currency.value),
    qty: Math.min(MAX_QTY, Math.max(1, Math.floor(Number(query('qty')) || 1))),
  }
})

const cartLines = computed(() => (buyNow.value ? [] : cart.linesFor(channelId.value)))
const lineItems = computed<CheckoutLineItem[]>(() => (buyNow.value
  ? [{ product: buyNow.value.name, sku: buyNow.value.product.sku, qty: buyNow.value.qty, price: buyNow.value.price }]
  : cartLines.value.map((l): CheckoutLineItem => ({
    product: l.variantTitle ? `${l.name} (${l.variantTitle})` : l.name, sku: l.sku, qty: l.qty, price: l.price,
    ...(l.subscription ? {
      subscription: {
        subscriptionId: '', productId: l.productId, productName: l.name, variantId: l.variantId, variantTitle: l.variantTitle,
        planId: l.subscription.planId, planLabel: l.subscription.planLabel, frequency: { ...l.subscription.frequency },
        discountPct: l.subscription.discountPct, unitPriceBefore: l.subscription.unitPriceBefore, unitPriceAfter: l.subscription.unitPriceAfter,
        sequence: 1,
        baseUnitPrice: l.subscription.baseUnitPrice, quantityPerDelivery: l.subscription.quantityPerDelivery,
        firstBox: l.subscription.firstBox, renewsAs: l.subscription.renewsAs,
      },
    } : {}),
  }))))

// ── Subscribe and save handoff ──────────────────────────────────────
// Each subscription line carries its record into the order. The subscription id
// is fixed when the shopper pays, so the order in Commerce, the receipt and My
// subscriptions all point at the same subscription. Creating the subscriptions
// from the session's lines (this stands in for Checkout and Billing) is
// idempotent, so a reload of the receipt doesn't create them twice.
const createdSubs = ref<ShopperSubscription[]>([])

function createSubscriptions(): void {
  const s = session.value
  if (!s) return
  const lines = s.lineItems.filter((l) => l.subscription?.subscriptionId)
  if (!lines.length) return
  sellingPlans.createFromCheckout(lines.map((l) => {
    const sub = l.subscription!
    return {
      id: sub.subscriptionId, productId: sub.productId, productName: sub.productName, variantId: sub.variantId, variantTitle: sub.variantTitle, qty: l.qty,
      sub: { purchaseType: 'subscription', planId: sub.planId, planLabel: sub.planLabel, frequency: sub.frequency, discountPct: sub.discountPct, unitPriceBefore: sub.unitPriceBefore, unitPriceAfter: sub.unitPriceAfter,
        baseUnitPrice: sub.baseUnitPrice, quantityPerDelivery: sub.quantityPerDelivery, firstBox: sub.firstBox, renewsAs: sub.renewsAs },
      customer: s.customer, address: addressLine.value, paymentMethod: s.cardLabel ?? s.methodLabel, orderNumber: s.order?.orderNumber,
      currency: currency.value, country: countryCode.value,
    }
  }))
  createdSubs.value = lines.map((l) => sellingPlans.subscriptionById(l.subscription!.subscriptionId)).filter((x): x is ShopperSubscription => !!x)
}

/** The lines as they go to Maropay: each subscription line gets its subscription id. */
function linesForOrder(): CheckoutLineItem[] {
  return lineItems.value.map((l) => (l.subscription
    ? { ...l, subscription: { ...l.subscription, subscriptionId: newSubscriptionId(l.subscription.productId, l.subscription.variantId) } }
    : l))
}

// ── The payment under way (persisted, so a reload resumes it) ──────

const session = computed(() => {
  const id = query('session')
  return id ? maropay.state.sessions.find((s) => s.id === id && s.channelId === channelId.value) ?? null : null
})
const payment = computed(() => (session.value?.paymentId ? maropay.paymentById(session.value.paymentId) ?? null : null))
const done = computed(() => session.value?.state === 'complete' || session.value?.state === 'processing')

/** After the order is placed the summary shows what was bought, not the (now empty) cart. */
const shownLines = computed(() => (done.value && session.value ? session.value.lineItems : lineItems.value))
const total = computed(() => sum(shownLines.value.map((l) => lineTotal(l, currency.value)), currency.value))
const itemCount = computed(() => shownLines.value.reduce((n, l) => n + l.qty, 0))
const offer = computed(() => storefront.offerFor(total.value))

/** Subscription lines in the summary (before and after the order is placed). */
const hasSubs = computed(() => shownLines.value.some((l) => l.subscription))
const subLabels = computed(() => shownLines.value.map((l) => (l.subscription ? `${l.subscription.planLabel} · ${deliveredLabel(l.subscription.frequency)}` : null)))

/** What repeats after today: each subscription's price per delivery and its next order date. */
const recurring = computed(() => shownLines.value.filter((l) => l.subscription).map((l) => {
  const sub = l.subscription!
  const unit = parseDecimal(sub.unitPriceAfter, currency.value) ?? money(0, currency.value)
  // A renewal can differ from the first order (renewal rules: the can, then refills).
  const qpd = sub.quantityPerDelivery ?? 1
  const renewal = ops.renewalMoneyFor(sub.productId, sub.variantId, sub.planId, sub.discountPct, qpd > 1 ? qpd : l.qty, currency.value)
  // Shipping is charged on recurring orders (live rate, else the zone rate), in the shopper's currency.
  const shipSek = ops.shippingSek(countryCode.value, renewal.items)
  return {
    key: `${sub.productId}-${sub.variantId ?? 0}-${sub.planId}`,
    name: l.product,
    qty: l.qty,
    every: frequencyLabel(sub.frequency),
    next: formatDate(addInterval(today(), sub.frequency)),
    amount: sub.baseUnitPrice ? formatMoney(renewal.money) : formatMoney(money(unit.amount * l.qty, currency.value)),
    renewsAs: sub.renewsAs ?? '',
    shipping: formatMoney(parseDecimal(fromBase(shipSek, currency.value), currency.value) ?? money(0, currency.value)),
    shippingLabel: ops.shippingLabel(countryCode.value),
  }
}))

/** How much the subscription discount takes off this order. */
const savings = computed(() => sum(shownLines.value.filter((l) => l.subscription).map((l) => {
  const sub = l.subscription!
  const before = parseDecimal(sub.unitPriceBefore, currency.value) ?? money(0, currency.value)
  // A delivery line (fixed quantity, one line per delivery) is priced per delivery, not per item.
  const perDelivery = (sub.quantityPerDelivery ?? 1) > 1 && l.price !== sub.unitPriceAfter
  const units = perDelivery ? sub.quantityPerDelivery! * l.qty : l.qty
  const paid = lineTotal(l, currency.value)
  return money(Math.max(0, before.amount * units - paid.amount), currency.value)
}), currency.value))

function iconFor(line: CheckoutLineItem): string {
  const category = commerce.products.find((p) => p.sku === line.sku)?.category
  return (category && CATEGORY_ICONS[category]) || 'package'
}

const editHref = computed(() => (buyNow.value ? `/products/${productHandle(buyNow.value.product)}` : '/cart-page'))

// ── Form ─────────────────────────────────────────────────────────────
// A sample shopper is filled in so a test payment is one press away.

const contact = reactive({ email: 'ava.brown@example.com', news: false, createAccount: false })
const delivery = ref<'ship' | 'pickup'>('ship')
const address = reactive({ firstName: 'Elsa', lastName: 'Lindqvist', address1: 'Storgatan 12', city: 'Stockholm', region: '', postcode: '114 51', country: 'Sweden' })
// The pilot merchant ships to all countries; the demo lists the ones with a shipping zone.
const COUNTRIES = SHIP_COUNTRIES.map((c) => c.name)
/** The delivery country's ISO code: picks the shipping zone for recurring orders. */
const countryCode = computed(() => SHIP_COUNTRIES.find((c) => c.name === address.country)?.code ?? 'SE')
// Shopping in another currency: start from a country that uses it (EUR → Germany).
watch(() => storefront.currency.value, (cur) => {
  const current = SHIP_COUNTRIES.find((c) => c.name === address.country)
  if (current?.currency === cur) return
  const match = SHIP_COUNTRIES.find((c) => c.currency === cur)
  if (match) address.country = match.name
}, { immediate: true })
const card = ref<CardInput>({ number: '4242 4242 4242 4242', expiry: '12 / 30', cvc: '123' })

// Signed in: the shopper's own email and saved addresses. A guest with a
// subscription line must sign in or create an account (PRD open question with
// Checkout; modelled as required here).
const savedAddress = ref<string>(DEMO_SHOPPER.addresses[0]!)
function fillAddress(line: string): void {
  const [street = '', city = '', regionZip = ''] = line.split(', ').length > 3
    ? [line.split(', ').slice(0, 2).join(', '), ...line.split(', ').slice(2)]
    : line.split(', ')
  const [region = '', postcode = ''] = regionZip.split(' ')
  // The pilot merchant demo: the saved address's country follows the shopper's currency (SEK → Sweden, EUR → Germany).
  Object.assign(address, { address1: street, city, region, postcode, country: SHIP_COUNTRIES.find((c) => c.currency === storefront.currency.value)?.name ?? 'Sweden' })
}
watch(signedIn, (isIn) => {
  if (!isIn) return
  const [first = '', last = ''] = DEMO_SHOPPER.name.split(' ')
  contact.email = DEMO_SHOPPER.email
  contact.createAccount = false
  Object.assign(address, { firstName: first, lastName: last })
  savedAddress.value = DEMO_SHOPPER.addresses[0]!
  fillAddress(savedAddress.value)
}, { immediate: true })
watch(savedAddress, (line) => {
  if (line === 'new') Object.assign(address, { address1: '', city: '', region: '', postcode: '' })
  else fillAddress(line)
})
const addressLine = computed(() => [address.address1, address.city, `${address.region} ${address.postcode}`.trim()].filter(Boolean).join(', '))

/** Agreement to the recurring charge, required before paying for a subscription. */
const consent = ref(false)
const termsHref = computed(() => sellingPlans.blockSettings.termsUrl || '/policies/subscription-terms')

/** Every provider's methods, in the store's lineup order — Maropay's beside the merchant's own and the manual ones. */
const options = computed<ShopperMethod[]>(() => offer.value.methods.filter(canRecur))

/**
 * With a subscription line, only methods that can be charged again without the
 * shopper: cards, wallets (tokenised) and direct debits. Buy now pay later and
 * manual methods drop out, and the page says so.
 */
function canRecur(m: ShopperMethod): boolean {
  return !hasSubs.value || m.category === 'cards' || m.category === 'wallets' || m.category === 'local'
}
const notForSubs = computed(() => (hasSubs.value ? offer.value.methods.filter((m) => !canRecur(m)).map((m) => m.label) : []))
const expressMethods = computed(() => offer.value.express.filter(canRecur))

const methodId = ref<string | null>(null)
watch(() => options.value.map((m) => m.id).join(), () => {
  if (!options.value.some((m) => m.id === methodId.value)) methodId.value = offer.value.defaultMethodId ?? options.value[0]?.id ?? null
}, { immediate: true })
const method = computed<ShopperMethod | null>(() => options.value.find((m) => m.id === methodId.value) ?? null)
const isCard = computed(() => method.value?.category === 'cards')

const attempted = ref(false)
const errors = computed<Record<string, string>>(() => {
  const e: Record<string, string> = {}
  if (!isEmail(contact.email)) e.email = 'Enter an email address like name@example.com.'
  if (hasSubs.value && !signedIn.value && !contact.createAccount) e.account = 'Sign in, or tick Create an account, to start a subscription.'
  if (hasSubs.value && !consent.value) e.consent = 'Tick the box to agree to the recurring charge.'
  if (!address.firstName.trim()) e.firstName = 'Enter a first name.'
  if (!address.lastName.trim()) e.lastName = 'Enter a last name.'
  if (delivery.value === 'ship') {
    if (!address.address1.trim()) e.address1 = 'Enter a street address.'
    if (!address.city.trim()) e.city = 'Enter a city.'
    if (!address.postcode.trim()) e.postcode = 'Enter a postcode or ZIP code.'
  }
  if (isCard.value) {
    for (const [key, message] of Object.entries(cardErrors(card.value, Date.now()))) e[`card.${key}`] = message
  }
  return e
})
function errorFor(key: string): string | null {
  return attempted.value ? errors.value[key] ?? null : null
}

const shipTo = computed(() => (delivery.value === 'pickup' ? 'Collect in store' : `${address.address1}, ${address.city}`))
const customer = computed(() => ({ name: `${address.firstName} ${address.lastName}`.trim(), email: contact.email.trim() }))

// ── Paying ───────────────────────────────────────────────────────────

const busy = ref(false)
const problem = ref<string | null>(null)
/** Apple Pay / Google Pay sheet, before the payment starts. */
const walletId = ref<string | null>(null)

const payButton = ref<InstanceType<typeof StorefrontPayButton> | null>(null)
const receipt = ref<InstanceType<typeof StorefrontReceipt> | null>(null)

const failure = computed(() => {
  if (session.value?.state !== 'failed') return null
  const label = labelFor(session.value.methodId)
  switch (payment.value?.failure?.code) {
    case 'card_declined': return 'Your card was declined, so nothing was taken. Try another card or another way to pay.'
    case 'authentication_abandoned': return 'You didn’t finish confirming with your bank, so nothing was taken. Try again when you’re ready.'
    case 'redirect_abandoned': return `You didn’t finish on ${label}, so nothing was taken. Try again or choose another way to pay.`
    default: return payment.value?.failure?.message ?? 'The payment didn’t go through, so nothing was taken.'
  }
})
const message = computed(() => problem.value ?? failure.value)

function labelFor(id: string): string {
  return offer.value.methods.find((m) => m.id === id)?.label ?? maropay.methods.find((m) => m.id === id)?.label ?? 'the payment page'
}

const sheet = computed(() => {
  if (session.value?.state === 'requires_action') return 'authenticate' as const
  if (session.value?.state === 'redirected') return 'redirect' as const
  return walletId.value ? ('wallet' as const) : null
})
const sheetMethod = computed(() => {
  const id = sheet.value === 'wallet' ? walletId.value! : session.value?.methodId ?? ''
  return { id, label: labelFor(id) }
})
const sheetInstalment = computed(() => (sheetMethod.value.id === 'affirm' ? offer.value.monthly.amount : offer.value.payIn4.amount))

async function focusFirstError(): Promise<void> {
  await nextTick()
  document.querySelector<HTMLElement>('.sf-co [aria-invalid="true"]')?.focus()
}

async function submit(): Promise<void> {
  if (busy.value) return
  attempted.value = true
  problem.value = null
  if (Object.keys(errors.value).length) return void focusFirstError()
  const chosen = method.value
  if (!chosen) return
  if (chosen.category === 'wallets' && !chosen.redirects) walletId.value = chosen.id
  else await pay(chosen)
}

/** Express buttons skip the form: the wallet or PayPal supplies the shopper's details. */
async function express(id: string): Promise<void> {
  if (busy.value) return
  const chosen = expressMethods.value.find((m) => m.id === id)
  if (!chosen) return
  problem.value = null
  // Express skips the form, but not the account and the agreement to recurring charges.
  if (hasSubs.value && (errors.value.account || errors.value.consent)) {
    attempted.value = true
    return void focusFirstError()
  }
  if (chosen.redirects) await pay(chosen)
  else walletId.value = chosen.id
}

async function pay(chosen: ShopperMethod): Promise<void> {
  busy.value = true
  await delay(700)
  const started = maropay.startCheckout({
    channelId: channelId.value,
    methodId: chosen.id,
    flow: flowForMethod(chosen, card.value.number),
    amount: total.value,
    customer: customer.value,
    lineItems: linesForOrder(),
    cardLabel: chosen.category === 'cards' ? cardLabel(card.value.number) : null,
  })
  if (!started.ok) {
    busy.value = false
    problem.value = started.error.message
    return refocusPay()
  }
  const { express: _express, ...rest } = route.query
  await router.replace({ query: { ...rest, session: started.value.id } })
  const step = maropay.confirmCheckout(started.value.id)
  busy.value = false
  if (!step.ok) problem.value = step.error.message
  await refocusPay()
}

/** Pay was disabled while busy, which drops focus; give it back when the shopper stays on the form. */
async function refocusPay(): Promise<void> {
  await nextTick()
  if (!done.value && !sheet.value) payButton.value?.focus()
}

async function confirmSheet(): Promise<void> {
  if (sheet.value === 'wallet') {
    const chosen = offer.value.methods.find((m) => m.id === walletId.value)
    walletId.value = null
    if (chosen) await pay(chosen)
    return
  }
  if (!session.value) return
  busy.value = true
  await delay(600)
  const step = maropay.completeCheckoutAction(session.value.id, 'completed')
  busy.value = false
  if (!step.ok) problem.value = step.error.message
}

function cancelSheet(): void {
  if (busy.value) return
  if (sheet.value === 'wallet') walletId.value = null
  else if (session.value) maropay.completeCheckoutAction(session.value.id, 'abandoned')
}

watch(sheet, async (now, before) => {
  if (now || !before) return
  await nextTick()
  if (done.value) receipt.value?.focus()
  else payButton.value?.focus()
})

watch(done, async (isDone) => {
  if (!isDone) return
  createSubscriptions()
  if (!buyNow.value) cart.clear(channelId.value)
  await nextTick()
  receipt.value?.focus()
}, { immediate: true })

onMounted(() => {
  if (!done.value && lineItems.value.length) {
    track('checkout_started', { item_count: itemCount.value, subscription_line_count: cartLines.value.filter((l) => l.subscription).length })
  }
  const id = query('express')
  if (id && !session.value) void express(id)
})

// ── After the order ──────────────────────────────────────────────────

/** A manual method's instructions, from the offer the shopper paid through. */
const instructions = computed(() => (session.value ? offer.value.methods.find((m) => m.id === session.value!.methodId)?.instructions ?? null : null))
const adminLinks = computed(() => {
  const s = session.value
  if (!s?.order || !payment.value) return null
  return {
    order: router.resolve({ name: 'OrderDetail', params: { accountId: accountId.value, orderId: String(s.order.id) } }).href,
    payment: router.resolve({ name: 'MaropayPaymentDetail', params: { accountId: accountId.value, paymentId: payment.value.id } }).href,
  }
})
// Switching a store on is a Maropay job: the store's page there links on to the store editor.
const storePaymentsHref = computed(() => router.resolve({ name: MAROPAY_STORE_ROUTE, params: { accountId: accountId.value, channelId: channelId.value } }).href)
</script>

<template>
  <div class="sf-co">
    <!-- ── Order placed ─────────────────────────────────────────── -->
    <section v-if="done && session" class="sf-co__done" aria-labelledby="sf-co-done">
      <StorefrontReceipt
        ref="receipt"
        :session="session"
        :payment="payment"
        :instructions="instructions"
        :store-name="storefront.chrome.value.wordmark"
        :home-href="storefront.link('/')"
        :subscriptions="createdSubs"
        :account-created-for="createdSubs.length && !signedIn && contact.createAccount ? contact.email : null"
      />
      <p v-if="adminLinks" class="sf-co__demo">
        <strong>Prototype</strong> — what the merchant sees:
        <a :href="adminLinks.order" target="_blank" rel="noopener">the order in Commerce</a> ·
        <a :href="adminLinks.payment" target="_blank" rel="noopener">the payment in Maropay</a>
      </p>
    </section>

    <!-- ── Nothing to buy ───────────────────────────────────────── -->
    <section v-else-if="!lineItems.length" class="sf-co__empty">
      <h1 class="sf-page-title">Your Shopping Cart is Empty!</h1>
      <StorefrontAnchor href="/" class="sf-button">Start Shopping!</StorefrontAnchor>
    </section>

    <!-- ── Checkout ─────────────────────────────────────────────── -->
    <template v-else>
      <h1 class="sr-only">Checkout</h1>
      <div class="sf-co__layout">
        <form class="sf-co__form" novalidate @submit.prevent="submit">
          <section v-if="expressMethods.length" class="sf-co__express" aria-labelledby="sf-co-express">
            <h2 id="sf-co-express" class="sf-co__express-title">Express checkout</h2>
            <StorefrontExpressButtons :methods="expressMethods" :disabled="busy" @pick="express" />
            <p class="sf-or">OR</p>
          </section>

          <section class="sf-co__step" aria-labelledby="sf-co-contact">
            <h2 id="sf-co-contact" class="sf-co__step-title"><span class="sf-co__num" aria-hidden="true">1</span> Contact</h2>
            <div v-if="signedIn" class="sf-co__account">
              <v-icon size="20" aria-hidden="true">user-round</v-icon>
              <span class="sf-co__account-who"><strong>{{ DEMO_SHOPPER.name }}</strong><span class="sf-muted">{{ DEMO_SHOPPER.email }}</span></span>
              <button type="button" class="sf-co__textbtn" @click="signOut">Sign out</button>
            </div>
            <template v-else>
              <div v-if="hasSubs" id="sf-co-account" class="sf-co__gate" :class="{ 'is-invalid': !!errorFor('account') }" tabindex="-1" :aria-invalid="!!errorFor('account')">
                <v-icon size="20" aria-hidden="true">repeat</v-icon>
                <div>
                  <p class="sf-co__gate-title">Subscriptions need an account</p>
                  <p class="sf-muted">So you can skip, pause or cancel deliveries later. Sign in, or create an account with the email below.</p>
                  <button type="button" class="sf-button sf-button--secondary sf-co__gate-btn" @click="signIn">Sign in</button>
                  <span class="sf-muted sf-co__gate-demo">Prototype: signs in as {{ DEMO_SHOPPER.name }}</span>
                </div>
              </div>
              <div class="sf-field">
                <label for="sf-co-email">Email</label>
                <input id="sf-co-email" v-model="contact.email" class="sf-input" type="email" autocomplete="email" :aria-invalid="!!errorFor('email')" :aria-describedby="errorFor('email') ? 'sf-co-email-err' : undefined">
                <span v-if="errorFor('email')" id="sf-co-email-err" class="sf-field__error">{{ errorFor('email') }}</span>
              </div>
              <label v-if="hasSubs" class="sf-co__check">
                <input v-model="contact.createAccount" type="checkbox" :aria-describedby="errorFor('account') ? 'sf-co-account-err' : undefined">
                Create an account with this email
              </label>
              <span v-if="errorFor('account')" id="sf-co-account-err" class="sf-field__error">{{ errorFor('account') }}</span>
            </template>
            <label class="sf-co__check">
              <input v-model="contact.news" type="checkbox">
              Email me news and offers
            </label>
          </section>

          <section class="sf-co__step" aria-labelledby="sf-co-delivery">
            <h2 id="sf-co-delivery" class="sf-co__step-title"><span class="sf-co__num" aria-hidden="true">2</span> Delivery</h2>
            <div class="sf-co__choices" role="radiogroup" aria-label="Delivery">
              <label class="sf-co__choice" :class="{ 'is-selected': delivery === 'ship' }">
                <input v-model="delivery" type="radio" name="sf-co-delivery" value="ship">
                <v-icon size="20">truck</v-icon>
                <span><strong>Home delivery</strong><span class="sf-muted">3–5 business days · Free</span></span>
              </label>
              <label class="sf-co__choice" :class="{ 'is-selected': delivery === 'pickup' }">
                <input v-model="delivery" type="radio" name="sf-co-delivery" value="pickup">
                <v-icon size="20">store</v-icon>
                <span><strong>Click &amp; collect</strong><span class="sf-muted">Collect from the store · Free</span></span>
              </label>
            </div>
            <label v-if="signedIn && delivery === 'ship'" class="sf-field sf-co__saved">
              Saved addresses
              <select v-model="savedAddress" class="sf-input">
                <option v-for="a in DEMO_SHOPPER.addresses" :key="a" :value="a">{{ a }}</option>
                <option value="new">Use a new address</option>
              </select>
            </label>
            <p v-if="hasSubs && delivery === 'ship'" class="sf-co__note sf-muted"><v-icon size="14">repeat</v-icon> Future deliveries go to this address too. You can change it in My subscriptions.</p>
            <div class="sf-co__grid">
              <div class="sf-field">
                <label for="sf-co-first">First name</label>
                <input id="sf-co-first" v-model="address.firstName" class="sf-input" autocomplete="given-name" :aria-invalid="!!errorFor('firstName')" :aria-describedby="errorFor('firstName') ? 'sf-co-first-err' : undefined">
                <span v-if="errorFor('firstName')" id="sf-co-first-err" class="sf-field__error">{{ errorFor('firstName') }}</span>
              </div>
              <div class="sf-field">
                <label for="sf-co-last">Last name</label>
                <input id="sf-co-last" v-model="address.lastName" class="sf-input" autocomplete="family-name" :aria-invalid="!!errorFor('lastName')" :aria-describedby="errorFor('lastName') ? 'sf-co-last-err' : undefined">
                <span v-if="errorFor('lastName')" id="sf-co-last-err" class="sf-field__error">{{ errorFor('lastName') }}</span>
              </div>
              <template v-if="delivery === 'ship'">
                <label class="sf-field sf-co__full">
                  Country
                  <select v-model="address.country" class="sf-input" autocomplete="country-name">
                    <option v-for="country in COUNTRIES" :key="country">{{ country }}</option>
                  </select>
                </label>
                <div class="sf-field sf-co__full">
                  <label for="sf-co-addr">Address</label>
                  <input id="sf-co-addr" v-model="address.address1" class="sf-input" autocomplete="address-line1" :aria-invalid="!!errorFor('address1')" :aria-describedby="errorFor('address1') ? 'sf-co-addr-err' : undefined">
                  <span v-if="errorFor('address1')" id="sf-co-addr-err" class="sf-field__error">{{ errorFor('address1') }}</span>
                </div>
                <div class="sf-field">
                  <label for="sf-co-city">City</label>
                  <input id="sf-co-city" v-model="address.city" class="sf-input" autocomplete="address-level2" :aria-invalid="!!errorFor('city')" :aria-describedby="errorFor('city') ? 'sf-co-city-err' : undefined">
                  <span v-if="errorFor('city')" id="sf-co-city-err" class="sf-field__error">{{ errorFor('city') }}</span>
                </div>
                <div class="sf-co__pair">
                  <label class="sf-field">
                    State
                    <input v-model="address.region" class="sf-input" autocomplete="address-level1">
                  </label>
                  <div class="sf-field">
                    <label for="sf-co-post">Postcode</label>
                    <input id="sf-co-post" v-model="address.postcode" class="sf-input" autocomplete="postal-code" :aria-invalid="!!errorFor('postcode')" :aria-describedby="errorFor('postcode') ? 'sf-co-post-err' : undefined">
                    <span v-if="errorFor('postcode')" id="sf-co-post-err" class="sf-field__error">{{ errorFor('postcode') }}</span>
                  </div>
                </div>
              </template>
            </div>
          </section>

          <fieldset class="sf-co__step sf-co__payment">
            <legend class="sf-co__step-title"><span class="sf-co__num" aria-hidden="true">3</span> Payment</legend>
            <p class="sf-co__note sf-muted"><v-icon size="14">lock</v-icon> All payments are secure and encrypted.</p>

            <StorefrontPaymentOptions v-if="options.length" v-model:method-id="methodId" :options="options" :pay-button="offer.payButton" :total="total" name="sf-co-method">
              <template #card>
                <StorefrontCardFields
                  v-model:card="card"
                  id-prefix="sf-co"
                  :errors="{ number: errorFor('card.number'), expiry: errorFor('card.expiry'), cvc: errorFor('card.cvc') }"
                  test-cards
                />
              </template>
            </StorefrontPaymentOptions>
            <p v-if="hasSubs && options.length" class="sf-co__note sf-muted sf-co__recur-note">
              <v-icon size="14">repeat</v-icon>
              <span>
                We save this payment method securely to charge your future deliveries.
                <template v-if="notForSubs.length">{{ notForSubs.join(', ') }} can’t be used for subscriptions.</template>
              </span>
            </p>
            <!-- No provider at all: nothing to choose, nothing to press. -->
            <div v-else class="sf-co__none">
              <p><strong>{{ storeName }} isn’t taking online payments yet.</strong></p>
              <p class="sf-muted sf-co__none-note">
                Prototype: connect a provider or activate Maropay on the store’s
                <a :href="storePaymentsHref" target="_blank" rel="noopener">Payments page</a> and this checkout follows.
              </p>
            </div>
          </fieldset>

          <div v-if="hasSubs && options.length" class="sf-co__consent" :class="{ 'is-invalid': !!errorFor('consent') }">
            <label class="sf-co__check sf-co__consent-check">
              <input id="sf-co-consent" v-model="consent" type="checkbox" :aria-invalid="!!errorFor('consent')" aria-describedby="sf-co-consent-text">
              <span id="sf-co-consent-text">
                I agree that {{ storeName }} will charge my payment method automatically for
                {{ recurring.length === 1 ? 'my subscription' : `my ${recurring.length} subscriptions` }}, at the price and frequency in the order summary, until I cancel.
                I can skip, pause or cancel any time in My subscriptions.
              </span>
            </label>
            <StorefrontAnchor :href="termsHref" class="sf-co__terms">Subscription terms</StorefrontAnchor>
            <span v-if="errorFor('consent')" class="sf-field__error">{{ errorFor('consent') }}</span>
          </div>

          <div v-if="message" class="sf-co__alert" role="alert">
            <v-icon size="18">circle-alert</v-icon>
            <span>{{ message }}</span>
          </div>

          <StorefrontPayButton
            v-if="options.length"
            ref="payButton"
            :label="busy ? 'Processing…' : payButtonText(method, offer.payButton, total)"
            :busy="busy"
            :secured="method?.providerId === 'maropay'"
          />
          <p class="sr-only" role="status">{{ busy ? 'Processing your payment' : '' }}</p>
        </form>

        <aside class="sf-co__summary" aria-labelledby="sf-co-summary">
          <div class="sf-co__summary-head">
            <h2 id="sf-co-summary" class="sf-co__summary-title">Order summary</h2>
            <StorefrontAnchor :href="editHref" class="sf-co__edit">{{ buyNow ? 'Edit' : 'Edit cart' }}</StorefrontAnchor>
          </div>
          <ul class="sf-co__lines">
            <li v-for="(line, index) in shownLines" :key="`${line.sku}-${index}`">
              <span class="sf-co__thumb" aria-hidden="true">
                <v-icon size="22">{{ iconFor(line) }}</v-icon>
                <span class="sf-co__qty">{{ line.qty }}</span>
              </span>
              <span class="sf-co__line-name">
                {{ line.product }}<span class="sr-only">, quantity {{ line.qty }}</span>
                <span v-if="subLabels[index]" class="sf-co__line-sub"><v-icon size="12" aria-hidden="true">repeat</v-icon> {{ subLabels[index] }}</span>
                <span v-if="line.subscription?.firstBox && (line.subscription?.quantityPerDelivery ?? 1) > 1" class="sf-co__line-sub">First box: {{ line.subscription.firstBox }}</span>
              </span>
              <span>{{ formatMoney(lineTotal(line, currency)) }}</span>
            </li>
          </ul>
          <dl class="sf-co__sums">
            <div><dt>Subtotal · {{ itemCount }} {{ itemCount === 1 ? 'item' : 'items' }}</dt><dd>{{ formatMoney(total) }}</dd></div>
            <div v-if="savings.amount > 0" class="sf-co__saving"><dt>Subscription savings</dt><dd>−{{ formatMoney(savings) }}</dd></div>
            <div><dt>Shipping</dt><dd>Free</dd></div>
            <div class="sf-co__grand"><dt>{{ recurring.length ? 'Due today' : 'Total' }}</dt><dd><span class="sf-muted sf-co__currency">{{ currency }}</span> {{ formatMoney(total) }}</dd></div>
          </dl>
          <section v-if="recurring.length" class="sf-co__recurring" aria-labelledby="sf-co-recurring">
            <h3 id="sf-co-recurring" class="sf-co__recurring-title"><v-icon size="16" aria-hidden="true">repeat</v-icon> Then, on repeat</h3>
            <ul>
              <li v-for="r in recurring" :key="r.key">
                <span class="sf-co__recurring-what">
                  <span>{{ r.name }}<template v-if="r.qty > 1"> × {{ r.qty }}</template></span>
                  <span class="sf-muted">{{ r.every.replace(/^e/, 'E') }} · next {{ r.next }}</span>
                  <span v-if="r.renewsAs" class="sf-co__renews"><strong>Renews as:</strong> {{ r.renewsAs }}</span>
                  <span class="sf-muted">+ {{ r.shipping }} shipping per order ({{ r.shippingLabel }})</span>
                </span>
                <span class="sf-co__recurring-amount">{{ r.amount }}</span>
              </li>
            </ul>
            <p class="sf-muted sf-co__recurring-note">Includes your subscription discount. Prices include VAT. Charged in {{ currency }}. Skip or pause any time; cancel after any minimum period.</p>
          </section>
        </aside>
      </div>
    </template>

    <StorefrontCheckoutSheet
      v-if="sheet"
      :kind="sheet"
      :method="sheetMethod"
      :store-name="storeName"
      :total="total"
      :email="customer.email"
      :ship-to="shipTo"
      :instalment="sheetInstalment"
      :busy="busy"
      @confirm="confirmSheet"
      @cancel="cancelSheet"
    />
  </div>
</template>

<style scoped src="./storefront-controls.css"></style>
<style scoped>
/* P4-8 — out of system on purpose: see StorefrontLayout.vue. */
.sf-co {
  max-width: 1100px;
  margin: 0 auto;
  padding: 8px 24px 0;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}

.sf-co__layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 400px;
  gap: 48px;
  align-items: start;
}

.sf-co__form {
  display: flex;
  flex-direction: column;
  gap: 32px;
  min-width: 0;
}

.sf-co__express {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.sf-co__express-title {
  margin: 0;
  text-align: center;
  font-size: 16px;
  font-weight: 600;
}

.sf-co__step {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

.sf-co__step-title {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0;
  padding: 0;
  font-size: 20px;
  font-weight: 700;
}

/* A legend only lays out like a heading as a block. */
legend.sf-co__step-title {
  float: left;
  width: 100%;
}

.sf-co__num {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: var(--sf-brand, #121011);
  color: var(--sf-bg, #ffffff);
  font-size: 13px;
  font-weight: 700;
}

.sf-co__check {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
}

.sf-co__choices {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}

.sf-co__choice {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 14px;
  border: 1px solid var(--sf-input-border, #c9c9c9);
  border-radius: 8px;
  cursor: pointer;
}

.sf-co__choice > span {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 14px;
}

.sf-co__choice.is-selected {
  border-color: var(--sf-brand, #121011);
  box-shadow: inset 0 0 0 1px var(--sf-brand, #121011);
}

.sf-co__grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
}

.sf-co__full {
  grid-column: 1 / -1;
}

.sf-co__pair {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
}

.sf-co__note {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: -8px 0 0;
  font-size: 13px;
}

.sf-co__choice input {
  width: 18px;
  height: 18px;
  margin: 0;
  flex-shrink: 0;
  accent-color: var(--sf-brand, #121011);
}

.sf-co__choice input:focus-visible,
.sf-co__check input:focus-visible {
  outline: 2px solid var(--sf-accent, #2563eb);
  outline-offset: 2px;
}

.sf-co__alert {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 14px 16px;
  border-radius: 8px;
  background: #fdecea;
  color: #8a1c13;
  font-size: 14px;
  line-height: 20px;
}

.sf-co__alert--info {
  background: #eef4fb;
  color: #123a63;
}

.sf-co__alert a {
  text-decoration: underline;
}

.sf-co__summary {
  position: sticky;
  top: 24px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 24px;
  border-radius: 8px;
  background: #f7f7f5;
}

.sf-co__summary-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}

.sf-co__summary-title {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
}

.sf-co__edit {
  font-size: 14px;
  text-decoration: underline !important;
}

.sf-co__lines {
  display: flex;
  flex-direction: column;
  gap: 14px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.sf-co__lines li {
  display: grid;
  grid-template-columns: 56px minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  font-size: 14px;
}

.sf-co__line-name {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.sf-co__line-sub {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--sf-accent, #1d4ed8);
  font-size: 12px;
  font-weight: 500;
}

.sf-co__account,
.sf-co__gate {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  margin-bottom: 14px;
  padding: 12px 14px;
  border: 1px solid #e3e3e0;
  border-radius: 8px;
}

.sf-co__account {
  align-items: center;
}

.sf-co__account-who {
  display: flex;
  flex: 1;
  flex-direction: column;
  font-size: 14px;
}

.sf-co__gate {
  background: #f7f7f5;
}

.sf-co__gate.is-invalid,
.sf-co__consent.is-invalid {
  border-color: #b42318;
}

.sf-co__gate p {
  margin: 0 0 4px;
  font-size: 14px;
}

.sf-co__gate-title {
  font-weight: 600;
}

.sf-co__gate-btn {
  margin-top: 8px;
  margin-right: 10px;
}

.sf-co__gate-demo {
  font-size: 12px;
}

.sf-co__textbtn {
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  font-size: 14px;
  text-decoration: underline;
  cursor: pointer;
}

.sf-co__saved {
  margin-bottom: 12px;
}

.sf-co__recur-note {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin-top: 12px;
}

.sf-co__consent {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 4px 0 16px;
  padding: 12px 14px;
  border: 1px solid #e3e3e0;
  border-radius: 8px;
  font-size: 14px;
}

.sf-co__consent-check {
  align-items: flex-start;
  line-height: 1.45;
}

.sf-co__consent-check input {
  margin-top: 3px;
}

.sf-co__terms {
  margin-left: 24px;
  font-size: 13px;
  text-decoration: underline !important;
}

.sf-co__saving dd {
  color: #067647;
  font-weight: 600;
}

.sf-co__recurring {
  margin-top: 20px;
  padding: 14px 16px;
  border-radius: 8px;
  background: #f7f7f5;
}

.sf-co__recurring-title {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 10px;
  font-size: 14px;
  font-weight: 700;
}

.sf-co__recurring ul {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 14px;
}

.sf-co__recurring li {
  display: flex;
  justify-content: space-between;
  gap: 12px;
}

.sf-co__recurring-what {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.sf-co__recurring-what .sf-muted {
  font-size: 12px;
}

.sf-co__recurring-amount {
  font-weight: 600;
  white-space: nowrap;
}

.sf-co__recurring-note {
  margin: 10px 0 0;
  font-size: 12px;
}

.sf-co__thumb {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 56px;
  aspect-ratio: 1;
  border: 1px solid #e3e3e0;
  border-radius: 6px;
  background: #ffffff;
  color: #8a8780;
}

.sf-co__qty {
  position: absolute;
  top: -8px;
  right: -8px;
  min-width: 20px;
  height: 20px;
  padding: 0 6px;
  border-radius: 999px;
  background: #5f5f5f;
  color: #ffffff;
  font-size: 11px;
  font-weight: 700;
  line-height: 20px;
  text-align: center;
}

.sf-co__sums {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0;
  padding-top: 16px;
  border-top: 1px solid #e3e3e0;
  font-size: 14px;
}

.sf-co__sums div {
  display: flex;
  justify-content: space-between;
}

.sf-co__sums dd {
  margin: 0;
}

.sf-co__grand {
  padding-top: 12px;
  border-top: 1px solid #e3e3e0;
  font-size: 18px;
  font-weight: 700;
}

.sf-co__renews {
  color: #1e3a8a;
  font-size: 12px;
}

.sf-co__currency {
  font-size: 12px;
  font-weight: 500;
}

.sf-co__done,
.sf-co__empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;
  max-width: 560px;
  margin: 24px auto 0;
  text-align: center;
}

.sf-co__none {
  padding: 16px 20px;
  border: 1px dashed #b6b6b6;
  border-radius: 8px;
  font-size: 14px;
}

.sf-co__none p {
  margin: 0;
}

.sf-co__none-note {
  margin-top: 6px !important;
  font-size: 13px;
}

.sf-co__none a {
  text-decoration: underline;
}

.sf-co__demo {
  margin: 16px 0 0;
  padding: 12px 16px;
  border: 1px dashed #b6b6b6;
  border-radius: 8px;
  font-size: 13px;
}

.sf-co__demo a {
  text-decoration: underline;
}

@media (max-width: 900px) {
  .sf-co__layout {
    grid-template-columns: 1fr;
    gap: 32px;
  }

  .sf-co__summary {
    position: static;
    order: -1;
  }

  .sf-co__choices,
  .sf-co__grid {
    grid-template-columns: 1fr;
  }
}
</style>
