// Store theme builder data — section catalog (schema-driven settings per
// section kind), theme style defaults pulled from design tokens, and section
// factories shared by useStoreThemes seeds and the builder's add-section picker.
// Mirrors the journeyFlowData + schema-driven-config architecture.

import {
  mp_radius_12,
  mp_color_blue_500,
  mp_color_light_primary,
  mp_color_light_surface,
  mp_color_light_textPrimary,
} from '@/design-tokens/generated/tokens'

export interface ThemeSectionField {
  key: string
  label: string
  type: 'text' | 'textarea' | 'select' | 'color' | 'toggle' | 'slider'
  options?: string[]
  min?: number
  max?: number
}

export interface ThemeSectionVariant {
  id: string
  label: string
  description?: string
  preset: Record<string, string | number | boolean>
}

export interface ThemeSectionDef {
  kind: string
  title: string
  icon: string
  description: string
  category: string
  fields: ThemeSectionField[]
  variants?: ThemeSectionVariant[]
  acceptsBlocks?: boolean
  unique?: boolean
}

/** A block nested inside a block-accepting section. */
export interface ThemeBlock {
  id: string
  kind: string
  settings: Record<string, string | number | boolean>
}

export interface ThemeBlockDef {
  kind: string
  title: string
  icon: string
  fields: ThemeSectionField[]
  /** Section kinds this block can go in. Omit for any block-accepting section. */
  sections?: string[]
  /** At most one per section. */
  unique?: boolean
}

export interface ThemeSection {
  id: string
  kind: string
  label: string
  settings: Record<string, string | number | boolean>
  blocks?: ThemeBlock[]
  hidden?: boolean
}

/** Display/group order for the categorized Add Section picker. */
export const sectionCategories: string[] = ['Layout', 'Media', 'Featured', 'Content', 'Commerce']

export type TemplateType = 'home' | 'product' | 'collection' | 'cart'

export interface ThemeStyles {
  brandColor: string
  accentColor: string
  background: string
  textColor: string
  headingFont: string
  bodyFont: string
  cornerRadius: number
  buttonStyle: 'solid' | 'outline' | 'pill'
}

export interface StoreTheme {
  id: string
  channelId: string
  name: string
  status: 'Draft' | 'Published'
  publishedAt?: string
  updatedAt: string
  /** Who made the theme — "Maropost" for library themes. */
  createdBy?: string
  /** A newer library version the merchant can update to. */
  availableVersion?: string
  styles: ThemeStyles
  templates: Record<TemplateType, ThemeSection[]>
}

export const TEMPLATE_TYPES: TemplateType[] = ['home', 'product', 'collection', 'cart']

export const TEMPLATE_TYPE_LABELS: Record<TemplateType, string> = {
  home: 'Home',
  product: 'Product',
  collection: 'Collection',
  cart: 'Cart',
}

/** Fonts offered by the theme styles panel. */
export const themeFonts = ['Inter', 'Georgia', 'Space Grotesk', 'DM Sans', 'system-ui']

/** Default global theme styles, sourced from design tokens. */
export function defaultThemeStyles(): ThemeStyles {
  return {
    brandColor: mp_color_light_primary,
    accentColor: mp_color_blue_500,
    background: mp_color_light_surface,
    textColor: mp_color_light_textPrimary,
    headingFont: 'Inter',
    bodyFont: 'Inter',
    cornerRadius: Number.parseInt(mp_radius_12, 10),
    buttonStyle: 'solid',
  }
}

/** Relative luminance of a #rgb / #rrggbb colour, or null for anything else. */
function hexLuminance(color: string): number | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim())
  if (!m) return null
  const hex = m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join('') : m[1]!
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = Number.parseInt(hex.slice(i, i + 2), 16) / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

/**
 * Ink for text on the store's brand colour: near-black or white, whichever
 * contrasts more. The store's own colour decides it, so the admin theme can never
 * reach inside the preview (WCAG 1.4.3 — W-19: dark admin's --accent-on put
 * #06212c on a #373842 brand, 1.43:1).
 */
export function onBrandColor(brand: string): string | null {
  const l = hexLuminance(brand)
  if (l === null) return null
  return (l + 0.05) / 0.05 >= 1.05 / (l + 0.05) ? '#121011' : '#ffffff'
}

/**
 * A theme's styles as the storefront's CSS custom properties (--sf-*). Missing
 * values are left out, so the storefront's own fallbacks apply.
 */
