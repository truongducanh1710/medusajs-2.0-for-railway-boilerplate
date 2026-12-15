import { Metadata } from "next"
import { Suspense } from "react"

import { LocaleProvider } from "@lib/locale-context"
import { localeFromCountryCode } from "@lib/i18n"
import { getBaseURL } from "@lib/util/env"
import FacebookPixel from "@components/FacebookPixel"
import TikTokPixel from "@components/TikTokPixel"
import UtmCapture from "@components/UtmCapture"
import TrackingBeacon from "@components/TrackingBeacon"
import { getStoreMetadata } from "@lib/data/store"

// Ladipage-style landings: same tracking as (main), but no site nav, footer or floating contact,
// so the page owns the whole screen and its own CTAs.
export const metadata: Metadata = {
  metadataBase: new URL(getBaseURL()),
}

export default async function LandingLayout({
  children,
  params,
}: {
  children: React.ReactNode
  params: Promise<{ countryCode: string }>
}) {
  const { countryCode } = await params
  const locale = localeFromCountryCode(countryCode)
  const storeMeta = await getStoreMetadata()

  return (
    <LocaleProvider locale={locale}>
      <FacebookPixel storePixelId={storeMeta.fb_pixel_id || ""} />
      <TikTokPixel />
      <Suspense fallback={null}>
        <UtmCapture />
      </Suspense>
      <Suspense fallback={null}>
        <TrackingBeacon />
      </Suspense>
      <main>{children}</main>
    </LocaleProvider>
  )
}
