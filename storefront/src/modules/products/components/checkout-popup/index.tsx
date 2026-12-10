"use client"

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { HttpTypes } from "@medusajs/types"
import { prepareQuickCheckout } from "@lib/data/cart"
import SimpleCheckout from "@modules/checkout/templates/simple-checkout"
import QtyTiers from "@modules/products/components/bundle-selector/qty-tiers"

export type PopupBundleOption = {
  qty: number
  label: string
  badge?: string
  badgeColor?: string
  price: number
  originalPrice: number
  shippingFee?: number
  gifts?: { name: string; value: number; image?: string }[]
  image?: string
}

export type CartLineInput = Parameters<typeof prepareQuickCheckout>[0]

type Props = {
  product: HttpTypes.StoreProduct
  options: PopupBundleOption[]
  variantLabels: string[] // empty when product has a single variant
  // Quantity tiers of the active version (bundle_options_v2 qty_note / qty_unit)
  qtyNote?: string
  qtyUnit?: string
  activeVariantIdx: number
  onVariantChange: (idx: number) => void
  selected: number
  onSelect: (qty: number) => void
  // Cart line for the current pick — the popup keeps the cart in sync with it
  cartLine: CartLineInput
  /** "Pick 1 gift" control of the selected bundle (rendered by BundleSelector) */
  giftChoiceSlot?: ReactNode
  onClose: () => void
}

function formatVND(amount: number) {
  return new Intl.NumberFormat("vi-VN").format(Math.round(amount)) + "đ"
}


function GiftThumbnail({ image, name }: { image?: string; name: string }) {
  let source: string | undefined
  if (typeof image === "string" && image.trim()) {
    try {
      const url = new URL(image.trim(), "https://www.phanviet.vn")
      if (url.protocol === "https:" || url.protocol === "http:") source = image.trim()
    } catch {}
  }
  return source ? (
    <img src={source} alt={name} className="w-8 h-8 object-contain rounded-md border border-gray-200 bg-white flex-shrink-0" loading="lazy" />
  ) : (
    <span className="w-8 h-8 flex items-center justify-center flex-shrink-0 text-lg" aria-hidden="true">🎁</span>
  )
}

/**
 * Checkout popup on the product page: customer switches bundle and fills the form without
 * leaving the ad landing page. The cart is created/updated in the background while they type;
 * submit waits for the latest sync (ensureReady) and then runs the normal SimpleCheckout flow.
 */
