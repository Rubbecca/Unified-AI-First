import { ref, watch } from 'vue'

// Whether the storefront's demo shopper (useSellingPlans DEMO_SHOPPER) is signed
// in, for this browser tab. Guest by default, like a first visit. Checkout asks
// a guest with subscription lines to sign in; My account signs in on the way in.

const KEY = 'mp.storefront.signedIn.v1'

function read(): boolean {
  try {
    return sessionStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

export const signedIn = ref(read())

watch(signedIn, (value) => {
  try {
    sessionStorage.setItem(KEY, value ? '1' : '0')
  } catch {
    // Storage blocked: the sign-in lasts for this page view.
  }
})

export function signIn(): void {
  signedIn.value = true
}

export function signOut(): void {
  signedIn.value = false
}
