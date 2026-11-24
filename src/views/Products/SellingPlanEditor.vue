<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import MpWizardShell from '@/components/MpWizardShell.vue'
import MpWizardStepCard from '@/components/MpWizardStepCard.vue'
import MpFormGrid from '@/components/MpFormGrid.vue'
import MpAlert from '@/components/MpAlert.vue'
import MpConfirmDialog from '@/components/MpConfirmDialog.vue'
import MpEmptyState from '@/components/MpEmptyState.vue'
import MpStatusChip from '@/components/MpStatusChip.vue'
import { optionLabel, plural } from '@/components/sellingPlans/planCopy'
import { useDirtyLeaveGuard } from '@/composables/useDirtyLeaveGuard'
import { useCommerceStore, type ProductVariant, type PublishStatus } from '@/stores/useCommerce'
import {
  MAX_DISCOUNT_PCT,
  MAX_PLANS_PER_PRODUCT,
  discountedPrice,
  useSellingPlansStore,
  type FrequencyUnit,
  type PlanOption,
} from '@/stores/useSellingPlans'

/**
 * Create / edit a subscription plan ("selling plan") on a full page, like
 * products/new. One page holds the plan details, its plan options (each with
 * its own discount), the products it applies to, and a live shopper preview.
 *
 * Save creates or updates the plan, then syncs product assignments: newly
 * ticked products get the plan, unticked ones lose it. Edits apply to new
 * subscriptions only; existing subscribers keep their snapshot (store).
 */
const route = useRoute()
const router = useRouter()
const store = useSellingPlansStore()
const commerce = useCommerceStore()

const accountId = computed(() => String(route.params.accountId ?? ''))
const planId = computed(() => (route.params.planId ? String(route.params.planId) : null))
const isEdit = computed(() => !!planId.value)
const plan = computed(() => (planId.value ? store.planById(planId.value) : undefined))
const notFound = computed(() => isEdit.value && !plan.value)
const listRoute = computed(() => ({ name: 'SellingPlans', params: { accountId: accountId.value } }))

const MAX_OPTIONS = 6
const EXAMPLE_PRICE = '29.00'
const UNIT_OPTIONS: { title: string; value: FrequencyUnit }[] = [
  { title: 'Weeks', value: 'week' },
  { title: 'Months', value: 'month' },
]

// ── Form state ──────────────────────────────────────────────────────────────

interface OptionRow {
  key: number
  count: number | string
  unit: FrequencyUnit
  discountPct: number | string
}

let rowKey = 0

function initialForm() {
  const p = plan.value
  if (!p) {
    const first: OptionRow = { key: ++rowKey, count: 1, unit: 'month', discountPct: 10 }
    return { name: '', shopperLabel: 'Subscribe and save', active: true, options: [first], defaultKey: first.key }
  }
  const options = p.options.map((o): OptionRow => ({ key: ++rowKey, count: o.count, unit: o.unit, discountPct: o.discountPct }))
  const defaultIndex = Math.max(0, p.options.findIndex((o) => o.isDefault))
  return {
    name: p.name,
    shopperLabel: p.shopperLabel,
    active: p.status === 'active',
    options,
    defaultKey: options[defaultIndex]!.key,
  }
}

/**
 * A product on this plan and the variants it leaves out. Variant exclusions
 * live on the product's assignment (ProductPlanAssignment.excludedVariantIds),
 * so they apply to every plan on that product, as in the product editor.
 */
interface PlanProduct {
  productId: number
  excluded: number[]
}

/** Products on this plan when the page opened (empty for a new plan). */
const initialProductIds = planId.value
  ? store.assignments.filter((a) => a.planIds.includes(planId.value!)).map((a) => a.productId)
  : []

const form = ref(initialForm())
const planProducts = ref<PlanProduct[]>(initialProductIds.map((productId) => ({
  productId,
  excluded: [...(store.assignmentFor(productId)?.excludedVariantIds ?? [])],
})))
const selectedIds = computed(() => planProducts.value.map((p) => p.productId))

function snapshot(): string {
  const products = [...planProducts.value]
    .sort((a, b) => a.productId - b.productId)
    .map((p) => [p.productId, [...p.excluded].sort((a, b) => a - b)])
  return JSON.stringify({ form: form.value, products })
}
const savedSnapshot = snapshot()
const isDirty = computed(() => !notFound.value && snapshot() !== savedSnapshot)

const { confirmLeave, allowNextLeave, discardAndLeave, leaveTitle, leaveMessage, leaveConfirmLabel } =
  useDirtyLeaveGuard(isDirty, {
    message: 'This plan has unsaved changes. Leaving now discards them.',
    confirmLabel: 'Discard',
  })

const subscriberCount = computed(() => (planId.value ? store.activeSubscriberCount(planId.value) : 0))

// ── Validation ──────────────────────────────────────────────────────────────

const attempted = ref(false)
const touched = ref<Record<string, boolean>>({})
const showFieldError = (field: string) => attempted.value || !!touched.value[field]

