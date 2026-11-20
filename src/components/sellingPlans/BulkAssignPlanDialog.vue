<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import MpDialog from '@/components/MpDialog.vue'
import MpAlert from '@/components/MpAlert.vue'
import { useToast } from '@/composables/useToast'
import { MAX_PLANS_PER_PRODUCT, useSellingPlansStore } from '@/stores/useSellingPlans'
import { discountSummary, plural } from './planCopy'

/**
 * Products list bulk action: add subscription plan(s) to the selected products.
 * Keeps each product's other plans; a product never goes past the plan limit.
 */
const props = defineProps<{ productIds: number[] }>()
const open = defineModel<boolean>({ default: false })
const emit = defineEmits<{ applied: [] }>()

const store = useSellingPlansStore()
const toast = useToast()
const planIds = ref<string[]>([])

watch(open, (v) => { if (v) planIds.value = [] })

const planItems = computed(() => store.plans.map((p) => ({
  title: p.status === 'active' ? p.name : `${p.name} (inactive)`,
  subtitle: discountSummary(p),
  value: p.id,
  props: { disabled: p.status === 'inactive' && !planIds.value.includes(p.id) },
})))

/** Selected products where at least one chosen plan won't fit. */
const overLimit = computed(() => props.productIds.filter((id) => {
  const current = store.assignmentFor(id)?.planIds ?? []
  const merged = new Set([...current, ...planIds.value])
  return merged.size > MAX_PLANS_PER_PRODUCT
}).length)

function apply() {
  if (!planIds.value.length) return
  store.assignPlans(props.productIds, planIds.value, 'bulk')
  toast.success(`${plural(planIds.value.length, 'plan')} added to ${plural(props.productIds.length, 'product')}`)
  open.value = false
  emit('applied')
}
</script>

<template>
  <MpDialog
    v-model="open"
    title="Assign subscription plan"
    :subtitle="`Applies to ${plural(productIds.length, 'selected product')}`"
    size="sm"
  >
    <v-select
      v-model="planIds"
      :items="planItems"
      item-props
      label="Plans *"
      placeholder="Choose plans"
      multiple
      chips
      closable-chips
      :hint="`Products keep their other plans. Up to ${MAX_PLANS_PER_PRODUCT} plans per product.`"
      persistent-hint
    />
    <MpAlert v-if="overLimit > 0" tone="warning">
      {{ plural(overLimit, 'product') }} would go over {{ MAX_PLANS_PER_PRODUCT }} plans.
      {{ overLimit === 1 ? 'It gets' : 'They get' }} only the plans that fit.
    </MpAlert>
    <p v-if="!store.plans.length" class="text-body-2 text-medium-emphasis mb-0">
      No plans yet. Create one on the Subscription plans page.
    </p>
    <template #footer>
      <v-btn variant="text" class="text-none" @click="open = false">Cancel</v-btn>
      <v-btn color="primary" variant="flat" class="text-none" :disabled="!planIds.length" @click="apply">Apply to selection</v-btn>
    </template>
  </MpDialog>
</template>
