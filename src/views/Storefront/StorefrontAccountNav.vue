<script setup lang="ts">
import { inject, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { DEMO_SHOPPER } from '@/stores/useSellingPlans'
import StorefrontAnchor from './StorefrontAnchor.vue'
import { STOREFRONT } from './storefrontContext'
import { signIn, signOut } from './shopperSession'

// The shopper's account header and tabs (Orders, Subscriptions, Addresses).
// Opening My account signs the demo shopper in, so checkout knows them too.
// P4-8 — out of system on purpose, like the rest of the storefront.

defineProps<{ active: 'orders' | 'subscriptions' }>()

const router = useRouter()
const storefront = inject(STOREFRONT)!

onMounted(signIn)

function leave(): void {
  signOut()
  void router.push(storefront.link('/'))
}
</script>

<template>
  <header class="sf-acct-head">
    <h1 class="sf-page-title sf-acct-head__title">My account</h1>
    <p class="sf-muted sf-acct-head__who">
      Signed in as {{ DEMO_SHOPPER.name }} ·
      <button type="button" class="sf-acct-head__out" @click="leave">Sign out</button>
    </p>
  </header>

  <nav class="sf-acct-tabs" aria-label="Account">
    <StorefrontAnchor href="/account/orders" class="sf-acct-tabs__tab" :class="{ 'sf-acct-tabs__tab--on': active === 'orders' }" :aria-current="active === 'orders' ? 'page' : undefined">Orders</StorefrontAnchor>
    <StorefrontAnchor href="/account/subscriptions" class="sf-acct-tabs__tab" :class="{ 'sf-acct-tabs__tab--on': active === 'subscriptions' }" :aria-current="active === 'subscriptions' ? 'page' : undefined">Subscriptions</StorefrontAnchor>
    <span class="sf-acct-tabs__tab sf-acct-tabs__tab--off" aria-disabled="true">Addresses <small>Coming soon</small></span>
  </nav>
</template>

<style scoped>
/* P4-8 — out of system on purpose: see StorefrontLayout.vue. */
.sf-acct-head {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.sf-acct-head__who {
  margin: 0;
  font-size: 14px;
}

.sf-acct-head__out {
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-decoration: underline;
  cursor: pointer;
}

.sf-acct-tabs {
  display: flex;
  justify-content: center;
  gap: 8px;
  margin: 28px 0 32px;
  border-bottom: 1px solid var(--sf-divider, #f0f0f0);
}

.sf-acct-tabs__tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-bottom: -1px;
  padding: 10px 14px;
  border-bottom: 2px solid transparent;
  font-size: 15px;
  font-weight: 500;
}

.sf-acct-tabs__tab--on {
  border-bottom-color: currentColor;
  font-weight: 700;
}

.sf-acct-tabs__tab--on:hover {
  text-decoration: none !important;
}

.sf-acct-tabs__tab--off {
  color: var(--sf-muted, #5f5f5f);
  cursor: default;
}

.sf-acct-tabs__tab small {
  padding: 1px 6px;
  border-radius: 999px;
  background: #ececea;
  font-size: 11px;
  font-weight: 600;
}

@media (max-width: 600px) {
  .sf-acct-tabs {
    justify-content: flex-start;
    overflow-x: auto;
  }
}
</style>