const nameError = computed(() => {
  const name = form.value.name.trim()
  if (!name) return 'Plan name is required'
  if (store.isNameTaken(name, planId.value ?? undefined)) return 'A plan with this name already exists'
  return ''
})
const labelError = computed(() => (form.value.shopperLabel.trim() ? '' : 'Shopper label is required'))

function countError(row: OptionRow): string {
  const n = Number(row.count)
  if (row.count === '' || !Number.isInteger(n) || n < 1) return 'Enter a whole number, 1 or more'
  if (row.unit === 'week' && n > 52) return 'Up to 52 weeks'
  if (row.unit === 'month' && n > 12) return 'Up to 12 months'
  const same = form.value.options.filter((r) => Number(r.count) === n && r.unit === row.unit)
  if (same.length > 1 && same[0]!.key !== row.key) return 'This plan option is already listed'
  return ''
}

function discountError(row: OptionRow): string {
  const n = Number(row.discountPct)
  if (row.discountPct === '' || !Number.isInteger(n) || n < 0 || n > MAX_DISCOUNT_PCT) {
    return `Whole number, 0 to ${MAX_DISCOUNT_PCT}`
  }
  return ''
}

/** Option rows complain once edited away from their opening value, or after a save attempt. */
const showOptionErrors = computed(() => attempted.value || isDirty.value)

const isValid = computed(() =>
  !nameError.value && !labelError.value
  && form.value.options.length > 0
  && form.value.options.every((r) => !countError(r) && !discountError(r)),
)

// ── Plan options ────────────────────────────────────────────────────────────

function addOption() {
  const last = form.value.options[form.value.options.length - 1]
  form.value.options.push({
    key: ++rowKey,
    count: last ? (Number(last.count) || 0) + 1 : 1,
    unit: last?.unit ?? 'month',
    discountPct: last ? last.discountPct : 10,
  })
}

function removeOption(key: number) {
  if (form.value.options.length <= 1) return
  form.value.options = form.value.options.filter((r) => r.key !== key)
  if (form.value.defaultKey === key) form.value.defaultKey = form.value.options[0]!.key
}

// ── Products ────────────────────────────────────────────────────────────────

const productById = computed(() => new Map(commerce.products.map((p) => [p.id, p])))

/** Real variants only (detail.variantsList). Empty = a single default variant. */
function variantsOf(productId: number): ProductVariant[] {
  return productById.value.get(productId)?.detail?.variantsList ?? []
}

/** Plans the product has besides this one. */
function otherPlansOf(productId: number): number {
  return (store.assignmentFor(productId)?.planIds ?? []).filter((id) => id !== planId.value).length
}

/** Variants a product brings to the plan: 1 for a product without variants. */
function variantCountOf(productId: number, excluded: number[]): number {
  const variants = variantsOf(productId)
  return variants.length ? variants.filter((v) => !excluded.includes(v.id)).length : 1
}

// ── On this plan (summary above the picker) ──

const planVariantCount = computed(() =>
  planProducts.value.reduce((n, p) => n + variantCountOf(p.productId, p.excluded), 0))

const SUMMARY_LIMIT = 6
const showAllOnPlan = ref(false)
/** Newest additions first, so what was just added is in view. */
const planProductsShown = computed(() => {
  const newestFirst = [...planProducts.value].reverse()
  return showAllOnPlan.value ? newestFirst : newestFirst.slice(0, SUMMARY_LIMIT)
})

const editingVariants = ref<number | null>(null)
const addedNotice = ref('')
let noticeTimer: ReturnType<typeof setTimeout> | undefined

function coverageLabel(p: PlanProduct): string {
  const variants = variantsOf(p.productId)
  if (!variants.length) return 'No variants'
  const on = variants.filter((v) => !p.excluded.includes(v.id))
  if (on.length === variants.length) return `All ${variants.length} variants`
  return `${on.length} of ${variants.length} variants: ${on.map((v) => v.title).join(', ')}`
}

function setPlanVariant(p: PlanProduct, variantId: number, on: boolean | null) {
  const rest = p.excluded.filter((id) => id !== variantId)
  const next = on ? rest : [...rest, variantId]
  // Keep at least one variant: removing the product is the way to take it all off.
  if (variantCountOf(p.productId, next) === 0) return
  p.excluded = next
}

function removeFromPlan(productId: number) {
  planProducts.value = planProducts.value.filter((p) => p.productId !== productId)
  if (editingVariants.value === productId) editingVariants.value = null
}

function removeAllFromPlan() {
  planProducts.value = []
  editingVariants.value = null
  showAllOnPlan.value = false
}

// ── Add products (picker) ──

interface ProductRow {
  id: number
  name: string
  sku: string
  price: string
  publishStatus: PublishStatus
  productType: string
  variantCount: number
  otherPlans: number
  onPlan: boolean
  /** Already has the maximum number of other plans. */
  full: boolean
  selectable: boolean
}

const productRows = computed<ProductRow[]>(() => commerce.products.map((p) => {
  const otherPlans = otherPlansOf(p.id)
  const onPlan = selectedIds.value.includes(p.id)
  const full = otherPlans >= MAX_PLANS_PER_PRODUCT
  return {
    id: p.id,
    name: p.name,
    sku: p.sku,
    price: p.price,
    publishStatus: p.publishStatus,
    productType: p.productType,
    variantCount: variantsOf(p.id).length,
    otherPlans,
    onPlan,
    full,
    selectable: !onPlan && !full,
  }
}))

