jest.mock("@medusajs/framework/utils", () => ({ ContainerRegistrationKeys: { PG_CONNECTION: "pg" } }))

import { relayBrowserEvent, resolvePixel } from "../fb-capi-relay"
import { stripInternalMetadata } from "../public-metadata"
import { pixelFieldsError } from "../pixel-fields"

describe("stripInternalMetadata", () => {
  const metadata = {
    fb_pixel_id: "111111", fb_capi_token: "SECRET", page_content: "<p/>", page_content_versions: "SECRET",
    sale_guide: "SECRET", cost_price: 1, digital_drive_url: "SECRET", mkt_description: "SECRET", payment_discount_amount: 5000,
  }

  it("removes internal keys at any depth and keeps public ones", () => {
    const body = { products: [{ metadata, variants: [{ metadata: { gift_links: [{ url: "SECRET" }], requires_shipping: true } }] }], cart: { items: [{ variant: { product: { metadata } } }] } }
    const out = stripInternalMetadata(body) as any
    expect(JSON.stringify(out)).not.toContain("SECRET")
    expect(out.products[0].metadata).toEqual({ fb_pixel_id: "111111", page_content: "<p/>", payment_discount_amount: 5000 })
    expect(out.products[0].variants[0].metadata).toEqual({ requires_shipping: true })
    expect(out.cart.items[0].variant.product.metadata.fb_capi_token).toBeUndefined()
    expect(body.products[0].metadata.fb_capi_token).toBe("SECRET")
  })

  it("drops a login autofilled into the pixel form", () => {
    expect(stripInternalMetadata({ metadata: { fb_pixel_id: "staff@example.com", fb_capi_token: "hunter2" } })).toEqual({ metadata: {} })
    expect(pixelFieldsError("staff@example.com", "")).toBeTruthy()
    expect(pixelFieldsError("", "hunter2")).toBeTruthy()
    expect(pixelFieldsError("1234567890123456", "EAA" + "x".repeat(180))).toBeNull()
    expect(pixelFieldsError("", "")).toBeNull()
  })

  it("leaves everything outside metadata alone", () => {
    const body = { payment_sessions: [{ data: { client_secret: "cs" } }], metadata: null, total: { toJSON: () => 10 } }
    expect(stripInternalMetadata(body)).toEqual({ payment_sessions: [{ data: { client_secret: "cs" } }], metadata: null, total: 10 })
    expect(stripInternalMetadata(undefined)).toBeUndefined()
  })
})

describe("resolvePixel", () => {
  const a = { id: "prod_a", pixel: "222222", token: "ta", variant_ids: ["var_a"] }
  const b = { id: "prod_b", pixel: "222222", token: "tb", variant_ids: ["var_b"] }
  const pixels = { store: { pixel: "111111", token: "ts" }, products: [a, b] }

  it("picks the store pixel, the event's product, or nothing", () => {
    expect(resolvePixel(pixels)?.token).toBe("ts")
    expect(resolvePixel(pixels, "222222", ["prod_b"])?.token).toBe("tb")
    expect(resolvePixel(pixels, "222222", ["var_b"])?.token).toBe("tb")
    expect(resolvePixel(pixels, "222222")?.token).toBe("ta")
    expect(resolvePixel(pixels, "333333")).toBeNull()
  })
})

describe("relayBrowserEvent", () => {
  it("keeps the browser's event_id and never returns the token", async () => {
    const pg = { raw: jest.fn(async (sql: string) => ({ rows: /FROM store/.test(sql) ? [{ pixel: "111111", token: "SECRET" }] : [] })) }
    const send = jest.fn(async () => ({ json: async () => ({ events_received: 1 }) }))
    ;(global as any).fetch = send
    const out = await relayBrowserEvent({ resolve: () => pg }, { eventName: "Purchase", eventId: "purchase_order_1", customData: { value: 1 } })
    expect(out).toEqual({ ok: true, events_received: 1 })
    const [url, init] = send.mock.calls[0] as any
    expect(url).toContain("/111111/events")
    expect(JSON.parse(init.body).data[0]).toMatchObject({ event_name: "Purchase", event_id: "purchase_order_1", action_source: "website" })
  })
})
