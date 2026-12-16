import { MedusaRequest, MedusaResponse } from "@medusajs/framework"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { randomUUID } from "crypto"
import { PANCAKE_API_BASE, PANCAKE_API_KEY, PANCAKE_SHOP_ID, PANCAKE_WAREHOUSE_ID } from "../../../lib/constants"
import { MKT_PANCAKE_UUID, extractMktCode } from "../../../lib/pancake"
import { sendCAPIEvent } from "../../../lib/fb-capi"
import { isCapiToken, isPixelId } from "../../../lib/pixel-fields"

// Per-page pixel: read from the metadata of a draft "pixel holder" product, so the pixel ID and
// CAPI token are edited in the admin product page ("Facebook Pixel (sản phẩm này)"), never in the repo.
const PAGE_PIXEL_PRODUCT: Record<string, string> = { "che-thai-nguyen": "tra-minh-phuong" }
const pixelCache = new Map<string, { at: number; pixel: string; token: string }>()

async function pagePixel(scope: any, page: string): Promise<{ pixel: string; token: string } | null> {
  const handle = PAGE_PIXEL_PRODUCT[page]
  if (!handle) return null
  const hit = pixelCache.get(handle)
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit
  try {
    const { data } = await scope.resolve(ContainerRegistrationKeys.QUERY).graph({ entity: "product", fields: ["metadata"], filters: { handle } })
    const m = (data?.[0]?.metadata ?? {}) as Record<string, any>
    const v = { at: Date.now(), pixel: String(m.fb_pixel_id ?? "").trim(), token: String(m.fb_capi_token ?? "").trim() }
    pixelCache.set(handle, v)
    return v
  } catch (e: any) {
    console.warn("[tu-van] pixel lookup failed:", e?.message)
    return hit ?? null
  }
}

/** GET /store/tu-van?page=che-thai-nguyen → { pixel_id } for the landing's browser pixel (token never leaves the server). */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const px = await pagePixel(req.scope, clip((req.query as any).page, 60))
  res.setHeader("Cache-Control", "public, max-age=300")
  return res.json({ pixel_id: px && isPixelId(px.pixel) ? px.pixel : null })
}

/**
 * POST /store/tu-van — "Nhận tư vấn" form on consult-only landing pages (first: /che-thai-nguyen).
 * Becomes a Pancake order tagged "Đơn nháp" (id 39) so sales call back in their normal queue;
 * the tag keeps it out of MKT revenue until a sale confirms it. A copy goes to webcake_lead
 * so a Pancake outage never loses the phone number.
 */
const DRAFT_TAG_ID = 39
const PHONE_RE = /^(0|\+84)[0-9]{8,9}$/
const recent = new Map<string, number>()
const WINDOW_MS = 30 * 60 * 1000

function isDuplicate(key: string): boolean {
  const now = Date.now()
  for (const [k, t] of recent) if (now - t > WINDOW_MS) recent.delete(k)
  if (recent.has(key)) return true
  recent.set(key, now)
  return false
}