const productSearch = ref('')
const collection = ref<string | null>(null)
const tag = ref<string | null>(null)
const productType = ref<string | null>(null)

const collectionOptions = computed(() => [...new Set(commerce.products.flatMap((p) => p.collections))].sort())
const tagOptions = computed(() => [...new Set(commerce.products.flatMap((p) => p.tags ?? []))].sort())
const typeOptions = computed(() => [...new Set(commerce.products.map((p) => p.productType))].sort())

const hasProductFilters = computed(() =>
  !!productSearch.value.trim() || !!collection.value || !!tag.value || !!productType.value)

const filteredProducts = computed(() => {
  const term = productSearch.value.trim().toLowerCase()
  return productRows.value.filter((row) => {
    const p = productById.value.get(row.id)!
    if (term && !row.name.toLowerCase().includes(term) && !row.sku.toLowerCase().includes(term)) return false
    if (collection.value && !p.collections.includes(collection.value)) return false
    if (tag.value && !(p.tags ?? []).includes(tag.value)) return false
    if (productType.value && p.productType !== productType.value) return false
    return true
  })
})

/** Ticked in the picker, not yet added. Variants per ticked product (all, until narrowed). */
const picked = ref<number[]>([])
const pickedVariants = ref<Record<number, number[]>>({})
const expanded = ref<string[]>([])

watch(picked, (ids) => {
  const next: Record<number, number[]> = {}
  for (const id of ids) next[id] = pickedVariants.value[id] ?? variantsOf(id).map((v) => v.id)
  pickedVariants.value = next
})

const pickedVariantCount = computed(() =>
  picked.value.reduce((n, id) => n + (variantsOf(id).length ? (pickedVariants.value[id]?.length ?? 0) : 1), 0))

function isVariantPicked(productId: number, variantId: number): boolean {
  return picked.value.includes(productId) && (pickedVariants.value[productId] ?? []).includes(variantId)
}

/** Ticking a variant ticks its product; unticking the last one unticks it. */
function pickVariant(productId: number, variantId: number, on: boolean | null) {
  const current = picked.value.includes(productId) ? (pickedVariants.value[productId] ?? []) : []
  const next = on ? [...new Set([...current, variantId])] : current.filter((id) => id !== variantId)
  if (!next.length) {
    picked.value = picked.value.filter((id) => id !== productId)
    return
  }
  pickedVariants.value = { ...pickedVariants.value, [productId]: next }
  if (!picked.value.includes(productId)) picked.value = [...picked.value, productId]
}

/** Select-all works on every filtered product (all pages), not just the visible page. */
const filteredSelectable = computed(() => filteredProducts.value.filter((r) => r.selectable).map((r) => r.id))
const allFilteredSelected = computed(() =>
  filteredSelectable.value.length > 0 && filteredSelectable.value.every((id) => picked.value.includes(id)))
const someFilteredSelected = computed(() =>
  !allFilteredSelected.value && filteredSelectable.value.some((id) => picked.value.includes(id)))
const blockedInFilter = computed(() => filteredProducts.value.filter((r) => r.full && !r.onPlan).length)

function toggleAllFiltered(on: boolean | null) {
  const ids = new Set(picked.value)
  for (const id of filteredSelectable.value) {
    if (on) ids.add(id)
    else ids.delete(id)
  }
  picked.value = [...ids]
}

function clearProductFilters() {
  productSearch.value = ''
  collection.value = null
  tag.value = null
  productType.value = null
}

function clearPicked() {
  picked.value = []
}

function addPicked() {
  if (!picked.value.length) return
  const added = picked.value.map((productId) => {
    const keep = pickedVariants.value[productId] ?? []
    return { productId, excluded: variantsOf(productId).map((v) => v.id).filter((id) => !keep.includes(id)) }
  })
  const variants = added.reduce((n, p) => n + variantCountOf(p.productId, p.excluded), 0)
  planProducts.value = [...planProducts.value, ...added]
  addedNotice.value = `Added ${plural(added.length, 'product')} (${plural(variants, 'variant')})`
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => { addedNotice.value = '' }, 5000)
  picked.value = []
  expanded.value = []
}

const toAdd = computed(() => selectedIds.value.filter((id) => !initialProductIds.includes(id)))
const toRemove = computed(() => initialProductIds.filter((id) => !selectedIds.value.includes(id)))
/** Products kept on the plan whose variants changed. */
const variantChanges = computed(() => planProducts.value.filter((p) => {
  if (!initialProductIds.includes(p.productId)) return false
  const before = [...(store.assignmentFor(p.productId)?.excludedVariantIds ?? [])].sort((a, b) => a - b)
  return JSON.stringify(before) !== JSON.stringify([...p.excluded].sort((a, b) => a - b))
}))
const changeSummary = computed(() => {
  if (!isEdit.value) return ''
  const parts: string[] = []
  if (toAdd.value.length) parts.push(`${toAdd.value.length} to add`)
  if (toRemove.value.length) parts.push(`${toRemove.value.length} to remove`)
  if (variantChanges.value.length) parts.push(`variants changed on ${variantChanges.value.length}`)
  return parts.length ? `${parts.join(', ')} when you save` : ''
})