export default function CheckoutPopup({
  product,
  options,
  variantLabels,
  qtyNote,
  qtyUnit,
  activeVariantIdx,
  onVariantChange,
  selected,
  onSelect,
  cartLine,
  giftChoiceSlot,
  onClose,
}: Props) {
  const [cart, setCart] = useState<HttpTypes.StoreCart | null>(null)
  const [syncing, setSyncing] = useState(true)
  const [syncError, setSyncError] = useState(false)
  const chainRef = useRef<Promise<any[] | null>>(Promise.resolve(null))
  const seqRef = useRef(0)

  // Serialize cart syncs (delete old bundle + add new must not interleave) and skip
  // intermediate picks when the customer taps through bundles quickly
  const syncCart = useCallback((line: CartLineInput) => {
    const seq = ++seqRef.current
    setSyncing(true)
    setSyncError(false)
    const run = chainRef.current
      .catch(() => null)
      .then(async () => {
        if (seq !== seqRef.current) return null
        const res = await prepareQuickCheckout(line)
        if (seq === seqRef.current) {
          setCart(res.cart)
          setSyncing(false)
        }
        return res.shippingOptions
      })
    run.catch((err) => {
      console.error("[CheckoutPopup] cart sync failed", err)
      if (seq === seqRef.current) {
        setSyncing(false)
        setSyncError(true)
      }
    })
    chainRef.current = run
  }, [])

  // Gifts are part of the key: picking another gift must rewrite the cart line metadata
  const lineKey = `${cartLine.variantId}:${cartLine.quantity}:${(cartLine.metadata as any)?.gifts ?? ""}:${(cartLine.metadata as any)?.unit_choices ?? ""}`
  useEffect(() => {
    syncCart(cartLine)
    // cartLine is rebuilt every render — only resync when the pick actually changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lineKey, syncCart])

  const ensureReady = useCallback(() => chainRef.current, [])

  // Back button closes the popup instead of leaving the landing page (FB/Zalo in-app browsers)
  // Track our history entry in a ref: Next's router replaceState()s right after, dropping custom keys
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const historyPushedRef = useRef(false)
  useEffect(() => {
    window.history.pushState({ pvCheckout: true }, "")
    historyPushedRef.current = true
    const onPop = () => {
      historyPushedRef.current = false
      onCloseRef.current()
    }
    window.addEventListener("popstate", onPop)
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => {
      window.removeEventListener("popstate", onPop)
      document.body.style.overflow = prevOverflow
    }
  }, [])

  const requestClose = () => {
    if (historyPushedRef.current) {
      window.history.back() // popstate → onClose
    } else {
      onClose()
    }
  }

  const selectedOpt = options.find((o) => o.qty === selected) || options[0]

  // Thu gọn mặc định: khách vừa chọn gói ở trang SP, popup chỉ nhắc lại gói + cho "Đổi gói"
  // để form nhập thông tin lên ngay màn hình đầu
  const [pickerOpen, setPickerOpen] = useState(false)

  const selectedSummary = selectedOpt && (
    <div className="flex items-center gap-2.5">
      {(selectedOpt.image || product.thumbnail) && (
        <img
          src={selectedOpt.image || product.thumbnail!}
          alt={selectedOpt.label}
          className="w-12 h-12 object-cover rounded-lg flex-shrink-0 border border-gray-100"
        />
      )}
      <div className="flex-1 min-w-0">
        <p className="font-black text-sm text-gray-900 line-clamp-2 leading-snug">{selectedOpt.label}</p>
        {variantLabels.length > 1 && (
          <p className="text-[11px] text-gray-500 line-clamp-1">{variantLabels[activeVariantIdx]}</p>
        )}
        <p className="mt-0.5">
          <span className="font-black text-sm text-orange-500">{formatVND(selectedOpt.price)}</span>
          {selectedOpt.originalPrice > selectedOpt.price && (
            <span className="ml-1.5 text-[11px] text-gray-400 line-through">{formatVND(selectedOpt.originalPrice)}</span>
          )}
        </p>
        {selectedOpt.shippingFee != null && (
          <p className="text-[11px] font-semibold text-gray-600">
            {selectedOpt.shippingFee > 0
              ? `Ship ${formatVND(selectedOpt.shippingFee)} · Tổng ${formatVND(selectedOpt.price + selectedOpt.shippingFee)}`
              : "Miễn phí giao hàng"}
          </p>
        )}
      </div>
      <button
        onClick={() => setPickerOpen(true)}
        className="flex-shrink-0 text-xs font-bold text-blue-600 border border-blue-200 bg-blue-50 rounded-lg px-2.5 py-1.5"
      >
        Đổi gói ▾
      </button>
    </div>
  )

  const selectedGifts = selectedOpt?.gifts?.length ? (
    <div className="bg-orange-50 border border-orange-100 rounded-lg px-2.5 py-1.5 space-y-0.5">
      {selectedOpt.gifts.map((g, i) => (
        <div key={i} className="flex items-center gap-2 py-0.5">
          <GiftThumbnail image={g.image} name={g.name} />
          <p className="text-[11px] text-gray-700 font-semibold leading-tight line-clamp-2">
            <span className="text-orange-600 font-black">TẶNG</span> {g.name}
          </p>
        </div>
      ))}
    </div>
  ) : null

  const syncErrorLine = syncError && (
    <p className="text-xs text-red-600 font-semibold">
      Chưa cập nhật được giỏ hàng —{" "}
      <button className="underline" onClick={() => syncCart(cartLine)}>thử lại</button>
    </p>
  )

  const isTrueFlag = (v: unknown) => v === true || v === "true"
  const isDigitalProduct = isTrueFlag(product.metadata?.digital_delivery)
  // Per-version image + description lines from bundle_options_v2 (digital products)
  const versionMeta: Record<string, { image?: string; desc?: string[] }> = (() => {
    try {
      const raw = product.metadata?.bundle_options_v2
      const parsed = typeof raw === "string" ? JSON.parse(raw) : raw
      const out: Record<string, { image?: string; desc?: string[] }> = {}
      for (const vc of parsed?.variants ?? []) out[vc.variantId] = { image: vc.thumb || vc.image, desc: vc.desc }
      return out
    } catch {
      return {}
    }
  })()
  const digitalVersions = isDigitalProduct && variantLabels.length > 1
    // Same order as the page picker (bundle_options_v2), not the product's variant order
    ? (product.variants ?? []).filter((v) => variantLabels.includes(v.title ?? ""))
        .sort((a, b) => variantLabels.indexOf(a.title ?? "") - variantLabels.indexOf(b.title ?? ""))
        .map((v) => ({
        id: v.id,
        title: v.title ?? "",
        price: Number(v.calculated_price?.calculated_amount ?? 0),
        ships: isTrueFlag(v.metadata?.requires_shipping),
        image: versionMeta[v.id]?.image,
        desc: Array.isArray(versionMeta[v.id]?.desc) ? versionMeta[v.id]!.desc! : [],
      }))
    : []

  const bundlePicker = digitalVersions.length > 1 ? (
    <div className="space-y-2">
      <p className="font-black text-sm text-gray-900">Chọn phiên bản</p>
      {digitalVersions.map((dv) => {
        const vi = variantLabels.indexOf(dv.title)
        const isSel = vi === activeVariantIdx
        const hasTiers = isSel && options.length > 1
        return (
          <div key={dv.id}>
          <button
            onClick={() => onVariantChange(vi)}
            className={`w-full text-left rounded-xl border-2 px-3 py-2.5 ${isSel ? "border-blue-600 bg-blue-50/40" : "border-gray-200"}`}
          >
            <span className="flex items-center gap-2.5">
              <span className={`w-4 h-4 rounded-full border-2 flex items-center justify-center flex-shrink-0 ${isSel ? "border-blue-600" : "border-gray-300"}`}>
                {isSel && <span className="w-2 h-2 rounded-full bg-blue-600" />}
              </span>
              {dv.image && !isSel && (
                <img src={dv.image} alt="" className="w-11 h-11 rounded-lg object-cover flex-shrink-0 border border-gray-200" />
              )}
              <span className="flex-1 min-w-0">
                <span className="block font-black text-sm text-gray-900">{dv.title}</span>
                {!isSel && (
                  <span className="block text-[11px] text-gray-600">{dv.ships ? "Lịch giấy giao tận nhà + file ngay" : "File PDF + video, không có lịch giấy"}</span>
                )}
              </span>
              <span className="font-black text-sm text-orange-500 flex-shrink-0">{formatVND(hasTiers && selectedOpt ? selectedOpt.price : dv.price)}</span>
            </span>
            {isSel && (dv.image || dv.desc.length > 0) && (
              <span className="flex gap-2.5 mt-2 items-start">
                {dv.image && <img src={dv.image} alt={dv.title} className="w-[42%] flex-shrink-0 rounded-lg border border-gray-200" />}
                {dv.desc.length > 0 && (
                  <span className="block flex-1 space-y-1">
                    {dv.desc.map((line, li) => (
                      <span key={li} className="block text-[12.5px] text-gray-700 leading-snug">{line}</span>
                    ))}
                  </span>
                )}
              </span>
            )}
          </button>
          {hasTiers && <QtyTiers options={options} selected={selected} onSelect={onSelect} note={qtyNote} unit={qtyUnit} />}
          </div>
        )
      })}
      {syncErrorLine}
    </div>
  ) : !pickerOpen ? (
    <div className="space-y-2">
      {selectedSummary}
      {selectedGifts}
      {giftChoiceSlot}
      {syncErrorLine}
    </div>
  ) : (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <p className="font-black text-sm text-gray-900">Chọn gói</p>
        <button onClick={() => setPickerOpen(false)} className="text-xs font-bold text-gray-500 px-1">
          Thu gọn ▴
        </button>
      </div>
      {variantLabels.length > 1 && (
        <div className="flex gap-2 flex-wrap pb-1">
          {variantLabels.map((label, vi) => (
            <button
              key={label + vi}
              onClick={() => onVariantChange(vi)}
              className={`px-3 py-1.5 rounded-full text-xs font-bold border-2 transition-all ${
                activeVariantIdx === vi
                  ? "border-blue-600 bg-blue-600 text-white"
                  : "border-gray-300 bg-white text-gray-600"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {options.map((opt) => {
        const isSelected = opt.qty === selectedOpt?.qty
        return (
          <button
            key={opt.qty}
            onClick={() => {
              onSelect(opt.qty)
              setPickerOpen(false)
            }}
            className={`w-full text-left rounded-xl border-2 transition-all overflow-hidden ${
              isSelected ? "border-blue-600 bg-blue-50/40" : "border-gray-200"
            }`}
          >
            <div className="px-3 py-2.5 flex items-center gap-2.5">
              <span
                className={`w-4 h-4 rounded-full border-2 flex items-center justify-center flex-shrink-0 ${
                  isSelected ? "border-blue-600" : "border-gray-300"
                }`}
              >
                {isSelected && <span className="w-2 h-2 rounded-full bg-blue-600" />}
              </span>
              {(opt.image || product.thumbnail) && (
                <img
                  src={opt.image || product.thumbnail!}
                  alt={opt.label}
                  className="w-10 h-10 object-cover rounded-lg flex-shrink-0"
                />
              )}
              <span className="flex-1 min-w-0">
                <span className="block font-black text-sm text-gray-900 line-clamp-1">{opt.label}</span>
                {opt.badge ? (
                  <span className="block text-[11px] font-bold text-red-500">{opt.badge}</span>
                ) : opt.gifts && opt.gifts.length > 0 ? (
                  <span className="block text-[11px] font-semibold text-blue-600">
                    +{opt.gifts.length} quà tặng miễn phí
                  </span>
                ) : null}
              </span>
              <span className="text-right flex-shrink-0">
                <span className="block font-black text-sm text-orange-500">{formatVND(opt.price)}</span>
                {opt.shippingFee != null && (
                  <span className="block text-[11px] font-semibold text-gray-600">
                    {opt.shippingFee > 0 ? `+ ${formatVND(opt.shippingFee)} ship` : "Miễn phí giao hàng"}
                  </span>
                )}
                <span className="block text-[11px] text-gray-400 line-through">{formatVND(opt.originalPrice)}</span>
              </span>
            </div>
            {isSelected && opt.gifts && opt.gifts.length > 0 && (
              <div className="border-t border-dashed border-blue-200 bg-blue-50 px-3 py-2 space-y-1">
                {opt.gifts.map((g, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <GiftThumbnail image={g.image} name={g.name} />
                    <p className="text-[11px] text-gray-700 font-semibold leading-tight line-clamp-2">
                      <span className="text-blue-600 font-black">TẶNG</span> {g.name}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </button>
        )
      })}
      {giftChoiceSlot}
      {syncErrorLine}
    </div>
  )

  const bundleVariantIds = (product.variants ?? []).map((v) => v.id)

  // Digital product: SePay only, email required, address only for variants that ship
  const isTrue = (v: unknown) => v === true || v === "true"
  // Gifts of the picked version (bundle_options_v2 variants[].gifts, tagged by payment method)
  const versionGifts = (() => {
    try {
      const raw = product.metadata?.bundle_options_v2
      const vc = (typeof raw === "string" ? JSON.parse(raw) : raw)?.variants?.find((x: any) => x.variantId === cartLine.variantId)
      return Array.isArray(vc?.gifts) ? vc.gifts.filter((g: any) => g && typeof g.name === "string" && g.name.trim()) : []
    } catch { return [] }
  })() as { name: string; when?: "any" | "transfer" }[]
  const digitalDelivery = isTrue(product.metadata?.digital_delivery)
    ? {
        requiresShipping: isTrue(
          (product.variants ?? []).find((v) => v.id === cartLine.variantId)?.metadata?.requires_shipping
        ),
        gifts: versionGifts,
      }
    : undefined

  // Portal to body: a transformed ancestor on the product page would break position: fixed
  return createPortal(
    // Above ChatBot / FloatingContact / SocialProofPopup (zIndex 9997–9999)
    <div className="fixed inset-0 flex items-end sm:items-center justify-center" style={{ zIndex: 10000 }}>
      <div className="absolute inset-0 bg-black/50 pv-fade-in" onClick={requestClose} />
      {/* No transform left after the animation — SepayModal inside uses position: fixed */}
      <div
        className="relative w-full sm:max-w-lg bg-gray-50 rounded-t-2xl sm:rounded-2xl overflow-y-auto overscroll-contain shadow-2xl pv-sheet-in"
        style={{ maxHeight: "92dvh" }}
        role="dialog"
        aria-modal="true"
        aria-label="Đặt hàng"
      >
        <SimpleCheckout
          cart={cart}
          shippingOptions={null}
          embedded
          onClose={requestClose}
          bundlePicker={bundlePicker}
          bundleVariantIds={bundleVariantIds}
          pendingBundlePrice={selectedOpt?.price}
          pendingShippingFee={selectedOpt?.shippingFee}
          pendingPaymentDiscount={cartLine.metadata?.payment_discount_amount}
          compareAtBundlePrice={selectedOpt?.originalPrice}
          syncing={syncing}
          ensureReady={ensureReady}
          digitalDelivery={digitalDelivery}
          codOnly={isTrue(product.metadata?.cod_only)}
        />
      </div>
      <style>{`
        @keyframes pvFadeIn { from { opacity: 0 } to { opacity: 1 } }
        @keyframes pvSheetIn { from { transform: translateY(24px); opacity: 0 } to { transform: translateY(0); opacity: 1 } }
        .pv-fade-in { animation: pvFadeIn .18s ease-out }
        .pv-sheet-in { animation: pvSheetIn .22s ease-out }
      `}</style>
    </div>,
    document.body
  )
}
