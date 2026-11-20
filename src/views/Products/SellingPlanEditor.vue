<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import MpWizardShell from '@/components/MpWizardShell.vue'
import MpWizardStepCard from '@/components/MpWizardStepCard.vue'
import MpFormGrid from '@/components/MpFormGrid.vue'
import MpAlert from '@/components/MpAlert.vue'
import MpConfirmDialog from '@/components/MpConfirmDialog.vue'
import MpEmptyState from '@/components/MpEmptyState.vue'
import MpStatusChip from '@/components/MpStatusChip.vue'
import MpSegmentedControl from '@/components/MpSegmentedControl.vue'
import { optionLabel, plural } from '@/components/sellingPlans/planCopy'
import { useDirtyLeaveGuard } from '@/composables/useDirtyLeaveGuard'
import { useCommerceStore, type PublishStatus } from '@/stores/useCommerce'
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

/** Products on this plan when the page opened (empty for a new plan). */
const initialProductIds = planId.value
  ? store.assignments.filter((a) => a.planIds.includes(planId.value!)).map((a) => a.productId)
  : []

const form = ref(initialForm())
const selectedIds = ref<number[]>([...initialProductIds])

function snapshot(): string {
  return JSON.stringify({ form: form.value, products: [...selectedIds.value].sort((a, b) => a - b) })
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

interface ProductRow {
  id: number
  name: string
  sku: string
  price: string
  publishStatus: PublishStatus
  productType: string
  /** Plans the product has besides this one. */
  otherPlans: number
  selectable: boolean
}

/** Products already on the plan list first, so an edit opens on what the plan covers. */
const orderedProducts = computed(() => [
  ...commerce.products.filter((p) => initialProductIds.includes(p.id)),
  ...commerce.products.filter((p) => !initialProductIds.includes(p.id)),
])

const productRows = computed<ProductRow[]>(() => orderedProducts.value.map((p) => {
  const ids = store.assignmentFor(p.id)?.planIds ?? []
  const otherPlans = ids.filter((id) => id !== planId.value).length
  return {
    id: p.id,
    name: p.name,
    sku: p.sku,
    price: p.price,
    publishStatus: p.publishStatus,
    productType: p.productType,
    otherPlans,
    // A product already on this plan always stays removable.
    selectable: otherPlans < MAX_PLANS_PER_PRODUCT || selectedIds.value.includes(p.id),
  }
}))

const productSearch = ref('')
const collection = ref<string | null>(null)
const tag = ref<string | null>(null)
const productType = ref<string | null>(null)
const view = ref<'all' | 'selected'>('all')

const collectionOptions = computed(() => [...new Set(commerce.products.flatMap((p) => p.collections))].sort())
const tagOptions = computed(() => [...new Set(commerce.products.flatMap((p) => p.tags ?? []))].sort())
const typeOptions = computed(() => [...new Set(commerce.products.map((p) => p.productType))].sort())

const viewItems = computed(() => [
  { value: 'all', label: 'All products' },
  { value: 'selected', label: `Selected (${selectedIds.value.length})` },
])

const hasProductFilters = computed(() =>
  !!productSearch.value.trim() || !!collection.value || !!tag.value || !!productType.value)

const filteredProducts = computed(() => {
  const term = productSearch.value.trim().toLowerCase()
  const byId = new Map(commerce.products.map((p) => [p.id, p]))
  return productRows.value.filter((row) => {
    const p = byId.get(row.id)!
    if (view.value === 'selected' && !selectedIds.value.includes(row.id)) return false
    if (term && !row.name.toLowerCase().includes(term) && !row.sku.toLowerCase().includes(term)) return false
    if (collection.value && !p.collections.includes(collection.value)) return false
    if (tag.value && !(p.tags ?? []).includes(tag.value)) return false
    if (productType.value && p.productType !== productType.value) return false
    return true
  })
})

/** Select-all works on every filtered product (all pages), not just the visible page. */
const filteredSelectable = computed(() => filteredProducts.value.filter((r) => r.selectable).map((r) => r.id))
const allFilteredSelected = computed(() =>
  filteredSelectable.value.length > 0 && filteredSelectable.value.every((id) => selectedIds.value.includes(id)))
const someFilteredSelected = computed(() =>
  !allFilteredSelected.value && filteredSelectable.value.some((id) => selectedIds.value.includes(id)))
const blockedInFilter = computed(() => filteredProducts.value.filter((r) => !r.selectable).length)

function toggleAllFiltered(on: boolean | null) {
  const ids = new Set(selectedIds.value)
  for (const id of filteredSelectable.value) {
    if (on) ids.add(id)
    else ids.delete(id)
  }
  selectedIds.value = [...ids]
}

function clearProductFilters() {
  productSearch.value = ''
  collection.value = null
  tag.value = null
  productType.value = null
}

function clearSelection() {
  selectedIds.value = []
  view.value = 'all'
}

const toAdd = computed(() => selectedIds.value.filter((id) => !initialProductIds.includes(id)))
const toRemove = computed(() => initialProductIds.filter((id) => !selectedIds.value.includes(id)))
const changeSummary = computed(() => {
  if (!isEdit.value) return ''
  const parts: string[] = []
  if (toAdd.value.length) parts.push(`${toAdd.value.length} to add`)
  if (toRemove.value.length) parts.push(`${toRemove.value.length} to remove`)
  return parts.length ? `${parts.join(', ')} when you save` : ''
})

const productHeaders = [
  { title: 'Product', key: 'name', sortable: true, minWidth: '220px' },
  { title: 'Status', key: 'publishStatus', sortable: true },
  { title: 'Type', key: 'productType', sortable: true },
  { title: 'Price', key: 'price', sortable: false, align: 'end' as const },
  { title: 'Other plans', key: 'otherPlans', sortable: true, align: 'end' as const },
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
        :description="`Choose the products shoppers can subscribe to with this plan. A product can have up to ${MAX_PLANS_PER_PRODUCT} plans.`"
      >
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

        <div class="d-flex flex-wrap align-center ga-3 mt-4 mb-3">
          <MpSegmentedControl
            :model-value="view"
            :items="viewItems"
            size="sm"
            ariaLabel="Show products"
            @update:model-value="(v) => (view = v === 'selected' ? 'selected' : 'all')"
          />
          <span class="text-body-2 font-weight-medium" aria-live="polite">
            {{ plural(selectedIds.length, 'product') }} selected
          </span>
          <span v-if="changeSummary" class="text-caption text-medium-emphasis">{{ changeSummary }}</span>
          <v-spacer />
          <v-btn
            v-if="selectedIds.length"
            variant="text"
            size="small"
            class="text-none"
            @click="clearSelection"
          >
            Clear selection
          </v-btn>
        </div>

        <MpAlert v-if="blockedInFilter > 0" tone="info" class="mb-3">
          {{ plural(blockedInFilter, 'product') }} already {{ blockedInFilter === 1 ? 'has' : 'have' }}
          {{ MAX_PLANS_PER_PRODUCT }} other plans and can't be added.
        </MpAlert>

        <v-data-table
          v-model="selectedIds"
          :headers="productHeaders"
          :items="filteredProducts"
          item-value="id"
          item-selectable="selectable"
          show-select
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
              <div class="text-body-2 font-weight-medium">{{ item.name }}</div>
              <div class="text-caption text-medium-emphasis">{{ item.sku }}</div>
            </div>
          </template>

          <template #item.publishStatus="{ item }">
            <MpStatusChip :status="item.publishStatus" type="general" size="sm" />
          </template>

          <template #item.price="{ item }">
            <span class="text-body-2">${{ item.price }}</span>
          </template>

          <template #item.otherPlans="{ item }">
            <span v-if="!item.selectable" class="text-caption text-medium-emphasis">
              Has {{ MAX_PLANS_PER_PRODUCT }} other plans
            </span>
            <span v-else class="text-body-2">{{ item.otherPlans }}</span>
          </template>

          <template #no-data>
            <MpEmptyState
              v-if="view === 'selected' && !selectedIds.length"
              icon="package"
              title="No products selected"
              description="Switch to All products and tick the ones this plan applies to."
            />
            <MpEmptyState
              v-else-if="hasProductFilters"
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
