export function generateEventId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}

// Send CAPI event via server-side route. Access tokens live in the backend only.
// pixelId: the product's own pixel; omit for the store pixel
export async function sendCAPIViaRoute({
  eventName,
  eventId,
  eventSourceUrl,
  customData = {},
  pixelId,
}: {
  eventName: string
  eventId: string
  eventSourceUrl?: string
  customData?: Record<string, unknown>
  pixelId?: string
}) {
  if (typeof window === "undefined") return
  try {
    await fetch("/api/capi", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ eventName, eventId, eventSourceUrl, customData, pixelId }),
    })
  } catch {
    // non-fatal
  }
}