export function storefrontThemeVars(styles?: Partial<ThemeStyles> | null): Record<string, string> {
  if (!styles) return {}
  const vars: Record<string, string> = {}
  if (styles.brandColor) {
    vars['--sf-brand'] = styles.brandColor
    const onBrand = onBrandColor(styles.brandColor)
    if (onBrand) vars['--sf-on-brand'] = onBrand
  }
  if (styles.accentColor) vars['--sf-accent'] = styles.accentColor
  if (styles.background) vars['--sf-bg'] = styles.background
  if (styles.textColor) vars['--sf-text'] = styles.textColor
  if (styles.cornerRadius !== undefined) vars['--sf-radius'] = `${styles.cornerRadius}px`
  if (styles.headingFont) vars['--sf-heading-font'] = styles.headingFont
  if (styles.bodyFont) vars['--sf-body-font'] = styles.bodyFont
  return vars
}

// ── Section catalog ──────────────────────────────────────────────────────────

export const sectionCatalog: ThemeSectionDef[] = [
  {
    kind: 'announcement-bar',
    title: 'Announcement bar',
    icon: 'megaphone',
    description: 'Slim strip above the header for promos and shipping notices.',
    category: 'Layout',
    fields: [
      { key: 'text', label: 'Text', type: 'text' },
      { key: 'link', label: 'Link label', type: 'text' },
    ],
  },
  {
    kind: 'header',
    title: 'Header',
    icon: 'panel-top',
    description: 'Store logo, navigation menu, and cart.',
    category: 'Layout',
    unique: true,
    fields: [
      { key: 'menuStyle', label: 'Menu style', type: 'select', options: ['Inline', 'Centered', 'Minimal'] },
      { key: 'sticky', label: 'Sticky on scroll', type: 'toggle' },
    ],
  },
  {
    kind: 'hero',
    title: 'Hero',
    icon: 'image',
    description: 'Full-width banner with headline and call to action.',
    category: 'Media',
    acceptsBlocks: true,
    variants: [
      { id: 'full-bleed', label: 'Full-bleed', preset: { alignment: 'Left', overlay: 15 } },
      { id: 'split', label: 'Split with image', preset: { alignment: 'Left', overlay: 0 } },
      { id: 'minimal', label: 'Minimal', preset: { alignment: 'Center', overlay: 0 } },
    ],
    fields: [
      { key: 'headline', label: 'Headline', type: 'text' },
      { key: 'subheadline', label: 'Subheadline', type: 'text' },
      { key: 'ctaLabel', label: 'Button label', type: 'text' },
      { key: 'alignment', label: 'Alignment', type: 'select', options: ['Left', 'Center'] },
      { key: 'overlay', label: 'Overlay strength', type: 'slider', min: 0, max: 60 },
    ],
  },
  {
    kind: 'featured-products',
    title: 'Featured products',
    icon: 'shopping-bag',
    description: 'Curated product cards from a collection.',
    category: 'Featured',
    acceptsBlocks: true,
    variants: [
      { id: 'grid', label: 'Grid', preset: { layout: 'Grid' } },
      { id: 'carousel', label: 'Carousel', preset: { layout: 'Carousel' } },
    ],
    fields: [
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'productCount', label: 'Products', type: 'slider', min: 2, max: 8 },
      { key: 'layout', label: 'Layout', type: 'select', options: ['Grid', 'Carousel'] },
    ],
  },
  {
    kind: 'collection-grid',
    title: 'Collection grid',
    icon: 'layout-grid',
    description: 'Tiles linking to product collections.',
    category: 'Featured',
    acceptsBlocks: true,
    variants: [
      { id: 'two', label: '2-up', preset: { columns: 2 } },
      { id: 'three', label: '3-up', preset: { columns: 3 } },
      { id: 'four', label: '4-up', preset: { columns: 4 } },
    ],
    fields: [
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'columns', label: 'Columns', type: 'slider', min: 2, max: 4 },
    ],
  },
  {
    kind: 'image-banner',
    title: 'Image banner',
    icon: 'images',
    description: 'Editorial image break with an optional headline.',
    category: 'Media',
    acceptsBlocks: true,
    variants: [
      { id: 'container-cta', label: 'With container & CTA', preset: { height: 'Medium' } },
      { id: 'full-cta', label: 'Full-width with CTA', preset: { height: 'Large' } },
    ],
    fields: [
      { key: 'headline', label: 'Headline', type: 'text' },
      { key: 'height', label: 'Height', type: 'select', options: ['Small', 'Medium', 'Large'] },
    ],
  },
  {
    kind: 'rich-text',
    title: 'Rich text',
    icon: 'text',
    description: 'Heading and paragraph for brand storytelling.',
    category: 'Content',
    acceptsBlocks: true,
    fields: [
      { key: 'heading', label: 'Heading', type: 'text' },
      { key: 'body', label: 'Body', type: 'textarea' },
      { key: 'alignment', label: 'Alignment', type: 'select', options: ['Left', 'Center'] },
    ],
  },
  {
    kind: 'testimonials',
    title: 'Testimonials',
    icon: 'quote',
    description: 'Customer quotes for social proof.',
    category: 'Content',
    variants: [
      { id: 'cards', label: 'Cards', preset: { count: 3 } },
      { id: 'single', label: 'Single quote', preset: { count: 1 } },
    ],
    fields: [
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'count', label: 'Quotes', type: 'slider', min: 1, max: 4 },
    ],
  },
  {
    kind: 'newsletter',
    title: 'Newsletter',
    icon: 'mail',
    description: 'Email capture with headline and button.',
    category: 'Content',
    fields: [
      { key: 'headline', label: 'Headline', type: 'text' },
      { key: 'buttonLabel', label: 'Button label', type: 'text' },
    ],
  },
  {
    kind: 'product-detail',
    title: 'Product detail',
    icon: 'package',
    description: 'Gallery, price, and buy box for the product template.',
    category: 'Commerce',
    unique: true,
    // Takes the Purchase options (subscribe and save) block, and the generic ones.
    acceptsBlocks: true,
    fields: [
      { key: 'galleryLayout', label: 'Gallery layout', type: 'select', options: ['Thumbnails', 'Stacked'] },
      { key: 'showReviews', label: 'Show reviews', type: 'toggle' },
    ],
  },
  {
    kind: 'cart-summary',
    title: 'Cart summary',
    icon: 'shopping-cart',
    description: 'Line items, totals, and checkout for the cart template.',
    category: 'Commerce',
    unique: true,
    fields: [
      { key: 'showNotes', label: 'Order notes', type: 'toggle' },
      { key: 'upsells', label: 'Upsell suggestions', type: 'toggle' },
    ],
  },
  {
    kind: 'footer',
    title: 'Footer',
    icon: 'panel-bottom',
    description: 'Link columns, social icons, and legal.',
    category: 'Layout',
    unique: true,
    fields: [
      { key: 'showSocial', label: 'Show social icons', type: 'toggle' },
      { key: 'columns', label: 'Link columns', type: 'slider', min: 2, max: 4 },
    ],
  },
]

