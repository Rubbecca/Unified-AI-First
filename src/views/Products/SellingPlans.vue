<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import MpPageHeader from '@/components/MpPageHeader.vue'
import MpFilterTabs from '@/components/MpFilterTabs.vue'
import MpDataTableToolbar from '@/components/MpDataTableToolbar.vue'
import MpTableSkeleton from '@/components/MpTableSkeleton.vue'
import MpStatusChip from '@/components/MpStatusChip.vue'
import MpRowActionsMenu from '@/components/MpRowActionsMenu.vue'
import MpMenuItem from '@/components/MpMenuItem.vue'
import MpEmptyState from '@/components/MpEmptyState.vue'
import MpConfirmDialog from '@/components/MpConfirmDialog.vue'
import { defaultOptionCaption, discountRange, optionsSummary, planStatusLabel, plural } from '@/components/sellingPlans/planCopy'
import { useInitialLoad } from '@/composables/useInitialLoad'
import { useToast } from '@/composables/useToast'
import { maxDiscount, useSellingPlansStore, type SellingPlan } from '@/stores/useSellingPlans'

/**
 * Subscription plans ("selling plans"): subscribe and save for shoppers.
 * Not "product subscriptions" — MCC uses that for merchants buying Maropost
 * products. Data: src/stores/useSellingPlans.ts.
 */
const store = useSellingPlansStore()
const toast = useToast()
const route = useRoute()
const router = useRouter()
const accountId = computed(() => String(route.params.accountId ?? ''))
const { loading } = useInitialLoad()

// ── Tabs + search ──
const activeTab = ref('all')
const tabs = computed(() => [
  { label: 'All', key: 'all', count: store.plans.length },
  { label: 'Active', key: 'active', count: store.plans.filter((p) => p.status === 'active').length },
  { label: 'Inactive', key: 'inactive', count: store.plans.filter((p) => p.status === 'inactive').length },
])
const search = ref('')

interface PlanRow extends SellingPlan {
  products: number
  subscribers: number
  /** Highest option discount, for sorting the Discount column. */
  discount: number
}

const rows = computed<PlanRow[]>(() => store.plans.map((p) => ({
  ...p,
  products: store.productCountForPlan(p.id),
  subscribers: store.activeSubscriberCount(p.id),
  discount: maxDiscount(p),
})))

const filteredRows = computed(() => {
  const term = search.value.trim().toLowerCase()
  return rows.value.filter((p) => {
    if (activeTab.value !== 'all' && p.status !== activeTab.value) return false
    if (term && !p.name.toLowerCase().includes(term) && !p.shopperLabel.toLowerCase().includes(term)) return false
    return true
  })
})
const isFiltering = computed(() => !!search.value.trim() || activeTab.value !== 'all')

const headers = [
  { title: 'Plan', key: 'name', sortable: true, minWidth: '240px' },
  { title: 'Plan options', key: 'options', sortable: false },
  { title: 'Discount', key: 'discount', sortable: true, align: 'end' as const },
  { title: 'Products', key: 'products', sortable: true, align: 'end' as const },
  { title: 'Active subscribers', key: 'subscribers', sortable: true, align: 'end' as const },
  { title: 'Status', key: 'status', sortable: true },
  { title: 'Actions', key: 'actions', headerProps: { class: 'mp-th-sr' }, sortable: false, width: 56 },
]

// ── Create / edit: full-page editor (SellingPlanEditor.vue) ──
function openCreate() {
  router.push({ name: 'SellingPlanNew', params: { accountId: accountId.value } })
}
function openEdit(row: PlanRow) {
  router.push({ name: 'SellingPlanEdit', params: { accountId: accountId.value, planId: row.id } })
}

// Toast handed over by the editor after a save (same pattern as the product wizard).
const flashMessages: Record<string, string> = {
  'plan-created': 'Plan created',
  'plan-updated': 'Plan updated',
}
onMounted(() => {
  const flash = route.query.flash
  const key = Array.isArray(flash) ? flash[0] : flash
  if (key && flashMessages[key]) {
    toast.success(flashMessages[key]!)
    router.replace({ query: {} })
  }
})

// ── Activate / deactivate ──
const confirmDeactivate = ref(false)
const target = ref<PlanRow | null>(null)

function toggleStatus(row: PlanRow) {
  if (row.status === 'inactive') {
    store.setPlanStatus(row.id, 'active')
    toast.success(`${row.name} is active`)
    return
  }
  target.value = row
  confirmDeactivate.value = true
}

function doDeactivate() {
  if (!target.value || target.value.status === 'inactive') return
  store.setPlanStatus(target.value.id, 'inactive')
  toast.success(`${target.value.name} deactivated`)
}

const deactivateMessage = computed(() => {
  const t = target.value
  if (!t) return ''
  const subs = t.subscribers
    ? `${plural(t.subscribers, 'existing subscriber')} ${t.subscribers === 1 ? 'is' : 'are'} not affected and keep${t.subscribers === 1 ? 's' : ''} getting deliveries.`
    : 'No one is subscribed to it right now.'
  return `Shoppers will no longer see “${t.shopperLabel}” on the storefront. ${subs}`
})

// ── Delete ──
const confirmDelete = ref(false)
const confirmBlocked = ref(false)

function askDelete(row: PlanRow) {
  target.value = row
  if (row.subscribers > 0) confirmBlocked.value = true
  else confirmDelete.value = true
}

function doDelete() {
  if (!target.value) return
  if (store.deletePlan(target.value.id)) toast.success(`${target.value.name} deleted`)
}

