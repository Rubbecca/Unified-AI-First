<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { MAX_QTY } from '@/stores/useStorefrontCart'
import {
  DEMO_SHOPPER, addInterval, daysFromToday, daysUntil, formatDate, frequencyLabel, optionFor, pricePerDelivery, sameFrequency, today,
  useSellingPlansStore,
} from '@/stores/useSellingPlans'
import type { Frequency, ShopperSubscription } from '@/stores/useSellingPlans'
import { CALM_ID, VARIANT_BAG, VARIANT_CAN } from '@/stores/useSellingPlans'
import { useSubscriptionOpsStore } from '@/stores/useSubscriptionOps'
import SubscriptionSheet from './SubscriptionSheet.vue'
import { ACTION_LABELS, NEW_CARD, cancelAlternative, frequencyOptions } from './subscriptionView'
import type { SubscriptionAction } from './subscriptionView'

// One change to a subscription, in a sheet: the choice, a preview of the next
// order date and price per delivery, the cut-off note, then confirm. Cancel is two
// steps (reason + one alternative, then confirm). The card form and the emails
// belong to Checkout and Billing; both are simulated here.

const props = defineProps<{ sub: ShopperSubscription; action: SubscriptionAction; currency: string }>()
const emit = defineEmits<{
  close: []
  done: [message: string]
  /** Cancel's alternative: open that action instead. */
  switch: [action: SubscriptionAction]
}>()

const store = useSellingPlansStore()
const ops = useSubscriptionOpsStore()
const settings = computed(() => store.selfService)
const sheet = ref<InstanceType<typeof SubscriptionSheet> | null>(null)
const titleId = computed(() => `sub-sheet-${props.sub.id}`)

const applies = computed(() => store.changeAppliesFrom(props.sub))
const name = computed(() => props.sub.productName + (props.sub.variantTitle ? `, ${props.sub.variantTitle}` : ''))

// ── Form state per action ──
const pauseCount = ref(1)
const pauseChoices = computed(() => Array.from({ length: Math.max(1, settings.value.maxPauseDeliveries) }, (_, i) => i + 1))

const options = computed(() => frequencyOptions(props.sub, store.planById(props.sub.planId)))
const frequencyKey = (f: Frequency) => `${f.count}-${f.unit}`
const chosenFrequency = ref(frequencyKey(props.sub.frequency))
const newFrequency = computed(() => options.value.find((f) => frequencyKey(f) === chosenFrequency.value) ?? props.sub.frequency)

const qty = ref(props.sub.qty)
function setQty(value: number): void {
  if (Number.isFinite(value)) qty.value = Math.min(MAX_QTY, Math.max(1, Math.round(value)))
}

const savedAddresses = computed(() => [...new Set([props.sub.address, ...DEMO_SHOPPER.addresses])])
const addressChoice = ref(props.sub.address)
const street = ref('')
const cityLine = ref('')
const addressTried = ref(false)
const newAddress = computed(() => [street.value.trim(), cityLine.value.trim()].filter(Boolean).join(', '))
const chosenAddress = computed(() => (addressChoice.value === 'new' ? newAddress.value : addressChoice.value))
const streetError = computed(() => addressTried.value && addressChoice.value === 'new' && !street.value.trim() ? 'Enter a street address.' : '')
const cityError = computed(() => addressTried.value && addressChoice.value === 'new' && !cityLine.value.trim() ? 'Enter a city, state and ZIP code.' : '')

const paymentStep = ref<1 | 2>(1)

// Cancel: blocked until the minimum commitment is met; then reason → save offers → confirm.
const cancelStep = ref<1 | 2 | 3>(1)
const reason = ref('')
const alternative = computed(() => cancelAlternative(props.sub, settings.value))
const blockedUntil = computed(() => (props.action === 'cancel' ? ops.cancelBlockedUntil(props.sub) : null))
const SAVE_PCT = 15
const SAVE_ORDERS = 2
/** "Swap to refill" is offered while the subscription is still on the Can. */
const canSwapToRefill = computed(() => props.sub.productId === CALM_ID && props.sub.variantId === VARIANT_CAN)

