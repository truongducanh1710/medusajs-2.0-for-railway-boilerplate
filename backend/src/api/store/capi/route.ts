import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { relayBrowserEvent } from "../../../lib/fb-capi-relay"
import { isPixelId } from "../../../lib/pixel-fields"

const EVENTS = new Set(["PageView", "ViewContent", "AddToCart", "InitiateCheckout", "CompleteRegistration", "Purchase", "Lead"])
const clip = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "")

/**
 * POST /store/capi — server half of the storefront's browser pixel events, called by the
 * storefront's /api/capi. The caller names a pixel at most; tokens are looked up here and never
 * leave the backend.
 * body { event_name, event_id, event_source_url, custom_data, pixel_id?, client_ip_address, client_user_agent }
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const b = (req.body ?? {}) as Record<string, any>
  const eventName = clip(b.event_name, 40)
  const eventId = clip(b.event_id, 120)
  const pixelId = b.pixel_id == null || b.pixel_id === "" ? undefined : String(b.pixel_id).trim()
  if (!EVENTS.has(eventName) || !eventId || (pixelId && !isPixelId(pixelId))) {
    return res.status(400).json({ ok: false, reason: "invalid event" })
  }

  const result = await relayBrowserEvent(req.scope, {
    pixelId,
    eventName,
    eventId,
    eventSourceUrl: clip(b.event_source_url, 1000) || undefined,
    clientIp: clip(b.client_ip_address, 64) || undefined,
    userAgent: clip(b.client_user_agent, 500) || undefined,
    customData: b.custom_data && typeof b.custom_data === "object" && !Array.isArray(b.custom_data) ? b.custom_data : {},
  })
  return res.json(result)
}
