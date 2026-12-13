<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import MpAlert from '@/components/MpAlert.vue'
import MpDialog from '@/components/MpDialog.vue'
import MpOptionCard from '@/components/MpOptionCard.vue'
import MpRowActionsMenu from '@/components/MpRowActionsMenu.vue'
import MpMenuItem from '@/components/MpMenuItem.vue'
import ScopeBadge from '@/components/sellingPlans/ScopeBadge.vue'
import { useToast } from '@/composables/useToast'
import { formatDate, useSellingPlansStore } from '@/stores/useSellingPlans'
import { TEMPLATE_INFO, latestVersion, useSubscriptionOpsStore } from '@/stores/useSubscriptionOps'
import type { RenewalRule, RuleTemplate } from '@/stores/useSubscriptionOps'

// Renewal rules (automation): each rule is attached to a plan or variant and
// changes a subscription after a charge is processed. One rule attaches per
// subscription at sign-up: the first active match by priority.

const ops = useSubscriptionOpsStore()
const plans = useSellingPlansStore()
const route = useRoute()
const router = useRouter()
const toast = useToast()
const base = computed(() => `/commerce/${route.params.accountId}/subscriptions`)

onMounted(() => {
  const flash = route.query.flash
  if (flash === 'created') toast.success('Rule created')
  if (flash === 'version') toast.success(`New version saved. Existing subscribers keep their version.`)
  if (flash === 'saved') toast.success('Rule saved')
  if (flash) void router.replace({ query: {} })
})

function triggerText(r: RenewalRule): string {
  const product = ops.productTitle(r.trigger.productId, r.trigger.variantId)
  const plan = r.trigger.planId ? plans.planById(r.trigger.planId)?.name ?? r.trigger.planId : 'any plan'
  return `${product} · ${plan}`
}

function versionSplit(r: RenewalRule): string {
  const on = ops.subscribersOn(r.id)
  if (r.versions.length === 1) return `v1`
  const counts = r.versions.map((v) => `v${v.version}: ${on.filter((s) => (s.ruleVersion ?? 1) === v.version).length}`)
  return counts.join(' · ')
}

function counts(r: RenewalRule): { running: number; done: number } {
  const on = ops.subscribersOn(r.id)
  return { running: on.filter((s) => !s.ruleEnded).length, done: on.filter((s) => s.ruleEnded).length }
}

function stepsSummary(r: RenewalRule): string {
  const v = latestVersion(r)
  const parts = v.steps.map((s) => `After order ${s.afterOrder}: ${s.actions.map((a) => ops.actionText(a)).join(', ')}`)
  return parts.join(' · ') + (v.loop ? ' · loops' : '')
}

function toggle(r: RenewalRule): void {
  ops.setRuleStatus(r.id, r.status === 'active' ? 'paused' : 'active')
  toast.success(`${r.name} ${r.status === 'active' ? 'is active' : 'paused'}`)
}

function remove(r: RenewalRule): void {
  if (ops.deleteRule(r.id)) toast.success(`${r.name} deleted`)
  else toast.error(`${r.name} has subscribers on it. Pause it instead.`)
}

// ── Templates ──
const choosing = ref(false)
const templateOrder: RuleTemplate[] = ['starter_to_refill', 'trial_to_subscription', 'welcome_offer', 'fixed_sequence', 'ongoing_sequence', 'kit_unpacking', 'custom']
function start(t: RuleTemplate): void {
  choosing.value = false
  void router.push({ path: `${base.value}/rules/new`, query: { template: t } })
}

const settings = computed(() => ops.ruleSettings)
const active = computed(() => ops.rules.filter((r) => r.status === 'active').length)
</script>