function takeOffer(kind: 'skip' | 'pause' | 'swap' | 'discount'): void {
  const s = props.sub
  ops.recordSaved(s, kind === 'discount' ? `${SAVE_PCT}% off` : kind)
  if (kind === 'skip' || kind === 'pause') {
    emit('switch', kind)
    return
  }
  if (kind === 'swap') {
    ops.changeProduct(s.id, CALM_ID, VARIANT_BAG, 'shopper')
    emit('done', 'Switched to refills. Your next order is a refill bag.' + EMAILED)
    return
  }
  ops.acceptSaveOffer(s.id, SAVE_PCT, SAVE_ORDERS)
  emit('done', `Thanks for staying. You get ${SAVE_PCT}% off your next ${SAVE_ORDERS} orders.` + EMAILED)
}

onMounted(() => {
  if (props.action === 'cancel') store.startCancel(props.sub.id)
})

// ── Preview ──
const nextDate = computed(() => {
  const s = props.sub
  switch (props.action) {
    case 'skip': return addInterval(applies.value.date, s.frequency)
    case 'pause': return addInterval(applies.value.date, s.frequency, pauseCount.value)
    case 'resume': {
      const candidate = addInterval(today(), s.frequency)
      return candidate < s.nextOrderDate ? candidate : s.nextOrderDate
    }
    case 'payment': return s.status === 'payment_issue' && daysUntil(s.nextOrderDate) < 0 ? daysFromToday(1) : s.nextOrderDate
    case 'cancel': return ''
    default: return s.nextOrderDate
  }
})
/** Skip or pause inside the cut-off: the next order still ships, the change lands after it. */
const holdsNextOrder = computed(() => (props.action === 'skip' || props.action === 'pause') && applies.value.afterCutoff && !!props.sub.nextOrderDate && daysUntil(props.sub.nextOrderDate) >= 0)
/** The discount for an interval: each plan option has its own; unknown intervals keep the current one. */
function discountFor(f: Frequency): number {
  const plan = store.planById(props.sub.planId)
  return (plan && optionFor(plan, f)?.discountPct) ?? props.sub.discountPct
}
const newDiscount = computed(() => (props.action === 'frequency' ? discountFor(newFrequency.value) : props.sub.discountPct))
const newPrice = computed(() => pricePerDelivery({ ...props.sub, discountPct: newDiscount.value, qty: props.action === 'quantity' ? qty.value : props.sub.qty }, props.currency))
const priceChanged = computed(() => (props.action === 'quantity' && qty.value !== props.sub.qty) || newDiscount.value !== props.sub.discountPct)

/** The cut-off note: within cutoffDays of the next order, a change applies to the order after. */
const cutoffNote = computed(() => {
  const s = props.sub
  if (!applies.value.afterCutoff || !s.nextOrderDate || daysUntil(s.nextOrderDate) < 0) return ''
  if (props.action === 'resume' || props.action === 'payment') return ''
  if (props.action === 'cancel') return `Your next order on ${formatDate(s.nextOrderDate)} is already being prepared, so it may still be sent.`
  return `This change applies from your order on ${formatDate(applies.value.date)}, because your next order on ${formatDate(s.nextOrderDate)} is already being prepared.`
})

// ── Confirm ──
const title = computed(() => {
  if (props.action === 'cancel') return blockedUntil.value ? 'You can’t cancel yet' : cancelStep.value === 3 ? 'Confirm cancellation' : 'Cancel subscription'
  if (props.action === 'payment') return paymentStep.value === 1 ? 'Update payment method' : 'Secure payment form'
  if (props.action === 'pause') return 'Pause subscription'
  if (props.action === 'resume') return 'Resume subscription'
  return ACTION_LABELS[props.action]
})

const unchanged = computed(() => {
  if (props.action === 'frequency') return sameFrequency(newFrequency.value, props.sub.frequency)
  if (props.action === 'quantity') return qty.value === props.sub.qty
  if (props.action === 'address') return addressChoice.value !== 'new' && chosenAddress.value === props.sub.address
  return false
})