const productHeaders = [
  { title: 'Product', key: 'name', sortable: true, minWidth: '220px' },
  { title: 'Status', key: 'publishStatus', sortable: true },
  { title: 'Type', key: 'productType', sortable: true },
  { title: 'Price', key: 'price', sortable: false, align: 'end' as const },
  { title: 'Other plans', key: 'otherPlans', sortable: true, align: 'end' as const },
  { title: '', key: 'data-table-expand', sortable: false, width: '56px' },
]

// ── Shopper preview ─────────────────────────────────────────────────────────

/** Priced from the first selected product, else an example price. */
const previewProduct = computed(() => {
  const first = commerce.products.find((p) => selectedIds.value.includes(p.id))
  return first ? { name: first.name, price: first.price } : { name: 'Example product', price: EXAMPLE_PRICE }
})

const previewOptions = computed(() => form.value.options
  .filter((r) => !countError(r) || countError(r) === 'This plan option is already listed')
  .map((r) => {
    const pct = discountError(r) ? 0 : Number(r.discountPct)
    return {
      key: r.key,
      label: optionLabel({ count: Number(r.count), unit: r.unit }),
      pct,
      price: `$${discountedPrice(previewProduct.value.price, pct)}`,
      isDefault: r.key === form.value.defaultKey,
    }
  }))

const previewMaxPct = computed(() => Math.max(0, ...previewOptions.value.map((o) => o.pct)))
const previewLabel = computed(() => form.value.shopperLabel.trim() || 'Subscribe and save')

// ── Save / leave ────────────────────────────────────────────────────────────

function save() {
  attempted.value = true
  if (!isValid.value || notFound.value) return
  const options: PlanOption[] = form.value.options.map((r) => ({
    count: Number(r.count),
    unit: r.unit,
    discountPct: Number(r.discountPct),
    isDefault: r.key === form.value.defaultKey,
  }))
  const input = {
    name: form.value.name.trim(),
    shopperLabel: form.value.shopperLabel.trim(),
    options,
    status: form.value.active ? 'active' as const : 'inactive' as const,
  }
  let id: string
  if (planId.value) {
    store.updatePlan(planId.value, input)
    id = planId.value
  } else {
    id = store.createPlan(input).id
  }
  if (toAdd.value.length) store.assignPlans(toAdd.value, [id], toAdd.value.length === 1 ? 'single' : 'bulk')
  if (toRemove.value.length) store.unassignPlan(toRemove.value, id)
  // Variant choices: the excluded list sits on the product's assignment.
  for (const p of planProducts.value) {
    const a = store.assignmentFor(p.productId)
    if (a && JSON.stringify([...a.excludedVariantIds].sort()) !== JSON.stringify([...p.excluded].sort())) {
      store.setAssignment(p.productId, { planIds: a.planIds, purchaseOption: a.purchaseOption, excludedVariantIds: [...p.excluded] })
    }
  }

  allowNextLeave()
  router.push({ ...listRoute.value, query: { flash: isEdit.value ? 'plan-updated' : 'plan-created' } })
}

/** Cancel goes back to the list; the leave guard asks first when there are changes. */
function cancel() {
  router.push(listRoute.value)
}
</script>

