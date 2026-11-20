<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'

// The storefront's modal sheet for a subscription change: same look and approach
// as StorefrontCheckoutSheet (fixed overlay, white panel, title takes focus), plus
// a focus trap and focus returned to the opener on close.
// P4-8 — out of system on purpose: see StorefrontLayout.vue.

const props = defineProps<{ title: string; titleId: string; eyebrow?: string }>()
const emit = defineEmits<{ close: [] }>()

const panel = ref<HTMLElement | null>(null)
const heading = ref<HTMLElement | null>(null)
let opener: HTMLElement | null = null

onMounted(() => {
  opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
  void nextTick(() => heading.value?.focus())
})

onBeforeUnmount(() => {
  // The page decides where focus goes after a confirmed change; restore only if nothing else took it.
  const target = opener
  window.setTimeout(() => {
    if (document.activeElement === document.body && target?.isConnected) target.focus()
  }, 0)
})

/** Moves focus to the title when the step inside the sheet changes. */
function focusTitle(): void {
  void nextTick(() => heading.value?.focus())
}
defineExpose({ focusTitle })

function trap(event: KeyboardEvent): void {
  if (event.key !== 'Tab' || !panel.value) return
  const focusable = [...panel.value.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex="0"]')]
  if (!focusable.length) return
  const first = focusable[0]!
  const last = focusable[focusable.length - 1]!
  if (event.shiftKey && (document.activeElement === first || document.activeElement === heading.value)) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}
</script>

<template>
  <div class="sf-sub-sheet" @keydown.esc.stop="emit('close')" @keydown="trap" @click.self="emit('close')">
    <div ref="panel" class="sf-sub-sheet__panel" role="dialog" aria-modal="true" :aria-labelledby="props.titleId">
      <div class="sf-sub-sheet__head">
        <div class="sf-sub-sheet__titles">
          <p v-if="eyebrow" class="sf-sub-sheet__eyebrow">{{ eyebrow }}</p>
          <h2 :id="titleId" ref="heading" tabindex="-1" class="sf-sub-sheet__title">{{ title }}</h2>
        </div>
        <button type="button" class="sf-sub-sheet__close" aria-label="Close" @click="emit('close')">
          <v-icon size="20">x</v-icon>
        </button>
      </div>
      <slot />
    </div>
  </div>
</template>

<style scoped>
/* P4-8 — out of system on purpose: see StorefrontLayout.vue. Mirrors StorefrontCheckoutSheet. */
.sf-sub-sheet {
  position: fixed;
  inset: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(18, 16, 17, 0.55);
}

.sf-sub-sheet__panel {
  display: flex;
  flex-direction: column;
  gap: 16px;
  width: 100%;
  max-width: 480px;
  max-height: calc(100vh - 48px);
  overflow-y: auto;
  padding: 24px;
  border-radius: 14px;
  background: #ffffff;
  color: #121011;
  box-shadow: 0 20px 48px rgba(0, 0, 0, 0.25);
  font-size: 15px;
  line-height: 22px;
}

.sf-sub-sheet__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.sf-sub-sheet__eyebrow {
  margin: 0 0 2px;
  color: #5f5f5f;
  font-size: 13px;
}

.sf-sub-sheet__title {
  margin: 0;
  font-size: 20px;
  line-height: 1.3;
  outline: none;
}

.sf-sub-sheet__close {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  margin: -6px -6px 0 0;
  border: 0;
  border-radius: 999px;
  background: none;
  color: inherit;
  cursor: pointer;
}

.sf-sub-sheet__close:focus-visible {
  outline: 2px solid #2563eb;
  outline-offset: 2px;
}

@media (max-width: 600px) {
  .sf-sub-sheet {
    align-items: flex-end;
    padding: 0;
  }

  .sf-sub-sheet__panel {
    max-width: none;
    max-height: 90vh;
    border-radius: 14px 14px 0 0;
  }
}
</style>
