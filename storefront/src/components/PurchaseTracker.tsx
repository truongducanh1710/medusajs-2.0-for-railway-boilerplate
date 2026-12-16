"use client"

import { useEffect } from "react"
import { sendCAPIViaRoute } from "@lib/pixel"
import { getUtmFromCookie } from "@lib/utm"
import { loadProductTikTokPixel, ttqTrack } from "@lib/tiktok"

export default function PurchaseTracker({
  orderId,
  value,
  currency,
  contentIds,
  productPixelId,
  paymentMethod = "cod",
  tiktokPixelId,
}: {
  orderId: string
  value: number
  currency: string
  contentIds: string[]
  productPixelId?: string
  paymentMethod?: string
  tiktokPixelId?: string
}) {
  useEffect(() => {
    if (typeof window === "undefined") return

    const utm = getUtmFromCookie()

    const customData = {
      value,
      currency,
      order_id: orderId,
      content_ids: contentIds,
      content_type: "product",
      ...utm,
    }

    // Sepay (chuyển khoản) → đã thanh toán thật → bắn Purchase ngay
    // COD → chưa chắc giao được → bắn CompleteRegistration, Purchase bắn sau khi Pancake status=3
    const eventName = paymentMethod === "sepay" ? "Purchase" : "CompleteRegistration"

    // event_id cố định theo orderId để dedup với CAPI backend
    // Backend dùng "purchase_{orderId}" → cùng key → FB chỉ tính 1 lần
    const eventId = `${eventName.toLowerCase()}_${orderId}`

    if (window.fbq) {
      window.fbq("track", eventName, customData, { eventID: eventId })
    }

    // TikTok — no server-side follow-up, so every order (COD + Sepay) counts
    // as PlaceAnOrder + CompletePayment for ads optimization
    const ttData = {
      contents: contentIds.map((id) => ({ content_id: id, content_type: "product" })),
      value,
      currency,
    }
    loadProductTikTokPixel(tiktokPixelId)
    ttqTrack("PlaceAnOrder", ttData, `placeorder_${orderId}`)
    ttqTrack("CompletePayment", ttData, `completepayment_${orderId}`)

    // CAPI → pixel chung
    sendCAPIViaRoute({
      eventName,
      eventId,
      eventSourceUrl: window.location.href,
      customData,
    })

    // CAPI → pixel riêng sản phẩm (nếu có; backend bỏ qua pixel không có token)
    if (productPixelId) {
      sendCAPIViaRoute({
        eventName,
        eventId,
        eventSourceUrl: window.location.href,
        pixelId: productPixelId,
        customData,
      })
    }
  }, [orderId])

  return null
}