<template>
  <MpWizardShell
    :title="isEdit ? 'Edit plan' : 'Create plan'"
    :subtitle="isEdit ? plan?.name : 'Let shoppers buy on a repeating schedule at a discount'"
    eyebrow="Commerce · Subscription plans"
    :back-to="listRoute"
    measure="lg"
    :hint="attempted && !isValid ? 'Fix the highlighted fields to save' : undefined"
  >
    <MpEmptyState
      v-if="notFound"
      icon="search-x"
      title="Plan not found"
      description="It may have been deleted."
      action-label="Back to plans"
      action-icon="arrow-left"
      @action="cancel"
    />

    <div v-else class="d-flex flex-column ga-5">
      <MpAlert v-if="isEdit && subscriberCount > 0" tone="info" title="Changes apply to new subscriptions only">
        {{ plural(subscriberCount, 'existing subscriber') }} {{ subscriberCount === 1 ? 'keeps' : 'keep' }}
        their current plan option and discount.
      </MpAlert>

      <div class="spe-layout">
        <div class="d-flex flex-column ga-5">
          <MpWizardStepCard title="Plan details" description="Name the plan and choose what shoppers see.">
            <MpFormGrid :cols="2">
              <v-text-field
                v-model="form.name"
                label="Plan name *"
                placeholder="e.g. Monthly subscribe and save"
                hint="Only you see this. It must be unique in this store."
                persistent-hint
                :error-messages="showFieldError('name') && nameError ? [nameError] : []"
                @blur="touched.name = true"
              />
              <v-text-field
                v-model="form.shopperLabel"
                label="Shopper label *"
                placeholder="e.g. Subscribe and save"
                hint="Shown on the product page and in the cart"
                persistent-hint
                :error-messages="showFieldError('label') && labelError ? [labelError] : []"
                @blur="touched.label = true"
              />
              <v-switch
                v-model="form.active"
                class="mp-form-grid__full"
                :label="form.active ? 'Active' : 'Inactive'"
                hint="Inactive plans are hidden on the storefront"
                persistent-hint
              />
            </MpFormGrid>
          </MpWizardStepCard>

          <MpWizardStepCard
            title="Plan options"
            description="Shoppers pick one. Each option has its own discount off the selling price. The default is selected first."
          >
            <div class="spe-option spe-option--head text-caption text-medium-emphasis" aria-hidden="true">
              <span>Deliver every</span>
              <span />
              <span>Discount</span>
              <span>Default</span>
              <span />
            </div>
            <v-radio-group v-model="form.defaultKey" hide-details aria-label="Default plan option" class="spe-options">
              <div v-for="(row, index) in form.options" :key="row.key" class="spe-option">
                <v-text-field
                  v-model.number="row.count"
                  type="number"
                  min="1"
                  prefix="Every"
                  :aria-label="`Plan option ${index + 1}: interval`"
                  :error-messages="showOptionErrors && countError(row) ? [countError(row)] : []"
                />
                <v-select
                  v-model="row.unit"
                  :items="UNIT_OPTIONS"
                  :aria-label="`Plan option ${index + 1}: unit`"
                />
                <v-text-field
                  v-model.number="row.discountPct"
                  type="number"
                  min="0"
                  :max="MAX_DISCOUNT_PCT"
                  suffix="% off"
                  :aria-label="`Plan option ${index + 1}: discount`"
                  :error-messages="showOptionErrors && discountError(row) ? [discountError(row)] : []"
                />
                <v-radio
                  :value="row.key"
                  class="spe-option__default"
                  :aria-label="`Make plan option ${index + 1} the default`"
                />
                <v-btn
                  icon="trash-2"
                  variant="text"
                  density="comfortable"
                  :disabled="form.options.length <= 1"
                  :aria-label="`Remove plan option ${index + 1}`"
                  @click="removeOption(row.key)"
                />
              </div>
            </v-radio-group>
            <div class="d-flex align-center ga-3 mt-3">
              <v-btn
                variant="text"
                prepend-icon="plus"
                class="text-none"
                :disabled="form.options.length >= MAX_OPTIONS"
                @click="addOption"
              >
                Add plan option
              </v-btn>
              <span v-if="form.options.length >= MAX_OPTIONS" class="text-caption text-medium-emphasis">
                Up to {{ MAX_OPTIONS }} plan options
              </span>
            </div>
          </MpWizardStepCard>
        </div>

        <aside class="spe-aside" aria-label="Shopper preview">
          <v-card variant="flat" border rounded="lg" class="mp-card-inset spe-preview" aria-live="polite">
            <div>
              <h2 class="text-subtitle-1 font-weight-bold">Shopper preview</h2>
              <p class="text-caption text-medium-emphasis mb-0">
                On the product page for {{ previewProduct.name }}, ${{ previewProduct.price }}
              </p>
            </div>

            <div class="spe-pdp">
              <div class="spe-pdp__choice">
                <v-icon size="small" class="text-medium-emphasis" icon="circle" />
                <span class="flex-grow-1 text-body-2">One-time purchase</span>
                <span class="text-body-2">${{ previewProduct.price }}</span>
              </div>

              <div class="spe-pdp__choice spe-pdp__choice--on">
                <v-icon size="small" color="primary" icon="circle-dot" />
                <span class="flex-grow-1 text-body-2 font-weight-medium">{{ previewLabel }}</span>
                <span v-if="previewMaxPct > 0" class="text-caption font-weight-medium text-primary">
                  Save up to {{ previewMaxPct }}%
                </span>
              </div>

              <ul class="spe-pdp__options" aria-label="Plan options shoppers see">
                <li
                  v-for="o in previewOptions"
                  :key="o.key"
                  class="spe-pdp__option"
                  :class="{ 'spe-pdp__option--on': o.isDefault }"
                >
                  <div class="flex-grow-1">
                    <div class="text-body-2" :class="{ 'font-weight-medium': o.isDefault }">{{ o.label }}</div>
                    <div class="text-caption text-medium-emphasis">
                      {{ o.pct > 0 ? `${o.pct}% off` : 'No discount' }}{{ o.isDefault ? ' · Selected first' : '' }}
                    </div>
                  </div>
                  <div class="text-end">
                    <div class="text-body-2 font-weight-medium">{{ o.price }}</div>
                    <div v-if="o.pct > 0" class="text-caption text-medium-emphasis text-decoration-line-through">
                      ${{ previewProduct.price }}
                    </div>
                  </div>
                </li>
              </ul>
              <p v-if="!previewOptions.length" class="text-caption text-medium-emphasis mb-0">
                Add a valid plan option to see it here.
              </p>
              <p v-if="store.blockSettings.policyText" class="text-caption text-medium-emphasis mb-0">
                {{ store.blockSettings.policyText }}
              </p>
            </div>

            <p v-if="!form.active" class="text-caption text-medium-emphasis mb-0">
              This plan is inactive, so shoppers won't see it until you activate it.
            </p>
          </v-card>
        </aside>
      </div>

      <MpWizardStepCard
        title="Products"
        :description="`Add the products and variants shoppers can subscribe to with this plan. A product can have up to ${MAX_PLANS_PER_PRODUCT} plans.`"
      >
        <!-- On this plan: what the plan covers now, before Save. -->
        <section class="spe-onplan" aria-labelledby="spe-onplan-heading">
          <div class="d-flex flex-wrap align-center ga-3">
            <h3 id="spe-onplan-heading" class="text-subtitle-1 font-weight-bold">On this plan</h3>
            <span class="spe-onplan__count" aria-live="polite">
              {{ plural(planProducts.length, 'product') }} · {{ plural(planVariantCount, 'variant') }}
            </span>
            <span v-if="addedNotice" class="spe-onplan__added text-caption" role="status">
              <v-icon size="14" icon="check" /> {{ addedNotice }}
            </span>
            <span v-else-if="changeSummary" class="text-caption text-medium-emphasis">{{ changeSummary }}</span>
            <v-spacer />
            <v-btn v-if="planProducts.length" variant="text" size="small" class="text-none" @click="removeAllFromPlan">
              Remove all
            </v-btn>
          </div>

          <p v-if="!planProducts.length" class="spe-onplan__empty text-body-2 text-medium-emphasis">
            No products yet. Tick products below, or expand one to choose its variants, then select <strong>Add to plan</strong>.
          </p>

          <ul v-else class="spe-onplan__list">
            <li v-for="p in planProductsShown" :key="p.productId" class="spe-onplan__item">
              <div class="spe-onplan__row">
                <div class="flex-grow-1 min-w-0">
                  <div class="text-body-2 font-weight-medium">{{ productById.get(p.productId)?.name }}</div>
                  <div class="text-caption text-medium-emphasis">
                    {{ productById.get(p.productId)?.sku }} · {{ coverageLabel(p) }}
                  </div>
                  <div v-if="p.excluded.length && otherPlansOf(p.productId) > 0" class="text-caption spe-onplan__shared">
                    These variants also apply to its {{ plural(otherPlansOf(p.productId), 'other plan') }}
                  </div>
                </div>
                <v-btn
                  v-if="variantsOf(p.productId).length"
                  variant="text"
                  size="small"
                  class="text-none"
                  :aria-expanded="editingVariants === p.productId"
                  @click="editingVariants = editingVariants === p.productId ? null : p.productId"
                >
                  {{ editingVariants === p.productId ? 'Done' : 'Edit variants' }}
                </v-btn>
                <v-btn
                  icon="x"
                  variant="text"
                  density="comfortable"
                  size="small"
                  :aria-label="`Remove ${productById.get(p.productId)?.name} from this plan`"
                  @click="removeFromPlan(p.productId)"
                />
              </div>
              <div v-if="editingVariants === p.productId" class="spe-onplan__variants">
                <v-checkbox
                  v-for="v in variantsOf(p.productId)"
                  :key="v.id"
                  :model-value="!p.excluded.includes(v.id)"
                  :disabled="!p.excluded.includes(v.id) && variantCountOf(p.productId, p.excluded) === 1"
                  :label="`${v.title} · $${v.price}`"
                  density="compact"
                  hide-details
                  @update:model-value="setPlanVariant(p, v.id, $event)"
                />
                <p class="text-caption text-medium-emphasis mb-0">
                  Keep at least one variant. To take them all off, remove the product.
                  <template v-if="otherPlansOf(p.productId) > 0">
                    Variant choices apply to every plan on this product.
                  </template>
                </p>
              </div>
            </li>
          </ul>
          <v-btn
            v-if="planProducts.length > SUMMARY_LIMIT"
            variant="text"
            size="small"
            class="text-none mt-1"
            @click="showAllOnPlan = !showAllOnPlan"
          >
            {{ showAllOnPlan ? 'Show fewer' : `Show all ${planProducts.length}` }}
          </v-btn>
        </section>

        <v-divider class="my-5" />

        <h3 class="text-subtitle-1 font-weight-bold mb-3">Add products</h3>
        <div class="spe-filters">
          <!-- hide-details on these toolbar-style filters is deliberate: they never validate. -->
          <v-text-field
            v-model="productSearch"
            prepend-inner-icon="search"
            placeholder="Search name or SKU"
            aria-label="Search products"
            clearable
            hide-details
            class="spe-filters__search"
          />
          <v-select
            v-model="collection"
            :items="collectionOptions"
            placeholder="All collections"
            aria-label="Filter by collection"
            clearable
            hide-details
          />
          <v-select
            v-model="tag"
            :items="tagOptions"
            placeholder="All tags"
            aria-label="Filter by tag"
            clearable
            hide-details
          />
          <v-select
            v-model="productType"
            :items="typeOptions"
            placeholder="All types"
            aria-label="Filter by type"
            clearable
            hide-details
          />
        </div>

        <div class="spe-addbar" :class="{ 'spe-addbar--on': picked.length }">
          <span class="text-body-2" aria-live="polite">
            <template v-if="picked.length">
              <strong>{{ plural(picked.length, 'product') }} selected</strong> · {{ plural(pickedVariantCount, 'variant') }}
            </template>
            <template v-else>Tick products to add. Expand a product to pick only some variants.</template>
          </span>
          <v-spacer />
          <v-btn v-if="picked.length" variant="text" size="small" class="text-none" @click="clearPicked">Clear</v-btn>
          <v-btn
            color="primary"
            variant="flat"
            prepend-icon="plus"
            class="text-none"
            :disabled="!picked.length"
            @click="addPicked"
          >
            Add to plan
          </v-btn>
        </div>

        <MpAlert v-if="blockedInFilter > 0" tone="info" class="mb-3">
          {{ plural(blockedInFilter, 'product') }} already {{ blockedInFilter === 1 ? 'has' : 'have' }}
          {{ MAX_PLANS_PER_PRODUCT }} other plans and can't be added.
        </MpAlert>

        <v-data-table
          v-model="picked"
          v-model:expanded="expanded"
          :headers="productHeaders"
          :items="filteredProducts"
          item-value="id"
          item-selectable="selectable"
          show-select
          show-expand
          hover
          density="comfortable"
          :items-per-page="10"
          class="spe-table"
        >
          <template #header.data-table-select>
            <v-checkbox-btn
              :model-value="allFilteredSelected"
              :indeterminate="someFilteredSelected"
              :disabled="!filteredSelectable.length"
              :aria-label="`Select all ${plural(filteredSelectable.length, 'product')} that match`"
              @update:model-value="toggleAllFiltered"
            />
          </template>

          <template #item.name="{ item }">
            <div class="py-2">
              <div class="d-flex align-center ga-2">
                <span class="text-body-2 font-weight-medium">{{ item.name }}</span>
                <span v-if="item.onPlan" class="spe-table__on">On this plan</span>
              </div>
              <div class="text-caption text-medium-emphasis">
                {{ item.sku }}<template v-if="item.variantCount"> · {{ plural(item.variantCount, 'variant') }}</template>
              </div>
            </div>
          </template>

          <template #item.publishStatus="{ item }">
            <MpStatusChip :status="item.publishStatus" type="general" size="sm" />
          </template>

          <template #item.price="{ item }">
            <span class="text-body-2">${{ item.price }}</span>
          </template>

          <template #item.otherPlans="{ item }">
            <span v-if="item.full && !item.onPlan" class="text-caption text-medium-emphasis">
              Has {{ MAX_PLANS_PER_PRODUCT }} other plans
            </span>
            <span v-else class="text-body-2">{{ item.otherPlans }}</span>
          </template>

          <template #item.data-table-expand="{ item, internalItem, isExpanded, toggleExpand }">
            <v-btn
              v-if="item.variantCount && item.selectable"
              :icon="isExpanded(internalItem) ? 'chevron-up' : 'chevron-down'"
              variant="text"
              density="comfortable"
              size="small"
              :aria-label="`${isExpanded(internalItem) ? 'Hide' : 'Choose'} variants of ${item.name}`"
              :aria-expanded="isExpanded(internalItem)"
              @click="toggleExpand(internalItem)"
            />
          </template>

          <template #expanded-row="{ columns, item }">
            <tr class="spe-table__variants-row">
              <td :colspan="columns.length">
                <div class="spe-table__variants" role="group" :aria-label="`Variants of ${item.name}`">
                  <v-checkbox
                    v-for="v in variantsOf(item.id)"
                    :key="v.id"
                    :model-value="isVariantPicked(item.id, v.id)"
                    :label="`${v.title} · $${v.price}`"
                    density="compact"
                    hide-details
                    @update:model-value="pickVariant(item.id, v.id, $event)"
                  />
                </div>
              </td>
            </tr>
          </template>

          <template #no-data>
            <MpEmptyState
              v-if="hasProductFilters"
              icon="search-x"
              title="No products match"
              description="Try a different search or filter."
              action-label="Clear filters"
              @action="clearProductFilters"
            />
            <MpEmptyState
              v-else
              icon="package"
              title="No products yet"
              description="Add products to your catalogue, then come back to assign this plan."
            />
          </template>
        </v-data-table>
      </MpWizardStepCard>
    </div>

    <template #footerStart>
      <v-btn variant="text" class="text-none" @click="cancel">Cancel</v-btn>
    </template>
    <template #footer>
      <v-btn
        v-if="!notFound"
        color="primary"
        variant="flat"
        class="text-none"
        prepend-icon="check"
        :disabled="attempted && !isValid"
        @click="save"
      >
        {{ isEdit ? 'Save changes' : 'Create plan' }}
      </v-btn>
    </template>
  </MpWizardShell>

  <MpConfirmDialog
    v-model="confirmLeave"
    danger
    :title="leaveTitle"
    :message="leaveMessage"
    :confirm-label="leaveConfirmLabel"
    @confirm="discardAndLeave"
  />