const confirmLabel = computed(() => {
  switch (props.action) {
    case 'skip': return 'Skip delivery'
    case 'pause': return `Pause for ${pauseCount.value} ${pauseCount.value === 1 ? 'delivery' : 'deliveries'}`
    case 'resume': return 'Resume subscription'
    case 'frequency': return 'Change frequency'
    case 'quantity': return 'Change quantity'
    case 'address': return 'Save address'
    case 'payment': return `Use ${NEW_CARD}`
    default: return 'Cancel subscription'
  }
})

const EMAILED = ' We’ve emailed you a confirmation.'

function confirm(): void {
  const s = props.sub
  let message = ''
  switch (props.action) {
    case 'skip':
      store.skipNext(s.id)
      message = store.subscriptionById(s.id)?.followingOrderDate
        ? `Delivery skipped. Your order on ${formatDate(s.nextOrderDate)} still ships, then your next one is on ${formatDate(store.subscriptionById(s.id)?.followingOrderDate ?? '')}.`
        : `Delivery skipped. Your next order is on ${formatDate(store.subscriptionById(s.id)?.nextOrderDate ?? '')}.`
      break
    case 'pause':
      store.pause(s.id, pauseCount.value)
      message = store.subscriptionById(s.id)?.followingOrderDate
        ? `Pause set. Your order on ${formatDate(s.nextOrderDate)} still ships, then deliveries resume on ${formatDate(store.subscriptionById(s.id)?.followingOrderDate ?? '')}.`
        : `Subscription paused. It resumes on ${formatDate(store.subscriptionById(s.id)?.nextOrderDate ?? '')}.`
      break
    case 'resume':
      store.resume(s.id)
      message = `Subscription resumed. Your next order is on ${formatDate(store.subscriptionById(s.id)?.nextOrderDate ?? '')}.`
      break
    case 'frequency':
      store.changeFrequency(s.id, newFrequency.value)
      message = `Delivery frequency changed to ${frequencyLabel(newFrequency.value)}. You’ll pay ${newPrice.value} per delivery.`
      break
    case 'quantity':
      store.changeQuantity(s.id, qty.value)
      message = `Quantity changed to ${qty.value}. You’ll pay ${newPrice.value} per delivery.`
      break
    case 'address':
      addressTried.value = true
      if (!chosenAddress.value || streetError.value || cityError.value) return
      store.changeAddress(s.id, chosenAddress.value)
      message = 'Delivery address updated.'
      break
    case 'payment': {
      const hadIssue = s.status === 'payment_issue'
      store.updatePaymentMethod(s.id, NEW_CARD)
      message = hadIssue
        ? store.subscriptionById(s.id)?.status === 'active'
          ? 'Card updated. We retried your payment and it went through: your order is on its way.'
          : `Payment method updated. We’ll retry your payment on ${formatDate(store.subscriptionById(s.id)?.nextOrderDate ?? '')}.`
        : 'Payment method updated.'
      break
    }
    case 'cancel':
      store.cancel(s.id, reason.value || undefined, alternative.value)
      ops.recordShopperCancel(s)
      message = 'Subscription cancelled. You won’t be charged again.'
      break
  }
  emit('done', message + EMAILED)
}

function nextStep(): void {
  if (props.action === 'cancel') cancelStep.value = cancelStep.value === 1 ? 2 : 3
  else paymentStep.value = 2
  sheet.value?.focusTitle()
}

const showPreview = computed(() => !(props.action === 'cancel' && (cancelStep.value < 3 || blockedUntil.value)) && !(props.action === 'payment' && paymentStep.value === 1))
</script>

