<script setup lang="ts">
import { computed } from 'vue'
import MpFormSection from '@/components/MpFormSection.vue'
import MpFormField from '@/components/MpFormField.vue'
import type { ProductVariant } from '@/stores/useCommerce'
import {
  MAX_PLANS_PER_PRODUCT,
  useSellingPlansStore,
  type ProductPlanAssignment,
} from '@/stores/useSellingPlans'
import { discountSummary } from './planCopy'

/**
 * Product editor › Subscriptions. Edits a product's selling-plan assignment in
 * memory; the editor's own Save persists it (store.setAssignment).
 */
export type SubscriptionDraft = Omit<ProductPlanAssignment, 'productId'>

const props = defineProps<{
  /** Real variants only (detail.variantsList). Empty = single default variant. */
  variants: ProductVariant[]
  accountId: string
}>()

const model = defineModel<SubscriptionDraft>({ required: true })

const store = useSellingPlansStore()

const planItems = computed(() => {
  const full = model.value.planIds.length >= MAX_PLANS_PER_PRODUCT
  return store.plans.map((p) => {
    const selected = model.value.planIds.includes(p.id)
    const inactive = p.status === 'inactive'
    return {
      title: inactive ? `${p.name} (inactive)` : p.name,
      subtitle: discountSummary(p),
      value: p.id,
      // Inactive plans can't be newly attached; one already attached stays removable.
      props: { disabled: !selected && (inactive || full) },
    }
  })
})

const planIds = computed({
  get: () => model.value.planIds,
  set: (ids: string[]) => { model.value = { ...model.value, planIds: ids.slice(0, MAX_PLANS_PER_PRODUCT) } },
})

const purchaseOption = computed({
  get: () => model.value.purchaseOption,
  set: (v) => { model.value = { ...model.value, purchaseOption: v } },
})

function offered(variantId: number): boolean {
  return !model.value.excludedVariantIds.includes(variantId)
}

function setOffered(variantId: number, on: boolean | null) {
  const rest = model.value.excludedVariantIds.filter((id) => id !== variantId)
  model.value = { ...model.value, excludedVariantIds: on ? rest : [...rest, variantId] }
}

const hasPlans = computed(() => model.value.planIds.length > 0)
const allExcluded = computed(() =>
  props.variants.length > 0 && props.variants.every((v) => !offered(v.id)))
const plansRoute = computed(() => ({ name: 'SellingPlans', params: { accountId: props.accountId } }))
</script>

<template>
  <v-card variant="flat" border rounded="lg" class="psc-card">
    <MpFormSection
      :heading-level="2"
      title="Subscriptions"
      description="Let shoppers subscribe and save on this product."
    />

    <v-select
      v-model="planIds"
      :items="planItems"
      item-props
      label="Subscription plans"
      placeholder="Choose up to 3 plans"
      multiple
      chips
      closable-chips
      :hint="`Up to ${MAX_PLANS_PER_PRODUCT} plans per product`"
      persistent-hint
    />

    <p v-if="!hasPlans" class="text-body-2 text-medium-emphasis mb-0">
      No plans attached. Shoppers can only buy this product once.
      <RouterLink :to="plansRoute" class="mp-link">Manage subscription plans</RouterLink>
    </p>

    <template v-else>
      <MpFormField label="Purchase options">
        <template #default="{ labelId }">
          <v-radio-group v-model="purchaseOption" hide-details :aria-labelledby="labelId">
            <v-radio label="One-time and subscription" value="both" />
            <v-radio label="Subscription only" value="subscription_only" />
          </v-radio-group>
        </template>
      </MpFormField>

      <MpFormField
        v-if="variants.length"
        label="Offer subscription on"
        :error="allExcluded ? 'No variant offers a subscription. Tick at least one, or remove the plans.' : undefined"
      >
        <template #default="{ labelId }">
          <div role="group" :aria-labelledby="labelId" class="d-flex flex-column">
            <v-checkbox
              v-for="v in variants"
              :key="v.id"
              :model-value="offered(v.id)"
              :label="v.title"
              hide-details
              @update:model-value="(on: boolean | null) => setOffered(v.id, on)"
            />
          </div>
        </template>
      </MpFormField>

      <RouterLink :to="plansRoute" class="mp-link text-body-2 align-self-start">Manage subscription plans</RouterLink>
    </template>
  </v-card>
</template>

<style scoped>
.psc-card {
  padding: var(--mp-component-card-padding);
  display: flex;
  flex-direction: column;
  gap: var(--mp-component-card-gap);
}
</style>