<template>
  <div class="d-flex flex-column ga-5">
    <v-card variant="flat" border rounded="lg">
      <div class="d-flex flex-wrap align-center ga-3 pa-5 pb-3">
        <div class="flex-grow-1">
          <div class="d-flex align-center ga-2">
            <h2 class="text-h6 font-weight-bold">Renewal rules</h2>
            <ScopeBadge scope="P0" />
          </div>
          <p class="text-body-2 text-medium-emphasis mb-0">
            {{ active }} active. A rule changes a subscription after a charge is processed, for example the first order ships a can and renewals ship refills.
            One rule attaches per subscription at sign-up: the first active match, top to bottom.
          </p>
        </div>
        <v-btn color="primary" variant="flat" prepend-icon="plus" class="text-none" @click="choosing = true">Create rule</v-btn>
      </div>

      <v-table density="comfortable" class="rules-table">
        <thead>
          <tr>
            <th class="text-left" style="width: 96px">Priority</th>
            <th class="text-left">Rule</th>
            <th class="text-left">Template</th>
            <th class="text-left">Version</th>
            <th class="text-right">Subscribers</th>
            <th class="text-left">Status</th>
            <th class="text-left">Last run</th>
            <th class="text-left" style="width: 56px"><span class="d-sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(r, i) in ops.sortedRules" :key="r.id">
            <td>
              <div class="d-flex align-center ga-1">
                <span class="font-weight-bold">{{ i + 1 }}</span>
                <v-btn icon="chevron-up" size="x-small" variant="text" :disabled="i === 0" :aria-label="`Move ${r.name} up`" @click="ops.moveRule(r.id, -1)" />
                <v-btn icon="chevron-down" size="x-small" variant="text" :disabled="i === ops.sortedRules.length - 1" :aria-label="`Move ${r.name} down`" @click="ops.moveRule(r.id, 1)" />
              </div>
            </td>
            <td class="py-3">
              <router-link :to="`${base}/automation/rules/${r.id}`" class="font-weight-medium text-primary text-decoration-none">{{ r.name }}</router-link>
              <div class="text-caption text-medium-emphasis">When: {{ triggerText(r) }}</div>
              <div class="text-caption">{{ stepsSummary(r) }}</div>
              <div v-if="r.pilotNote" class="d-flex align-center ga-1 mt-1">
                <ScopeBadge scope="Pilot unknown" />
                <span class="text-caption text-medium-emphasis">{{ r.pilotNote }}</span>
              </div>
            </td>
            <td>
              <div class="d-flex align-center ga-1">
                <span class="text-body-2">{{ TEMPLATE_INFO[r.template].title }}</span>
                <ScopeBadge :scope="TEMPLATE_INFO[r.template].scope" />
              </div>
            </td>
            <td><span class="text-body-2">{{ versionSplit(r) }}</span></td>
            <td class="text-right">
              <div class="text-body-2 font-weight-medium">{{ counts(r).running }} in progress</div>
              <div class="text-caption text-medium-emphasis">{{ counts(r).done }} finished</div>
            </td>
            <td style="min-width: 140px">
              <v-switch
                :model-value="r.status === 'active'"
                color="primary"
                density="compact"
                hide-details
                inset
                :label="r.status === 'active' ? 'Active' : r.status === 'draft' ? 'Draft' : 'Paused'"
                :aria-label="`${r.name} active`"
                @update:model-value="toggle(r)"
              />
            </td>
            <td class="text-body-2">{{ r.lastRunAt ? formatDate(r.lastRunAt.slice(0, 10)) : 'Not yet' }}</td>
            <td>
              <MpRowActionsMenu :ariaLabel="`Actions for ${r.name}`">
                <MpMenuItem title="Edit" icon="pencil" @click="router.push(`${base}/automation/rules/${r.id}`)" />
                <MpMenuItem title="Delete" icon="trash-2" @click="remove(r)" />
              </MpRowActionsMenu>
            </td>
          </tr>
        </tbody>
      </v-table>
    </v-card>

    <v-card variant="flat" border rounded="lg" class="pa-5">
      <div class="d-flex align-center ga-2 mb-1">
        <h2 class="text-h6 font-weight-bold">Rule behaviour</h2>
        <span class="text-caption text-medium-emphasis">Needs a product decision. The proposed default is selected.</span>
      </div>
      <div class="rule-settings">
        <v-switch v-model="settings.skipDoesNotAdvance" color="primary" inset hide-details density="compact"
          label="A skipped order does not advance the rule step" />
        <p class="text-caption text-medium-emphasis rule-settings__hint">On: a shopper who skips order 2 still gets the order 2 change on their next real order. Off: the skip counts as an order.</p>
        <v-switch v-model="settings.productChangeEndsRule" color="primary" inset hide-details density="compact"
          label="A shopper changing product in the portal ends the rule for that subscription" />
        <p class="text-caption text-medium-emphasis rule-settings__hint">A merchant change always ends the rule, so the merchant’s choice isn’t swapped back.</p>
        <v-switch v-model="settings.rulesOnPrepaid" color="primary" inset hide-details density="compact"
          label="Rules work on prepaid plans" />
        <p class="text-caption text-medium-emphasis rule-settings__hint">
          <ScopeBadge scope="Pilot unknown" /> None of the pilot merchant’s plans are prepaid today, as far as we know.
        </p>
      </div>

      <v-divider class="my-4" />
      <div class="d-flex align-center ga-2 mb-2">
        <h3 class="text-subtitle-1 font-weight-bold">Mixed first order: 3-month supply</h3>
        <ScopeBadge scope="P0" />
      </div>
      <p class="text-body-2 text-medium-emphasis">The first box ships 1 can + 2 refills in one order. Renewals ship 3 refills. Choose how the first box is sold:</p>
      <v-radio-group v-model="settings.mixedFirstOrder" hide-details>
        <v-radio value="kit_sku">
          <template #label>
            <span><strong>Option A: starter-kit SKU.</strong> The first order is one SKU, Calm Blend Starter Kit (1 can + 2 refills). Rule “3-month: starter kit → 3 refills” swaps it after order 1. Simple for the warehouse; needs a kit SKU and stock.</span>
          </template>
        </v-radio>
        <v-radio value="mixed_delivery" class="mt-2">
          <template #label>
            <span><strong>Option B: mixed first delivery.</strong> The subscription is on the Can, quantity 3; the first order ships 1 can + 2 refills as two lines. Rule “3-month: first box → 3 refills” swaps to the Bag after order 1. No new SKU; the order carries two lines.</span>
          </template>
        </v-radio>
      </v-radio-group>
    </v-card>

    <MpAlert tone="info" title="Not built on purpose">
      A/B testing of journeys and a visual flow canvas are out of scope. Rules are a structured form with steps.
    </MpAlert>

    <MpDialog v-model="choosing" title="Start from a template" size="lg">
      <div class="template-grid">
        <MpOptionCard v-for="t in templateOrder" :key="t" :title="TEMPLATE_INFO[t].title" :description="TEMPLATE_INFO[t].description" @click="start(t)">
          <template #title-append>
            <ScopeBadge :scope="TEMPLATE_INFO[t].scope" />
          </template>
        </MpOptionCard>
      </div>
    </MpDialog>
  </div>
</template>

<style scoped>
.rules-table :deep(td) {
  vertical-align: top;
  padding-top: var(--mp-space-12) !important;
}
.rule-settings {
  display: flex;
  flex-direction: column;
  gap: var(--mp-space-4);
}
.rule-settings__hint {
  margin: 0 0 var(--mp-space-8) 60px;
}
.template-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: var(--mp-space-12);
}
</style>
