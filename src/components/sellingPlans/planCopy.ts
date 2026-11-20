import {
  defaultOption,
  frequencyLabel,
  maxDiscount,
  minDiscount,
  type Frequency,
  type SellingPlan,
} from '@/stores/useSellingPlans'

/**
 * Back-office wording for selling plans ("subscribe and save").
 * Shared by the Subscription plans page, the plan editor, the product editor
 * card and the Products list bulk action. Merchants call a plan's delivery
 * intervals "plan options"; each option carries its own discount.
 */

type WithOptions = Pick<SellingPlan, 'options'>

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** "Every 1, 2 or 3 months", "Every month", "Every 2 weeks or every month". */
export function optionsSummary(options: Frequency[]): string {
  if (!options.length) return '—'
  const units = new Set(options.map((f) => f.unit))
  if (units.size === 1) {
    const unit = options[0]!.unit
    const counts = options.map((f) => f.count).sort((a, b) => a - b)
    if (counts.length === 1) return capitalise(frequencyLabel({ count: counts[0]!, unit }))
    const list = `${counts.slice(0, -1).join(', ')} or ${counts[counts.length - 1]}`
    return `Every ${list} ${unit}s`
  }
  const labels = options.map((f) => frequencyLabel(f))
  return capitalise(`${labels.slice(0, -1).join(', ')} or ${labels[labels.length - 1]}`)
}

/** One plan option: "Every month", "Every 2 months". */
export function optionLabel(f: Frequency): string {
  return capitalise(frequencyLabel(f))
}

/** "Default: every month". */
export function defaultOptionCaption(plan: WithOptions): string {
  if (!plan.options.length) return ''
  return `Default: ${frequencyLabel(defaultOption(plan as SellingPlan))}`
}

/** "20–30%" across a plan's options, or "20%" when they all match. */
export function discountRange(plan: WithOptions): string {
  if (!plan.options.length) return '—'
  const lo = minDiscount(plan as SellingPlan)
  const hi = maxDiscount(plan as SellingPlan)
  return lo === hi ? `${hi}%` : `${lo}–${hi}%`
}

/** "20–30% off", "10% off", "No discount". */
export function discountSummary(plan: WithOptions): string {
  if (!plan.options.length || maxDiscount(plan as SellingPlan) === 0) return 'No discount'
  return `${discountRange(plan)} off`
}

/** Status shown in MpStatusChip (type "general": active → success, inactive → neutral). */
export function planStatusLabel(plan: Pick<SellingPlan, 'status'>): string {
  return plan.status === 'active' ? 'Active' : 'Inactive'
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`
}