<template>
  <SubscriptionSheet ref="sheet" :title="title" :title-id="titleId" :eyebrow="name" @close="emit('close')">
    <form class="sf-sub-form" novalidate @submit.prevent="confirm">
      <!-- Skip -->
      <p v-if="action === 'skip'" class="sf-sub-form__text">
        We’ll skip one delivery and carry on {{ frequencyLabel(sub.frequency) }} after that.
      </p>

      <!-- Pause -->
      <fieldset v-else-if="action === 'pause'" class="sf-sub-form__choices">
        <legend>Pause for</legend>
        <label v-for="n in pauseChoices" :key="n" class="sf-sub-choice">
          <input v-model="pauseCount" type="radio" name="pause" :value="n">
          <span>{{ n }} {{ n === 1 ? 'delivery' : 'deliveries' }}</span>
        </label>
      </fieldset>

      <!-- Resume -->
      <p v-else-if="action === 'resume'" class="sf-sub-form__text">
        Your deliveries start again {{ frequencyLabel(sub.frequency) }}.
      </p>

      <!-- Frequency -->
      <fieldset v-else-if="action === 'frequency'" class="sf-sub-form__choices">
        <legend>Deliver</legend>
        <label v-for="f in options" :key="frequencyKey(f)" class="sf-sub-choice">
          <input v-model="chosenFrequency" type="radio" name="frequency" :value="frequencyKey(f)">
          <span>{{ frequencyLabel(f).replace(/^e/, 'E') }}<template v-if="discountFor(f)"> · save {{ discountFor(f) }}%</template><template v-if="sameFrequency(f, sub.frequency)"> (current)</template></span>
        </label>
      </fieldset>

      <!-- Quantity -->
      <div v-else-if="action === 'quantity'" class="sf-field">
        <span id="sub-qty-label">Quantity per delivery</span>
        <div class="sf-qty" role="group" aria-labelledby="sub-qty-label">
          <button type="button" aria-label="Decrease quantity" :disabled="qty <= 1" @click="setQty(qty - 1)"><v-icon size="16">minus</v-icon></button>
          <input :value="qty" type="number" inputmode="numeric" min="1" :max="MAX_QTY" aria-label="Quantity" @change="setQty(Number(($event.target as HTMLInputElement).value))">
          <button type="button" aria-label="Increase quantity" :disabled="qty >= MAX_QTY" @click="setQty(qty + 1)"><v-icon size="16">plus</v-icon></button>
        </div>
      </div>

      <!-- Address -->
      <template v-else-if="action === 'address'">
        <fieldset class="sf-sub-form__choices">
          <legend>Deliver to</legend>
          <label v-for="a in savedAddresses" :key="a" class="sf-sub-choice">
            <input v-model="addressChoice" type="radio" name="address" :value="a">
            <span>{{ a }}<template v-if="a === sub.address"> (current)</template></span>
          </label>
          <label class="sf-sub-choice">
            <input v-model="addressChoice" type="radio" name="address" value="new">
            <span>A new address</span>
          </label>
        </fieldset>
        <div v-if="addressChoice === 'new'" class="sf-sub-form__fields">
          <label class="sf-field">
            <span>Street address</span>
            <input v-model="street" class="sf-input" autocomplete="street-address" :aria-invalid="!!streetError" :aria-describedby="streetError ? 'sub-street-error' : undefined">
            <p v-if="streetError" id="sub-street-error" class="sf-field__error">{{ streetError }}</p>
          </label>
          <label class="sf-field">
            <span>City, state and ZIP code</span>
            <input v-model="cityLine" class="sf-input" placeholder="Boston, MA 02110" :aria-invalid="!!cityError" :aria-describedby="cityError ? 'sub-city-error' : undefined">
            <p v-if="cityError" id="sub-city-error" class="sf-field__error">{{ cityError }}</p>
          </label>
        </div>
      </template>

      <!-- Payment: hand-off to Checkout and Billing's secure card form -->
      <template v-else-if="action === 'payment'">
        <template v-if="paymentStep === 1">
          <p class="sf-sub-form__text">
            You’ll enter your card on our secure payment form. We never see or store your full card number.
          </p>
          <p class="sf-sub-form__text sf-muted">Current card: {{ sub.paymentMethod }}</p>
        </template>
        <div v-else class="sf-sub-secure">
          <p class="sf-sub-secure__brand"><v-icon size="16">lock</v-icon> Secure payment form</p>
          <p class="sf-sub-form__text">Simulated in this prototype. Your card is ready to use.</p>
          <p class="sf-sub-secure__card"><v-icon size="18">credit-card</v-icon> {{ NEW_CARD }} <span class="sf-muted">Expires 08/29</span></p>
        </div>
      </template>

      <!-- Cancel blocked: minimum commitment not met yet -->
      <template v-else-if="action === 'cancel' && blockedUntil">
        <div class="sf-sub-offer sf-sub-offer--blocked">
          <p class="sf-sub-offer__title"><v-icon size="16">lock</v-icon> You can cancel from {{ formatDate(blockedUntil) }}</p>
          <p class="sf-sub-form__text">
            Your {{ sub.planLabel }} has a {{ sub.minimumMonths }}-month minimum, which you agreed to at checkout.
            You can cancel any time after {{ formatDate(blockedUntil) }}.
          </p>
          <p v-if="alternative" class="sf-sub-form__text">Need a break before then? You can {{ alternative === 'skip' ? 'skip your next delivery' : 'pause your deliveries' }}.</p>
          <button v-if="alternative" type="button" class="sf-button sf-button--secondary sf-sub-offer__btn" @click="emit('switch', alternative)">
            {{ alternative === 'skip' ? 'Skip next delivery' : 'Pause instead' }}
          </button>
        </div>
      </template>

      <!-- Cancel, step 1: reason -->
      <template v-else-if="action === 'cancel' && cancelStep === 1">
        <fieldset class="sf-sub-form__choices">
          <legend>Why are you cancelling? <span class="sf-muted">(optional)</span></legend>
          <label v-for="r in settings.cancelReasons" :key="r" class="sf-sub-choice">
            <input v-model="reason" type="radio" name="reason" :value="r">
            <span>{{ r }}</span>
          </label>
        </fieldset>
      </template>

      <!-- Cancel, step 2: save offers -->
      <template v-else-if="action === 'cancel' && cancelStep === 2">
        <p class="sf-sub-form__text">Before you go, would one of these help?</p>
        <div class="sf-sub-offers">
          <button v-if="settings.allowSkip && sub.status === 'active'" type="button" class="sf-sub-offer sf-sub-offer--btn" @click="takeOffer('skip')">
            <strong>Skip your next delivery</strong><span class="sf-muted">Keep your discount and your place.</span>
          </button>
          <button v-if="settings.allowPause && sub.status === 'active'" type="button" class="sf-sub-offer sf-sub-offer--btn" @click="takeOffer('pause')">
            <strong>Pause for a while</strong><span class="sf-muted">Up to {{ settings.maxPauseDeliveries }} deliveries.</span>
          </button>
          <button v-if="canSwapToRefill" type="button" class="sf-sub-offer sf-sub-offer--btn" @click="takeOffer('swap')">
            <strong>Switch to refills</strong><span class="sf-muted">You already have the can. Refills cost less.</span>
          </button>
          <button type="button" class="sf-sub-offer sf-sub-offer--btn" @click="takeOffer('discount')">
            <strong>Stay for {{ SAVE_PCT }}% off</strong><span class="sf-muted">Extra {{ SAVE_PCT }}% off your next {{ SAVE_ORDERS }} orders.</span>
          </button>
        </div>
      </template>

      <!-- Cancel, step 3: confirm -->
      <p v-else-if="action === 'cancel'" class="sf-sub-form__text">
        Cancelling stops all future orders of {{ name }}.<template v-if="reason"> Reason: {{ reason }}.</template>
      </p>

      <!-- Preview: before confirming -->
      <section v-if="showPreview" class="sf-sub-preview" aria-label="What changes">
        <dl>
          <template v-if="holdsNextOrder">
            <!-- Inside the cut-off: the order being prepared still ships. -->
            <div>
              <dt>Next order</dt>
              <dd>{{ formatDate(sub.nextOrderDate) }} <span class="sf-muted">(already being prepared)</span></dd>
            </div>
            <div>
              <dt>{{ action === 'pause' ? 'Then resumes on' : 'Order after that' }}</dt>
              <dd>{{ formatDate(nextDate) }}</dd>
            </div>
          </template>
          <div v-else>
            <dt>{{ action === 'pause' ? 'Resumes on' : 'Next order' }}</dt>
            <dd>{{ action === 'cancel' ? 'None' : formatDate(nextDate) }}</dd>
          </div>
          <div v-if="action === 'frequency'">
            <dt>Then</dt>
            <dd>{{ frequencyLabel(newFrequency) }}</dd>
          </div>
          <div>
            <dt>Price per delivery</dt>
            <dd>
              <template v-if="action === 'cancel'">No further charges</template>
              <template v-else>
                <s v-if="priceChanged" class="sf-muted"><span class="d-sr-only">Was </span>{{ pricePerDelivery(sub, currency) }}</s>
                {{ newPrice }}
              </template>
            </dd>
          </div>
        </dl>
        <p v-if="cutoffNote" class="sf-sub-preview__note"><v-icon size="16">info</v-icon><span>{{ cutoffNote }}</span></p>
      </section>

      <div class="sf-sub-form__actions">
        <template v-if="action === 'cancel' && blockedUntil" />
        <button v-else-if="(action === 'cancel' && cancelStep < 3) || (action === 'payment' && paymentStep === 1)" type="button" class="sf-button sf-button--block" :class="{ 'sf-button--secondary': action === 'cancel' && cancelStep === 2 }" @click="nextStep">
          {{ action === 'cancel' ? (cancelStep === 1 ? 'Continue' : 'No thanks, continue to cancel') : 'Continue to secure form' }}
        </button>
        <button v-else type="submit" class="sf-button sf-button--block" :class="{ 'sf-sub-danger': action === 'cancel' }" :disabled="unchanged">
          {{ confirmLabel }}
        </button>
        <button type="button" class="sf-sub-form__dismiss" @click="emit('close')">
          {{ action === 'cancel' ? 'Keep subscription' : 'Back' }}
        </button>
      </div>
    </form>
  </SubscriptionSheet>