/** Default settings applied when a section of the given kind is created. */
const sectionDefaults: Record<string, Record<string, string | number | boolean>> = {
  'announcement-bar': { text: 'Free shipping on orders over $75', link: 'Shop sale' },
  header: { menuStyle: 'Inline', sticky: true },
  hero: {
    headline: 'Fall 26 Drop 02',
    subheadline: 'Limited-run outerwear and trail-ready layers.',
    ctaLabel: 'Shop now',
    alignment: 'Left',
    overlay: 15,
  },
  'featured-products': { title: 'New arrivals', productCount: 4, layout: 'Grid' },
  'collection-grid': { title: 'Shop by collection', columns: 3 },
  'image-banner': { headline: 'The Winter Edit', height: 'Medium' },
  'rich-text': {
    heading: 'Built for the long way home',
    body: 'Every piece is cut for movement, tested on trail, and backed for life.',
    alignment: 'Center',
  },
  testimonials: { title: 'What customers say', count: 3 },
  newsletter: { headline: 'Join the list', buttonLabel: 'Subscribe' },
  'product-detail': { galleryLayout: 'Thumbnails', showReviews: true },
  'cart-summary': { showNotes: false, upsells: true },
  footer: { showSocial: true, columns: 3 },
}

export function getSectionDef(kind: string): ThemeSectionDef | undefined {
  return sectionCatalog.find((def) => def.kind === kind)
}

let sectionIdCounter = 0

/**
 * Create a new section of the given kind with cloned default settings.
 * Pass `overrides`/`id` for deterministic seeds; generated ids otherwise.
 */