const deleteMessage = computed(() => {
  const t = target.value
  if (!t) return ''
  const products = t.products ? ` It will be removed from ${plural(t.products, 'product')}.` : ''
  return `“${t.name}” will be permanently deleted.${products} This cannot be undone.`
})

const blockedMessage = computed(() => {
  const t = target.value
  if (!t) return ''
  const base = `“${t.name}” has ${plural(t.subscribers, 'active subscriber')}, so it can't be deleted.`
  return t.status === 'inactive'
    ? `${base} It is already inactive, so shoppers can't sign up to it. Existing subscribers keep their deliveries.`
    : `${base} Deactivate it instead: it disappears from the storefront and existing subscribers keep their deliveries.`
})

// ── Demo ──
const confirmReset = ref(false)
function doReset() {
  store.reset()
  toast.success('Demo data reset')
}
</script>

<template>
  <div class="h-100 d-flex flex-column ga-5">
    <MpPageHeader
      eyebrow="Commerce · Subscriptions"
      title="Subscription plans"
      subtitle="Let shoppers subscribe and save: they buy a product on a repeating schedule at a discount."
    >
      <template #actions>
        <v-btn color="primary" variant="flat" prepend-icon="plus" class="text-none" @click="openCreate">
          Create plan
        </v-btn>
        <MpRowActionsMenu ariaLabel="More actions">
          <MpMenuItem title="Reset demo data" icon="rotate-ccw" @click="confirmReset = true" />
        </MpRowActionsMenu>
      </template>
      <template #tabs>
        <MpFilterTabs v-model="activeTab" :tabs="tabs" aria-label="Filter plans by status" controls-id="plans-table" />
      </template>
    </MpPageHeader>

    <v-card id="plans-table" variant="flat" border rounded="lg" class="flex-grow-1 d-flex flex-column overflow-hidden">
      <MpDataTableToolbar
        v-model:search="search"
        title="Plans"
        search-placeholder="Search plans"
        :total-count="filteredRows.length"
      />

      <MpTableSkeleton v-if="loading" :rows="4" :columns="6" />

      <v-data-table
        v-else
        :headers="headers"
        :items="filteredRows"
        item-value="id"
        hover
        density="comfortable"
        :items-per-page="10"
        fixed-header
        class="flex-grow-1"
      >
        <template #item.name="{ item }">
          <div class="py-2">
            <button type="button" class="mp-link sp-name text-body-2 font-weight-medium" @click="openEdit(item)">
              {{ item.name }}
            </button>
            <div class="text-caption text-medium-emphasis">{{ item.shopperLabel }}</div>
          </div>
        </template>

        <template #item.options="{ item }">
          <div class="text-body-2">{{ optionsSummary(item.options) }}</div>
          <div v-if="item.options.length > 1" class="text-caption text-medium-emphasis">
            {{ defaultOptionCaption(item) }}
          </div>
        </template>

        <template #item.discount="{ item }">
          <span class="text-body-2">{{ discountRange(item) }}</span>
        </template>

        <template #item.products="{ item }">
          <span class="text-body-2">{{ item.products }}</span>
        </template>

        <template #item.subscribers="{ item }">
          <span class="text-body-2">{{ item.subscribers }}</span>
        </template>

        <template #item.status="{ item }">
          <MpStatusChip :status="planStatusLabel(item)" type="general" size="sm" />
        </template>

        <template #item.actions="{ item }">
          <div @click.stop>
            <MpRowActionsMenu ariaLabel="Plan actions" :itemLabel="item.name">
              <MpMenuItem title="Edit" icon="pencil" @click="openEdit(item)" />
              <MpMenuItem
                :title="item.status === 'active' ? 'Deactivate' : 'Activate'"
                :icon="item.status === 'active' ? 'circle-pause' : 'circle-play'"
                @click="toggleStatus(item)"
              />
              <v-divider class="my-1" />
              <MpMenuItem title="Delete" icon="trash-2" danger @click="askDelete(item)" />
            </MpRowActionsMenu>
          </div>
        </template>

        <template #no-data>
          <MpEmptyState
            v-if="isFiltering"
            icon="search-x"
            title="No plans match"
            description="Try a different search, or switch to All."
          />
          <MpEmptyState
            v-else
            emphasis="prominent"
            icon="repeat"
            title="No subscription plans yet"
            description="Create a plan to let shoppers subscribe and save on products they buy again and again."
            action-label="Create plan"
            action-icon="plus"
            @action="openCreate"
          />
        </template>
      </v-data-table>
    </v-card>

    <MpConfirmDialog
      v-model="confirmDeactivate"
      title="Deactivate this plan?"
      :message="deactivateMessage"
      confirm-label="Deactivate"
      @confirm="doDeactivate"
    />

    <MpConfirmDialog
      v-model="confirmBlocked"
      title="This plan can't be deleted"
      :message="blockedMessage"
      :confirm-label="target?.status === 'inactive' ? 'OK' : 'Deactivate instead'"
      cancel-label="Keep plan"
      @confirm="doDeactivate"
    />

    <MpConfirmDialog
      v-model="confirmDelete"
      title="Delete this plan?"
      :message="deleteMessage"
      confirm-label="Delete"
      danger
      @confirm="doDelete"
    />

    <MpConfirmDialog
      v-model="confirmReset"
      title="Reset demo data?"
      message="Plans, product assignments and shopper subscriptions go back to the demo seed. Your changes are lost."
      confirm-label="Reset"
      danger
      @confirm="doReset"
    />
  </div>
</template>

<style scoped>
.sp-name {
  background: none;
  border: 0;
  padding: 0;
  text-align: start;
  cursor: pointer;
}
</style>