</template>

<style scoped lang="scss">
.spe-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) var(--mp-layout-previewPanelWidth);
  gap: var(--mp-space-20);
  align-items: start;
}

.spe-aside {
  position: sticky;
  top: 0;
}

/* Plan option rows: interval · unit · discount · default · remove. */
.spe-option {
  display: grid;
  grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr) minmax(0, 1fr) var(--mp-space-64) var(--mp-component-control-height);
  gap: var(--mp-space-8);
  align-items: start;
}

.spe-option--head {
  margin-bottom: var(--mp-space-6);
}

.spe-options :deep(.v-selection-control-group) {
  display: flex;
  flex-direction: column;
  gap: var(--mp-space-12);
}

/* Vuetify places a selection control in a named grid area; keep it in its own cell. */
.spe-option .spe-option__default {
  grid-area: auto;
  flex: none;
  justify-content: center;
  min-height: var(--mp-component-control-height);
}

.spe-preview {
  display: flex;
  flex-direction: column;
  gap: var(--mp-space-16);
}

.spe-pdp {
  display: flex;
  flex-direction: column;
  gap: var(--mp-space-8);
}

.spe-pdp__choice {
  display: flex;
  align-items: center;
  gap: var(--mp-space-8);
  padding: var(--mp-space-10) var(--mp-space-12);
  border: 1px solid var(--border-subtle);
  border-radius: var(--mp-radius-8);
}

