import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { isPixelId } from "./pixel-fields"

/**
 * /store/* is public: the publishable key ships in the storefront bundle, so anyone can ask for
 * `fields=+metadata` on products, variants, collections, carts... Everything listed here is for
 * staff and server code only and is removed from every /store response.
 *
 * Adding a metadata key that customers must not see? Add it here. Keys whose name looks like a
 * credential are dropped automatically.
 */
const INTERNAL_KEYS = new Set([
  // Sales / CSKH playbook
  "sale_guide", "sale_issues", "return_handling", "common_return_reasons", "product_notes",
  "notes_updated_at", "sales_combos", "notify_tg_emails", "product_test_code",
  // Cost
  "cost_price", "import_price",
  // Paid downloads: delivered by email after payment (lib/digital-delivery)
  "digital_drive_url", "gift_links",
  // Unpublished page builder content
  "page_content_backup", "page_content_draft", "page_content_versions",
])
const INTERNAL_PREFIX = /^(mkt_|source_)/
const CREDENTIAL = /token|secret|passw|credential|(api|access|private)_?key/i

export function isInternalMetadataKey(key: string): boolean {
  return INTERNAL_KEYS.has(key) || INTERNAL_PREFIX.test(key) || CREDENTIAL.test(key)
}

/** JSON copy of `body` with internal keys removed from every `metadata` object, at any depth. */
export function stripInternalMetadata<T>(body: T): T {
  const json = JSON.stringify(body, (key, value) =>
    key === "metadata" && value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).filter(([k, v]) => !isInternalMetadataKey(k) && (k !== "fb_pixel_id" || isPixelId(v))))
      : value
  )
  return json === undefined ? body : JSON.parse(json)
}

/** Global /store middleware: filters what any store route, core or custom, sends through res.json. */
export function publicMetadataFilter(_req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  const json = res.json.bind(res)
  res.json = ((body: unknown) => json(stripInternalMetadata(body))) as typeof res.json
  next()
}