export function createSection(
  kind: string,
  overrides: Record<string, string | number | boolean> = {},
  id?: string,
): ThemeSection {
  const def = getSectionDef(kind)
  sectionIdCounter += 1
  return {
    id: id ?? `${kind}-${Date.now().toString(36)}-${sectionIdCounter}`,
    kind,
    label: def?.title ?? kind,
    // Spread clones — settings values are always flat primitives, so no
    // references are shared between sections or with the defaults map.
    settings: { ...(sectionDefaults[kind] ?? {}), ...overrides },
    // Product detail ships with the Purchase options block: it renders only
    // for products with an active subscription plan.
    ...(kind === 'product-detail' ? { blocks: [createBlock('purchase-options', {}, id ? `${id}-purchase` : undefined)] } : {}),
  }
}

// ── Block catalog ────────────────────────────────────────────────────────────
// Blocks nest inside block-accepting sections (hero, image-banner, rich-text,
// featured-products, collection-grid). Fields reuse ThemeSectionField so the
// same schema-driven settings renderer applies to blocks.

export const blockCatalog: ThemeBlockDef[] = [
  {
    kind: 'heading',
    title: 'Heading',
    icon: 'heading',
    fields: [{ key: 'text', label: 'Text', type: 'text' }],
  },
  {
    kind: 'paragraph',
    title: 'Paragraph',
    icon: 'text',
    fields: [{ key: 'body', label: 'Body', type: 'textarea' }],
  },
  {
    kind: 'button',
    title: 'Button',
    icon: 'square-mouse-pointer',
    fields: [
      { key: 'label', label: 'Label', type: 'text' },
      { key: 'link', label: 'Link', type: 'text' },
    ],
  },
  {
    kind: 'image',
    title: 'Image',
    icon: 'image',
    fields: [
      { key: 'alt', label: 'Alt text', type: 'text' },
      { key: 'ratio', label: 'Ratio', type: 'select', options: ['16:9', '4:3', '1:1'] },
    ],
  },
  {
    // A collection card (Aurora's Featured Collections): a label over an image, linking to a collection.
    kind: 'collection',
    title: 'Collection',
    icon: 'layout-grid',
    fields: [
      { key: 'label', label: 'Label', type: 'text' },
      { key: 'link', label: 'Link', type: 'text' },
    ],
  },
  {
    // Subscribe and save on the product page (useSellingPlans). Its settings are
    // store-wide in the prototype: the builder writes them to blockSettings.
    kind: 'purchase-options',
    title: 'Purchase options',
    icon: 'refresh-cw',
    sections: ['product-detail'],
    unique: true,
    fields: [
      { key: 'widgetStyle', label: 'Style', type: 'select', options: ['Cards', 'Radio buttons', 'Dropdown'] },
      { key: 'defaultSelection', label: 'Default selection', type: 'select', options: [] },
      { key: 'policyText', label: 'Policy text', type: 'text' },
      { key: 'termsUrl', label: 'Subscription terms link', type: 'text' },
      { key: 'showCardBadge', label: 'Show “Subscribe available” badge on product cards', type: 'toggle' },
    ],
  },
  {
    kind: 'divider',
    title: 'Divider',
    icon: 'minus',
    fields: [],
  },
  {
    kind: 'spacer',
    title: 'Spacer',
    icon: 'move-vertical',
    fields: [{ key: 'size', label: 'Size', type: 'slider', min: 8, max: 80 }],
  },
]

/** Default settings applied when a block of the given kind is created. */
const blockDefaults: Record<string, Record<string, string | number | boolean>> = {
  heading: { text: 'Section heading' },
  paragraph: { body: 'Add supporting copy to describe this section.' },
  button: { label: 'Shop now', link: '#' },
  image: { alt: '', ratio: '4:3' },
  collection: { label: 'Collection', link: '/collections/all' },
  divider: {},
  spacer: { size: 32 },
  'purchase-options': { widgetStyle: 'Cards', defaultSelection: 'one_time', policyText: 'Pause or cancel any time.', termsUrl: '/policies/subscription-terms', showCardBadge: false },
}

export function getBlockDef(kind: string): ThemeBlockDef | undefined {
  return blockCatalog.find((def) => def.kind === kind)
}

let blockIdCounter = 0

/**
 * Create a new block of the given kind with cloned default settings.
 * Pass `overrides`/`id` for deterministic seeds; generated ids otherwise.
 * Mirrors createSection.
 */
export function createBlock(
  kind: string,
  overrides: Record<string, string | number | boolean> = {},
  id?: string,
): ThemeBlock {
  blockIdCounter += 1
  return {
    id: id ?? `${kind}-block-${Date.now().toString(36)}-${blockIdCounter}`,
    kind,
    settings: { ...(blockDefaults[kind] ?? {}), ...overrides },
  }
}