.spe-pdp__choice--on {
  border-color: rgb(var(--v-theme-primary));
}

.spe-pdp__options {
  list-style: none;
  margin: 0;
  padding: 0 0 0 var(--mp-space-24);
  display: flex;
  flex-direction: column;
  gap: var(--mp-space-6);
}

.spe-pdp__option {
  display: flex;
  align-items: center;
  gap: var(--mp-space-8);
  padding: var(--mp-space-8) var(--mp-space-12);
  border: 1px solid var(--border-subtle);
  border-radius: var(--mp-radius-8);
}

.spe-pdp__option--on {
  border-color: rgb(var(--v-theme-primary));
}

.spe-filters {
  display: grid;
  grid-template-columns: minmax(0, 2fr) repeat(3, minmax(0, 1fr));
  gap: var(--mp-space-8);
}

.spe-onplan__count {
  padding: 2px var(--mp-space-8);
  border-radius: 999px;
  background: rgba(var(--v-theme-primary), 0.1);
  color: rgb(var(--v-theme-primary));
  font-size: 0.8125rem;
  font-weight: 600;
}

.spe-onplan__added {
  display: inline-flex;
  align-items: center;
  gap: var(--mp-space-4);
  color: rgb(var(--v-theme-success));
  font-weight: 600;
}

