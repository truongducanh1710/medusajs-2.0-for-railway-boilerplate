import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { FB_API_VERSION, PX_CHUNG, PX_CHUNG_TOKEN } from "./fb-capi"
import { isCapiToken, isPixelId } from "./pixel-fields"

type ProductPixel = { id: string; pixel: string; token: string; variant_ids: string[] }
type Pixels = { store: { pixel: string; token: string }; products: ProductPixel[] }

// Short TTL: a token replaced in the admin is picked up within a minute.
const TTL_MS = 60_000
let cached: { at: number; value: Promise<Pixels> } | null = null

async function loadPixels(scope: any): Promise<Pixels> {
  // Raw SQL: query.graph would load whole metadata blobs (page builder content, ~1MB a product).
  const pg = scope.resolve(ContainerRegistrationKeys.PG_CONNECTION)
  const [stores, products] = await Promise.all([
    pg.raw(`SELECT trim(metadata->>'fb_pixel_id') AS pixel, trim(metadata->>'fb_capi_token') AS token
              FROM store WHERE deleted_at IS NULL ORDER BY created_at LIMIT 1`),
    pg.raw(`SELECT p.id, trim(p.metadata->>'fb_pixel_id') AS pixel, trim(p.metadata->>'fb_capi_token') AS token,
                   ARRAY(SELECT v.id FROM product_variant v WHERE v.product_id = p.id AND v.deleted_at IS NULL) AS variant_ids
              FROM product p
             WHERE p.deleted_at IS NULL
               AND trim(p.metadata->>'fb_pixel_id') <> '' AND trim(p.metadata->>'fb_capi_token') <> ''
             ORDER BY (p.status = 'published') DESC, p.updated_at DESC`),
  ])
  const store = stores.rows[0]
  return {
    store: { pixel: store?.pixel || PX_CHUNG, token: store?.token || PX_CHUNG_TOKEN },
    products: products.rows.filter((p: ProductPixel) => isPixelId(p.pixel) && isCapiToken(p.token)),
  }
}

function getPixels(scope: any): Promise<Pixels> {
  if (!cached || Date.now() - cached.at > TTL_MS) {
    const value = loadPixels(scope)
    cached = { at: Date.now(), value }
    value.catch(() => { if (cached?.value === value) cached = null })
  }
  return cached.value
}

/**
 * No pixelId → store pixel. With pixelId → that pixel only if a product carries a token for it;
 * several products may share a pixel, so the token of the product in the event wins.
 */
export function resolvePixel(pixels: Pixels, pixelId?: string, contentIds: unknown = []): { pixel: string; token: string } | null {
  if (!pixelId) return pixels.store.pixel && pixels.store.token ? pixels.store : null
  const ids = Array.isArray(contentIds) ? contentIds : []
  const matches = pixels.products.filter((p) => p.pixel === pixelId)
  return matches.find((p) => ids.includes(p.id) || p.variant_ids.some((v) => ids.includes(v))) ?? matches[0] ?? null
}

export async function relayBrowserEvent(scope: any, event: {
  pixelId?: string
  eventName: string
  eventId: string
  eventSourceUrl?: string
  clientIp?: string
  userAgent?: string
  customData: Record<string, unknown>
}): Promise<{ ok: boolean; reason?: string; events_received?: number }> {
  try {
    const target = resolvePixel(await getPixels(scope), event.pixelId, event.customData.content_ids)
    if (!target) return { ok: false, reason: "capi not configured" }

    const r = await fetch(`https://graph.facebook.com/${FB_API_VERSION}/${target.pixel}/events?access_token=${encodeURIComponent(target.token)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        data: [{
          event_name: event.eventName,
          event_time: Math.floor(Date.now() / 1000),
          event_id: event.eventId,
          event_source_url: event.eventSourceUrl,
          action_source: "website",
          user_data: { client_ip_address: event.clientIp, client_user_agent: event.userAgent },
          custom_data: event.customData,
        }],
      }),
    })
    const json = (await r.json()) as any
    if (json.error) {
      console.error(`[FB CAPI relay] ${event.eventName} pixel=${target.pixel}: ${json.error.message}`)
      return { ok: false, reason: "rejected by Meta" }
    }
    return { ok: true, events_received: json.events_received }
  } catch (e: any) {
    console.error(`[FB CAPI relay] ${event.eventName} failed:`, e?.message)
    return { ok: false, reason: "send failed" }
  }
}
