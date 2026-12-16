import { NextRequest, NextResponse } from "next/server"

const BACKEND = process.env.NEXT_PUBLIC_MEDUSA_BACKEND_URL || "http://localhost:9000"
const PUB_KEY = process.env.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY || ""

// Same-origin relay for browser CAPI events. The backend (POST /store/capi) picks the access
// token from the pixel ID; no token ever reaches this app or the browser.
export async function POST(req: NextRequest) {
  let body: any
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ ok: false, reason: "invalid json" }, { status: 400 })
  }

  const clientIp =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    ""

  try {
    const res = await fetch(`${BACKEND}/store/capi`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-publishable-api-key": PUB_KEY },
      body: JSON.stringify({
        event_name: body?.eventName,
        event_id: body?.eventId,
        event_source_url: body?.eventSourceUrl,
        custom_data: body?.customData,
        pixel_id: body?.pixelId,
        client_ip_address: clientIp,
        client_user_agent: req.headers.get("user-agent") || "",
      }),
      cache: "no-store",
    })
    const data = await res.json()
    return NextResponse.json({ ok: !!data.ok, reason: data.reason, events_received: data.events_received })
  } catch (e: any) {
    console.warn("[CAPI route] failed", e?.message)
    return NextResponse.json({ ok: false, reason: "send failed" })
  }
}