.spe-onplan__empty {
  margin: var(--mp-space-12) 0 0;
  padding: var(--mp-space-16);
  border: 1px dashed var(--border-subtle);
  border-radius: var(--mp-radius-8);
}

.spe-onplan__list {
  list-style: none;
  margin: var(--mp-space-12) 0 0;
  padding: 0;
  border: 1px solid var(--border-subtle);
  border-radius: var(--mp-radius-8);
}

.spe-onplan__item + .spe-onplan__item {
  border-top: 1px solid var(--border-subtle);
}

.spe-onplan__row {
  display: flex;
  align-items: center;
  gap: var(--mp-space-8);
  padding: var(--mp-space-8) var(--mp-space-8) var(--mp-space-8) var(--mp-space-16);
}

.spe-onplan__shared {
  color: rgb(var(--v-theme-warning));
}

.spe-onplan__variants {
  display: flex;
  flex-direction: column;
  gap: var(--mp-space-4);
  padding: 0 var(--mp-space-16) var(--mp-space-12);
}

.spe-addbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--mp-space-8);
  margin: var(--mp-space-16) 0 var(--mp-space-12);
  padding: var(--mp-space-8) var(--mp-space-8) var(--mp-space-8) var(--mp-space-16);
  border: 1px solid var(--border-subtle);
  border-radius: var(--mp-radius-8);
}

.spe-addbar--on {
  border-color: rgb(var(--v-theme-primary));
  background: rgba(var(--v-theme-primary), 0.06);
}

.spe-table__on {
  padding: 0 var(--mp-space-6);
  border-radius: 999px;
  background: rgba(var(--v-theme-success), 0.12);
  color: rgb(var(--v-theme-success));
  font-size: 0.75rem;
  font-weight: 600;
}

.spe-table__variants {
  display: flex;
  flex-wrap: wrap;
  gap: var(--mp-space-4) var(--mp-space-24);
  padding: var(--mp-space-4) 0 var(--mp-space-8) var(--mp-space-64);
}

@media (max-width: ($mp-layout-breakpointSplit - 0.02px)) {
  .spe-layout {
    grid-template-columns: minmax(0, 1fr);
  }

  .spe-aside {
    position: static;
  }

  .spe-filters {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  }

  .spe-filters__search {
    grid-column: 1 / -1;
  }
}
</style>
