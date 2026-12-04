import { ref, watch } from 'vue'

// A simulated "today" for the subscriptions demo. The merchant's "Run renewals /
// advance time" control moves it forward so renewals, retries and minimum
// commitments can be shown in minutes. useSellingPlans.today() reads it, so every
// date in the prototype follows. Persists like the rest of the demo.

const KEY = 'mp.subscriptions.clock.v1'

function load(): number {
  try {
    return Number(localStorage.getItem(KEY) ?? '0') || 0
  } catch {
    return 0
  }
}

/** Days added to the real date. 0 = real today. */
export const clockOffsetDays = ref<number>(load())

watch(clockOffsetDays, (v) => {
  try {
    localStorage.setItem(KEY, String(v))
  } catch {
    // Storage blocked: the offset lasts for this page view.
  }
})

export function nowDate(): Date {
  const d = new Date()
  d.setDate(d.getDate() + clockOffsetDays.value)
  return d
}

/** ISO timestamp on the simulated clock. */
export function nowIso(): string {
  return nowDate().toISOString()
}