</template>

<style scoped src="../storefront-controls.css"></style>
<style scoped>
.sf-sub-offers {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sf-sub-offer--btn {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  text-align: left;
  cursor: pointer;
  font: inherit;
}

.sf-sub-offer--btn:hover {
  border-color: #111;
}

.sf-sub-offer--blocked .sf-sub-offer__title {
  display: flex;
  gap: 6px;
  align-items: center;
}

/* P4-8 — out of system on purpose: see StorefrontLayout.vue. */
.sf-sub-form {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.sf-sub-form__text {
  margin: 0;
}

.sf-sub-form__choices {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  border: 0;
}

.sf-sub-form__choices legend {
  margin-bottom: 8px;
  padding: 0;
  font-weight: 600;
}

.sf-sub-choice {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 12px 14px;
  border: 1px solid #dcdcdc;
  border-radius: 8px;
  cursor: pointer;
}

.sf-sub-choice:has(input:checked) {
  border-color: #121011;
  background: #f7f7f5;
}

.sf-sub-choice input {
  margin-top: 4px;
  accent-color: #121011;
}

.sf-sub-form__fields {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.sf-sub-secure {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px;
  border: 1px solid #dcdcdc;
  border-radius: 10px;
  background: #fafafa;
}

.sf-sub-secure__brand {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-weight: 700;
}

.sf-sub-secure__card {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  padding: 10px 12px;
  border-radius: 8px;
  background: #ffffff;
  font-weight: 600;
}

.sf-sub-offer {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 16px;
  border-radius: 10px;
  background: #f4f6f1;
}

.sf-sub-offer__title {
  margin: 0;
  font-weight: 700;
}

.sf-sub-offer__btn {
  align-self: flex-start;
  height: 44px;
}

.sf-sub-preview {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 16px;
  border-radius: 10px;
  background: #f7f7f5;
}

.sf-sub-preview dl {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
}

.sf-sub-preview dl div {
  display: flex;
  justify-content: space-between;
  gap: 16px;
}

.sf-sub-preview dt {
  color: #5f5f5f;
}

.sf-sub-preview dd {
  margin: 0;
  font-weight: 600;
  text-align: right;
}

.sf-sub-preview__note {
  display: flex;
  gap: 8px;
  margin: 0;
  padding-top: 10px;
  border-top: 1px solid #e3e3e0;
  font-size: 14px;
  line-height: 20px;
}

.sf-sub-preview__note .v-icon {
  flex: none;
  margin-top: 2px;
}

.sf-sub-form__actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sf-sub-danger {
  background: #b3261e;
}

.sf-sub-form__dismiss {
  height: 44px;
  border: 0;
  border-radius: 999px;
  background: none;
  color: inherit;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

.sf-sub-form__dismiss:focus-visible,
.sf-sub-choice:focus-within {
  outline: 2px solid #2563eb;
  outline-offset: 2px;
}
</style>
