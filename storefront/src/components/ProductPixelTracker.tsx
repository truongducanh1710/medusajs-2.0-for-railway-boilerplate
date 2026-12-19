"use client"

import { useEffect, useRef } from "react"
import { generateEventId, sendCAPIViaRoute } from "@lib/pixel"
import { loadProductTikTokPixel, ttqTrack } from "@lib/tiktok"

const SCROLL_MILESTONES = [25, 50, 75, 100]
const TIME_MILESTONES = [10, 30, 60, 90, 120, 180, 300] // seconds

function fireCustomEvent(name: string) {
  if (typeof window === "undefined" || !window.fbq) return
  window.fbq("trackCustom", name, {}, { eventID: generateEventId() })
}

function altPixelIds(altPixels?: string): string[] {
  const key = new URLSearchParams(window.location.search).get("px2")
  if (!key || !altPixels) return []
  try {
    const map = JSON.parse(altPixels)
    const id = Object.prototype.hasOwnProperty.call(map, key) ? String(map[key]) : ""
    return /^\d{10,20}$/.test(id) ? [id] : []
  } catch {
    return []
  }
}

export default function ProductPixelTracker({
  pixelIds,
  productId,
  productTitle,
  price,
  currency,
  productPixelId,
  tiktokPixelId,
  altPixels,
}: {
  pixelIds: string[]
  productId: string
  productTitle: string
  price: number
  currency: string
  productPixelId?: string
  tiktokPixelId?: string
  // Extra pixels that only load when the ad link carries ?px2=<key>, e.g. {"cv":"9436..."}.
  // Lets one camp optimise on another pixel without sending it everyone else's traffic.
  altPixels?: string
}) {
  const scrollFired = useRef(new Set<number>())
  const timeFired = useRef(new Set<number>())
  const startTime = useRef(Date.now())

  // ViewContent + init per-product pixels
  useEffect(() => {
    if (typeof window === "undefined") return

    // TikTok — independent of fbq readiness (ttq stub queues until loaded)
    loadProductTikTokPixel(tiktokPixelId)
    ttqTrack("ViewContent", {
      contents: [{ content_id: productId, content_type: "product", content_name: productTitle, price }],
      value: price,
      currency,
    })

    const fire = () => {
      // Init per-product pixels (store pixel already inited by FacebookPixel).
      // fbq:ready guarantees the store pixel is up, so init order is correct.
      const ids = Array.from(new Set([...pixelIds, ...altPixelIds(altPixels)]))
      for (const id of ids) {
        window.fbq?.("init", id)
      }

      // Give the product pixel its own PageView — it was not inited yet when
      // FacebookPixel fired the store PageView on hard load.
      for (const id of ids) {
        window.fbq?.("trackSingle", id, "PageView")
      }

      const eventId = generateEventId()
      window.fbq?.(
        "track",
        "ViewContent",
        {
          content_ids: [productId],
          content_name: productTitle,
          content_type: "product",
          value: price,
          currency,
        },
        { eventID: eventId }
      )

      // CAPI — global pixel (token looked up by the backend)
      sendCAPIViaRoute({
        eventName: "ViewContent",
        eventId,
        eventSourceUrl: window.location.href,
        customData: {
          content_ids: [productId],
          content_name: productTitle,
          content_type: "product",
          value: price,
          currency,
        },
      })

      // CAPI — per-product pixel (the backend skips pixels without a token)
      if (productPixelId) {
        sendCAPIViaRoute({
          eventName: "ViewContent",
          eventId,
          eventSourceUrl: window.location.href,
          pixelId: productPixelId,
          customData: {
            content_ids: [productId],
            content_name: productTitle,
            content_type: "product",
            value: price,
            currency,
          },
        })
      }

      scrollFired.current.clear()
      timeFired.current.clear()
      startTime.current = Date.now()
    }

    // Wait for FacebookPixel to finish initing the store pixel, so init order
    // is correct (store first, then product) and both pixels are live.
    if (window.__fbqReady) {
      fire()
    } else {
      window.addEventListener("fbq:ready", fire, { once: true })
      return () => window.removeEventListener("fbq:ready", fire)
    }
  }, [productId])

  // Scroll depth tracking
  useEffect(() => {
    function onScroll() {
      const scrolled = window.scrollY + window.innerHeight
      const total = document.documentElement.scrollHeight
      const pct = Math.round((scrolled / total) * 100)

      for (const milestone of SCROLL_MILESTONES) {
        if (pct >= milestone && !scrollFired.current.has(milestone)) {
          scrollFired.current.add(milestone)
          fireCustomEvent(`ScrollDepth_${milestone}_percent`)
        }
      }
    }

    window.addEventListener("scroll", onScroll, { passive: true })
    return () => window.removeEventListener("scroll", onScroll)
  }, [productId])

  // Time on page tracking
  useEffect(() => {
    const interval = setInterval(() => {
      const elapsed = Math.floor((Date.now() - startTime.current) / 1000)

      for (const milestone of TIME_MILESTONES) {
        if (elapsed >= milestone && !timeFired.current.has(milestone)) {
          timeFired.current.add(milestone)
          fireCustomEvent(`TimeOnPage_${milestone}_seconds`)
        }
      }

      // Stop checking after last milestone
      if (elapsed >= TIME_MILESTONES[TIME_MILESTONES.length - 1]) {
        clearInterval(interval)
      }
    }, 5000)

    return () => clearInterval(interval)
  }, [productId])

  return null
}