const clip = (v: unknown, n: number) => String(v ?? "").trim().slice(0, n)

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const b = (req.body ?? {}) as Record<string, any>
  const phone = clip(b.phone, 20).replace(/[\s.]/g, "")
  if (!PHONE_RE.test(phone)) return res.status(400).json({ ok: false, error: "invalid phone" })

  const name = clip(b.name, 80)
  const productName = clip(b.product_name, 120) || "Chưa chọn sản phẩm"
  const productId = clip(b.product_id, 40)
  const price = Math.max(0, Math.min(Number(b.price) || 0, 100_000_000))
  const need = clip(b.need, 40)
  const note = clip(b.note, 500)
  const page = clip(b.page, 60) || "tu-van"
  const utm = {
    utm_source: clip(b.utm_source, 200),
    utm_medium: clip(b.utm_medium, 200),
    utm_campaign: clip(b.utm_campaign, 200),
    utm_content: clip(b.utm_content, 200),
    utm_term: clip(b.utm_term, 200),
  }

  if (isDuplicate(`${phone}|${productId}`)) return res.json({ ok: true, deduped: true })

  const px = await pagePixel(req.scope, clip(b.page, 60))
  if (isPixelId(px?.pixel) && isCapiToken(px?.token) && px) {
    const fwd = String(req.headers["x-forwarded-for"] ?? "").split(",")[0].trim()
    // Fire-and-forget: a Meta outage must not block the lead.
    sendCAPIEvent({
      pixel_id: px.pixel,
      access_token: px.token,
      event_name: "Lead",
      event_time: Math.floor(Date.now() / 1000),
      event_id: clip(b.event_id, 64) || randomUUID(),
      event_source_url: clip(b.page_url, 300) || undefined,
      phone: phone.replace(/^0/, "84"),
      first_name: name || undefined,
      fbp: clip(b.fbp, 200) || undefined,
      fbc: clip(b.fbc, 300) || undefined,
      client_ip_address: fwd || (req as any).ip,
      client_user_agent: clip(req.headers["user-agent"], 400) || undefined,
      value: price,
    }).catch(() => {})
  }

  // Backup copy first: cheap, and the only record if Pancake is down.
  try {
    const cskh = req.scope.resolve("cskhAnalysisModule") as any
    await cskh.sql(
      `INSERT INTO webcake_lead (id, full_name, phone_number, raw, status, source_url, created_at, updated_at)
       VALUES ($1, $2, $3, $4::jsonb, 'new', $5, now(), now())`,
      [randomUUID(), name, phone, JSON.stringify({ product_id: productId, product_name: productName, price, need, note, page, ...utm }), `phanviet.vn/${page}`]
    )
  } catch (e: any) {
    console.warn("[tu-van] webcake_lead insert failed:", e?.message)
  }

  if (!PANCAKE_API_KEY || !PANCAKE_SHOP_ID) return res.json({ ok: true, pancake: false })

  const noteParts = [`[TƯ VẤN - phanviet.vn/${page}]`, "[Khách để lại số, chưa đặt hàng: gọi tư vấn]", `Quan tâm: ${productName}`]
  if (need) noteParts.push(`Nhu cầu: ${need}`)
  if (note) noteParts.push(`Khách ghi: ${note}`)
  if (utm.utm_source) noteParts.push(`camp: ${utm.utm_source}`)

  const payload: Record<string, any> = {
    shop_id: Number(PANCAKE_SHOP_ID),
    bill_full_name: name,
    bill_phone_number: phone,
    note: noteParts.join("\n"),
    shipping_address: { full_name: name, phone_number: phone, address: "", province_id: null, district_id: null, commune_id: null },
    items: [{
      variation_id: null,
      quantity: 1,
      is_bonus_product: false,
      is_discount_percent: false,
      is_wholesale: false,
      one_time_product: true,
      discount_each_product: 0,
      variation_info: { name: `[Tư vấn] ${productName}`, retail_price: price },
    }],
    is_free_shipping: false,
    received_at_shop: false,
    shipping_fee: 0,
    total_discount: 0,
    cash: 0,
    prepaid: 0,
    cod: price,
    status: 0,
    tags: [DRAFT_TAG_ID],
    p_utm_source: "tu-van",
    ...(utm.utm_campaign ? { p_utm_campaign: utm.utm_campaign } : {}),
    ...(utm.utm_content ? { p_utm_content: utm.utm_content } : {}),
    ...(utm.utm_medium ? { p_utm_medium: utm.utm_medium } : {}),
    ...(utm.utm_term ? { p_utm_term: utm.utm_term } : {}),
  }
  const mktCode = extractMktCode(utm.utm_campaign) || extractMktCode(utm.utm_source)
  if (mktCode && MKT_PANCAKE_UUID[mktCode]) payload.pke_mkter = MKT_PANCAKE_UUID[mktCode]
  if (PANCAKE_WAREHOUSE_ID) payload.warehouse_id = PANCAKE_WAREHOUSE_ID

  try {
    const r = await fetch(`${PANCAKE_API_BASE}/shops/${PANCAKE_SHOP_ID}/orders?api_key=${PANCAKE_API_KEY}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
    if (!r.ok) {
      console.warn(`[tu-van] Pancake ${r.status}: ${(await r.text()).slice(0, 300)}`)
      recent.delete(`${phone}|${productId}`)
      return res.json({ ok: true, pancake: false })
    }
    const j: any = await r.json().catch(() => ({}))
    const id = j?.data?.id ?? j?.id ?? "?"
    console.info(`[tu-van] lead ${phone} → Pancake #${id} (${productName})`)
    return res.json({ ok: true, pancake: true })
  } catch (e: any) {
    console.error("[tu-van] Pancake error:", e?.message)
    recent.delete(`${phone}|${productId}`)
    return res.json({ ok: true, pancake: false })
  }
}
