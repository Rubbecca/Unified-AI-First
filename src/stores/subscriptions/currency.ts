// Store currency, presentment currencies and shipping zones for the
// subscriptions prototype (seeded from the pilot merchant's setup: base SEK, 13 presentment
// currencies, prices include tax, ships everywhere). Rates are illustrative.
// Pure helpers only: no store imports, so any module can use them.

export const BASE_CURRENCY = 'SEK'

export interface PresentmentCurrency {
  code: string
  label: string
  /** Units of this currency per 1 SEK (mock). */
  rate: number
}

export const PRESENTMENT_CURRENCIES: PresentmentCurrency[] = [
  { code: 'SEK', label: 'Swedish krona', rate: 1 },
  { code: 'EUR', label: 'Euro', rate: 0.087 },
  { code: 'USD', label: 'US dollar', rate: 0.094 },
  { code: 'GBP', label: 'British pound', rate: 0.074 },
  { code: 'DKK', label: 'Danish krone', rate: 0.65 },
  { code: 'NOK', label: 'Norwegian krone', rate: 1.01 },
  { code: 'CHF', label: 'Swiss franc', rate: 0.081 },
  { code: 'PLN', label: 'Polish złoty', rate: 0.375 },
  { code: 'CZK', label: 'Czech koruna', rate: 2.19 },
  { code: 'HUF', label: 'Hungarian forint', rate: 34.6 },
  { code: 'ISK', label: 'Icelandic króna', rate: 12.9 },
  { code: 'AUD', label: 'Australian dollar', rate: 0.145 },
  { code: 'CAD', label: 'Canadian dollar', rate: 0.131 },
]

export function rateOf(currency: string): number {
  return PRESENTMENT_CURRENCIES.find((c) => c.code === currency)?.rate ?? 1
}

/** A SEK decimal string in another currency, rounded to the cent. Prices stay tax-inclusive. */
export function fromBase(sek: string | number, currency: string): string {
  const v = typeof sek === 'number' ? sek : parseFloat(sek || '0')
  return (Math.round(v * rateOf(currency) * 100) / 100).toFixed(2)
}

/** A decimal string in `currency` back to SEK. */
export function toBase(amount: string | number, currency: string): string {
  const v = typeof amount === 'number' ? amount : parseFloat(amount || '0')
  return (Math.round((v / rateOf(currency)) * 100) / 100).toFixed(2)
}

/** Converts between two presentment currencies through SEK. */
export function convert(amount: string, from: string, to: string): string {
  return from === to ? amount : fromBase(toBase(amount, from), to)
}

// ── Countries and shipping zones ──

export interface Country {
  code: string
  name: string
  currency: string
}

export const COUNTRIES: Country[] = [
  { code: 'SE', name: 'Sweden', currency: 'SEK' },
  { code: 'DE', name: 'Germany', currency: 'EUR' },
  { code: 'FI', name: 'Finland', currency: 'EUR' },
  { code: 'NL', name: 'Netherlands', currency: 'EUR' },
  { code: 'DK', name: 'Denmark', currency: 'DKK' },
  { code: 'NO', name: 'Norway', currency: 'NOK' },
  { code: 'PL', name: 'Poland', currency: 'PLN' },
  { code: 'CH', name: 'Switzerland', currency: 'CHF' },
  { code: 'CY', name: 'Cyprus', currency: 'EUR' },
  { code: 'MT', name: 'Malta', currency: 'EUR' },
  { code: 'IS', name: 'Iceland', currency: 'ISK' },
  { code: 'GB', name: 'United Kingdom', currency: 'GBP' },
  { code: 'US', name: 'United States', currency: 'USD' },
  { code: 'AU', name: 'Australia', currency: 'AUD' },
]

export function countryName(code: string | undefined): string {
  return COUNTRIES.find((c) => c.code === code)?.name ?? code ?? '—'
}

export type ShippingZoneId = 'sweden' | 'eu' | 'cyprus_malta' | 'iceland' | 'uk' | 'rest'

export interface ShippingZone {
  id: ShippingZoneId
  name: string
  /** Fallback flat rate per order in SEK (mock values; the pilot merchant's real rates not known). */
  rate: string
  countries: string[]
}

export const DEFAULT_SHIPPING_ZONES: ShippingZone[] = [
  { id: 'sweden', name: 'Sweden', rate: '49.00', countries: ['SE'] },
  { id: 'eu', name: 'EU', rate: '89.00', countries: ['DE', 'FI', 'NL', 'DK', 'PL'] },
  { id: 'cyprus_malta', name: 'Cyprus & Malta', rate: '149.00', countries: ['CY', 'MT'] },
  { id: 'iceland', name: 'Iceland', rate: '159.00', countries: ['IS'] },
  { id: 'uk', name: 'UK', rate: '129.00', countries: ['GB'] },
  { id: 'rest', name: 'Rest of world', rate: '199.00', countries: [] },
]

export function zoneFor(zones: ShippingZone[], country: string | undefined): ShippingZone {
  return zones.find((z) => country && z.countries.includes(country)) ?? zones.find((z) => z.id === 'rest')!
}

/**
 * A mock carrier quote: the zone rate plus 10 kr per extra item. Stands in for
 * the live rate; when live rates are off (or "down") the zone rate is charged.
 */
export function liveRate(zone: ShippingZone, items: number): string {
  return (parseFloat(zone.rate) + Math.max(0, items - 1) * 10).toFixed(2)
}
