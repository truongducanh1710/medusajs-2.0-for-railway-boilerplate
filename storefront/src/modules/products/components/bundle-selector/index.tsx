"use client"

import { useState, useEffect } from "react"
import { trackFunnel } from "@lib/funnel"
import { HttpTypes } from "@medusajs/types"
import { addToCart } from "@lib/data/cart"
import { generateEventId } from "@lib/pixel"
import { useParams, useRouter } from "next/navigation"
import CheckoutPopup from "@modules/products/components/checkout-popup"
import CheckoutTracker from "@components/CheckoutTracker"
import { loadProductTikTokPixel, ttqTrack } from "@lib/tiktok"
import QtyTiers from "./qty-tiers"
import VersionGifts, { validGifts, type VersionGift } from "./version-gifts"
import GiftChoicePicker, { validGiftChoice, type GiftChoice } from "./gift-choice"
import UnitChoicePicker, { validUnitChoice, unitChoicesText } from "./unit-choice"

type GiftItem = {
  image?: string
  name: string
  value: number
  sku?: string
}

type BundleOption = {
  qty: number
  label: string
  badge?: string
  badgeColor?: string
  price: number
  originalPrice: number
  shippingFee?: number
  gifts?: GiftItem[]
  /** Customer picks 1 of these items; the pick is merged into gifts (first) */
  giftChoice?: GiftChoice
  image?: string
  /** Always-visible offer line under the label (e.g. "🚚 Miễn phí ship · 🎁 Tặng chổi cọ xoong") */
  perks?: string
}

type VariantBundleConfig = {
  variantId: string
  label: string
  image?: string
  /** Short bullet lines explaining what this version includes (digital version cards) */
  desc?: string[]
  /** Clean product shot (no small text) for the version card; `image` stays the gallery infographic */
  thumb?: string
  /** Quantity tiers (2+ options): short promo line shown under the quantity stepper */
  qty_note?: string
  /** Unit word for the stepper ("cuốn") */
  qty_unit?: string
  /** Gifts of this version, each tagged by the payment method that earns it */
  gifts?: VersionGift[]
  options: BundleOption[]
}

type Props = {
  product: HttpTypes.StoreProduct
  region: HttpTypes.StoreRegion
}

function formatVND(amount: number) {
  return new Intl.NumberFormat("vi-VN").format(Math.round(amount)) + "đ"
}

function Countdown({ minutes = 17 }: { minutes?: number }) {
  const [secs, setSecs] = useState(minutes * 60)

  useEffect(() => {
    const t = setInterval(() => setSecs((s) => (s > 0 ? s - 1 : 0)), 1000)
    return () => clearInterval(t)
  }, [])

  const m = String(Math.floor(secs / 60)).padStart(2, "0")
  const s = String(secs % 60).padStart(2, "0")

  return (
    <span
      className="font-black tabular-nums"
      style={{ display: "inline-block", minWidth: "3.2ch", textAlign: "center" }}
    >
      {m}:{s}
    </span>
  )
}

export default function BundleSelector({ product, region }: Props) {
  const [adding, setAdding] = useState(false)
  const [activeVariantIdx, setActiveVariantIdx] = useState(0)
  // bundle qty → index of the picked gift in that option's giftChoice
  const [giftPick, setGiftPick] = useState<Record<number, number>>({})
  // index of the picked unit_choice item per unit (box 1, box 2, ...)
  const [unitPicks, setUnitPicks] = useState<number[]>([])
  const unitChoice = validUnitChoice(product.metadata?.unit_choice)
  const params = useParams()
  const countryCode = params.countryCode as string
  const router = useRouter()

  // Check for v2 multi-variant bundle config
  let variantConfigs: VariantBundleConfig[] = []
  try {
    const rawV2 = product.metadata?.bundle_options_v2 as string
    if (rawV2) {
      const parsed = JSON.parse(rawV2)
      if (parsed?.variants?.length > 0) variantConfigs = parsed.variants
    }
  } catch {}

  // Chỉ giữ config cho variant còn tồn tại, override label theo title thực tế
  const variantConfigs2 = variantConfigs
    .filter(vc => product.variants?.some(v => v.id === vc.variantId))
    .map(vc => {
      const realVariant = product.variants?.find(v => v.id === vc.variantId)
      return realVariant && realVariant.title !== vc.label
        ? { ...vc, label: realVariant.title }
        : vc
    })

  const isMultiVariant = variantConfigs2.length > 1
  const activeVarConfig = isMultiVariant ? variantConfigs2[activeVariantIdx] : null

  // Find actual Medusa variant for the active config
  const activeVariant = isMultiVariant
    ? product.variants?.find(v => v.id === activeVarConfig?.variantId) ?? product.variants?.[0]
    : product.variants?.[0]

  const variant = activeVariant
  // Digital product version that ships a printed item: COD only, files emailed on delivery (user 28/11)
  const activeShips = (variant?.metadata as any)?.requires_shipping === true || (variant?.metadata as any)?.requires_shipping === "true"
  const basePrice =
    variant?.calculated_price?.calculated_amount ??
    variant?.prices?.[0]?.amount ??
    0

  const defaultGifts: GiftItem[] = [
    { name: "Túi đựng sản phẩm cao cấp", value: 89000 },
    { name: "Hướng dẫn sử dụng chi tiết", value: 49000 },
  ]

  // Load bundle options: v2 (per-variant) → v1 (single) → defaults
  let options: BundleOption[] = []
  if (isMultiVariant && activeVarConfig?.options?.length) {
    options = activeVarConfig.options.map(o => ({
      ...o,
      gifts: o.gifts && o.gifts.filter(g => g.name).length > 0 ? o.gifts.filter(g => g.name) : undefined,
    }))
  } else {
    try {
      const rawOpts = product.metadata?.bundle_options as string
      if (rawOpts) {
        const parsed = JSON.parse(rawOpts)
        options = parsed.map((o: any) => ({
          ...o,
          image: o.image || undefined,
          gifts: o.gifts && o.gifts.filter((g: GiftItem) => g.name).length > 0
            ? o.gifts.filter((g: GiftItem) => g.name)
            : undefined,
        }))
      }
    } catch {}
  }

  if (!options.length) {
    options = [
      { qty: 1, label: "1 SẢN PHẨM", price: basePrice, originalPrice: Math.round(basePrice * 1.4) },
      { qty: 2, label: "MUA 1 TẶNG 1", badge: "HÔM NAY THÔI", badgeColor: "bg-orange-500", price: Math.round(basePrice * 1.6), originalPrice: Math.round(basePrice * 2.8), gifts: defaultGifts },
      { qty: 3, label: "MUA 2 TẶNG 1", badge: "TIẾT KIỆM NHẤT 🔥", badgeColor: "bg-red-500", price: Math.round(basePrice * 2.2), originalPrice: Math.round(basePrice * 4.2), gifts: defaultGifts },
    ]
  }

  options = options.map((option) => {
    const choice = validGiftChoice(option.giftChoice)
    if (!choice) return { ...option, giftChoice: undefined }
    const picked = choice.items[giftPick[option.qty] ?? 0] ?? choice.items[0]
    const pickedGift: GiftItem = { name: picked.name, value: Number(picked.value) || 0, image: picked.image, ...(picked.sku ? { sku: picked.sku } : {}) }
    return { ...option, giftChoice: choice, gifts: [pickedGift, ...(option.gifts ?? [])] }
  })

  options = options.map((option) => ({
    ...option,
    shippingFee: typeof option.shippingFee === "number" && Number.isFinite(option.shippingFee) && option.shippingFee >= 0
      ? Math.floor(option.shippingFee)
      : undefined,
  }))

  const [selected, setSelected] = useState(() => {
    const qty = Number(product.metadata?.bundle_default_qty)
    return Number.isInteger(qty) && options.some((option) => option.qty === qty) ? qty : 1
  })
  const [pendingLandingCheckout, setPendingLandingCheckout] = useState<number | null>(null)

  const selectedOpt = options.find((o) => o.qty === selected) || options[0]

  // Sync lựa chọn hiện tại lên StickyBar qua CustomEvent
  useEffect(() => {
    if (!selectedOpt) return
    const galleryEnabled = product.metadata?.bundle_gallery_sync === true
    if (galleryEnabled) {
      const shared = window as Window & {
        __pvBundleGallerySelections?: Record<string, { qty: number; image?: string }>
      }
      shared.__pvBundleGallerySelections ??= {}
      shared.__pvBundleGallerySelections[product.id] = { qty: selectedOpt.qty, image: selectedOpt.image }
    }
    window.dispatchEvent(new CustomEvent("pvb-bundle-select", {
      detail: {
        productId: product.id,
        image: galleryEnabled ? selectedOpt.image : undefined,
        price: selectedOpt.price,
        label: selectedOpt.label,
        qty: selectedOpt.qty,
        variantLabel: isMultiVariant ? activeVarConfig?.label : undefined,
      }
    }))
  }, [selected, activeVariantIdx, selectedOpt?.price, selectedOpt?.image, selectedOpt?.label, product.id, product.metadata?.bundle_gallery_sync])

  // Cart line for the current pick: quantity = số thật khách chọn, bundle_price = tổng giá bundle,
  // bundle_options lưu lại để cart-drawer / checkout tính lại giá khi +/-
  const cartLine = {
    variantId: variant?.id ?? "",
    quantity: selected,
    countryCode,
    // Xóa mọi dòng của SP này trước khi add (đổi gói thay vì cộng dồn).
    // Làm ở server action vì cookie _medusa_cart_id là httpOnly, JS không đọc được.
    replaceVariantIds: product.variants?.map(v => v.id) ?? [],
    metadata: {
      bundle_qty: selected,
      bundle_price: selectedOpt.price,
      bundle_label: selectedOpt.label,
      ...(selectedOpt.shippingFee != null ? { bundle_shipping_fee: selectedOpt.shippingFee } : {}),
      // QR incentive: variant metadata wins over product metadata (e.g. only the printed
      // calendar variant of a digital product gets -10K)
      ...(((variant?.metadata as any)?.payment_discount_amount ?? product.metadata?.payment_discount_amount) != null
        ? { payment_discount_amount: (variant?.metadata as any)?.payment_discount_amount ?? product.metadata?.payment_discount_amount }
        : {}),
      bundle_options: JSON.stringify(options.map(o => ({ qty: o.qty, price: o.price, originalPrice: o.originalPrice, label: o.label, gifts: o.gifts, shippingFee: o.shippingFee }))),
      ...(selectedOpt.gifts?.length ? { gifts: JSON.stringify(selectedOpt.gifts) } : {}),
      ...(selectedOpt.giftChoice ? { gift_choice: selectedOpt.gifts?.[0]?.name } : {}),
      ...(unitChoice ? { unit_choices: unitChoicesText(unitChoice, unitPicks, selected) } : {}),
    },
  }

  // Popup đặt hàng ngay trên trang SP (mặc định). metadata.checkout_mode = "page" → luồng cũ /checkout
  const popupMode = product.metadata?.checkout_mode !== "page"
  const [popupOpen, setPopupOpen] = useState(false)
  const [popupEverOpened, setPopupEverOpened] = useState(false)

  const changeVariant = (vi: number) => {
    // Re-tapping the picked version must not reset its chosen quantity
    if (vi === activeVariantIdx) return
    trackFunnel("variant_select", vi, { repeat: true })
    setActiveVariantIdx(vi)
    setSelected(1)
    const vc = variantConfigs2[vi]
    const imgUrl = vc?.image || vc?.options?.[0]?.image
    if (imgUrl && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("variant-image-change", { detail: imgUrl }))
    }
  }

  const handleAdd = async () => {
    if (!variant?.id || adding || popupOpen) return
    if (!popupMode) setAdding(true)

    // Fire ATC immediately so Meta captures intent even if /checkout redirect fails.
    // Store the eventID in sessionStorage so CheckoutTracker reuses the same ID → Meta dedup.
    const atcEventId = generateEventId()
    sessionStorage.setItem("atc_event_id", atcEventId)
    if (typeof window !== "undefined" && window.fbq) {
      window.fbq("track", "AddToCart", {
        content_ids: [variant.id],
        content_name: product.title,
        content_type: "product",
        value: selectedOpt.price,
        currency: "VND",
        num_items: selected,
      }, { eventID: atcEventId })
    }
    loadProductTikTokPixel(productMeta.tiktok_pixel_id)
    ttqTrack("AddToCart", {
      contents: [{ content_id: variant.id, content_type: "product", content_name: product.title, quantity: selected, price: selectedOpt.price }],
      value: selectedOpt.price,
      currency: "VND",
    }, atcEventId)

    if (popupMode) {
      // Popup tự tạo/cập nhật giỏ ngầm trong lúc khách điền form
      setPopupOpen(true)
      setPopupEverOpened(true)
      return
    }

    try {
      await addToCart(cartLine)
      // Client navigation thay full page reload — nhanh hơn rõ rệt.
      // addToCart đã revalidateTag("cart") nên server component checkout fetch cart mới.
      router.push(`/${countryCode}/checkout`)
    } catch (e) {
      console.error("[BundleSelector] addToCart failed", e)
      setAdding(false)
    }
  }

  // CMS offer cards share the same selection as the native picker and checkout.
  useEffect(() => {
    const root = document.getElementById("pv-tray-landing")
    if (!root) return
    root.querySelectorAll<HTMLInputElement>('input[name="pv-tray-offer"]').forEach((radio) => {
      radio.checked = Number(radio.value) === selected
    })
    const orderButton = root.querySelector<HTMLElement>("#pv-tray-order")
    if (orderButton) {
      orderButton.dataset.pvBundleQty = String(selected)
      orderButton.textContent = `Đặt ${selectedOpt.label} — ${formatVND(selectedOpt.price + (selectedOpt.shippingFee ?? 0))}`
    }
    const stickyPrice = root.querySelector<HTMLElement>("#pv-tray-sticky-price")
    if (stickyPrice) stickyPrice.textContent = formatVND(selectedOpt.price + (selectedOpt.shippingFee ?? 0))
    const stickyLabel = root.querySelector<HTMLElement>("#pv-tray-sticky-label")
    if (stickyLabel) stickyLabel.textContent = selectedOpt.shippingFee
      ? `${selectedOpt.label} · đã gồm phí ship`
      : `${selectedOpt.label} · miễn phí giao hàng`
    const stickyAction = root.querySelector<HTMLElement>("#pv-tray-sticky-action")
    if (stickyAction) {
      stickyAction.dataset.pvBundleQty = String(selected)
      stickyAction.textContent = `Đặt ${selected === 1 ? "1 bộ" : `combo ${selected}`}`
    }
  }, [selected, activeVariantIdx, selectedOpt.price, selectedOpt.label, selectedOpt.shippingFee])

  useEffect(() => {
    const handler = (event: Event) => {
      const radio = event.target
      if (!(radio instanceof HTMLInputElement) || radio.name !== "pv-tray-offer" || !radio.checked || !radio.closest("#pv-tray-landing") || adding || popupOpen) return
      const qty = Number(radio.value)
      if (Number.isInteger(qty) && options.some((option) => option.qty === qty)) setSelected(qty)
    }
    document.addEventListener("change", handler)
    return () => document.removeEventListener("change", handler)
  })

  // Only this landing opts into CMS buttons; other product content keeps its existing behavior.
  useEffect(() => {
    const handler = (event: MouseEvent) => {
      if (!(event.target instanceof Element) || adding || popupOpen) return
      const button = event.target.closest("[data-pv-bundle-qty]")
      if (!button?.closest("#pv-tray-landing")) return
      const qty = Number(button.getAttribute("data-pv-bundle-qty"))
      if (!Number.isInteger(qty) || !options.some((option) => option.qty === qty)) return
      event.preventDefault()
      setSelected(qty)
      if (button.hasAttribute("data-pv-bundle-checkout") && button.getAttribute("data-pv-bundle-checkout") !== "false") {
        setPendingLandingCheckout(qty)
      } else {
        const href = button.getAttribute("href")
        const target = href?.startsWith("#") ? document.getElementById(href.slice(1)) : null
        if (target?.closest("#pv-tray-landing")) target.scrollIntoView({ behavior: "smooth" })
        else document.getElementById("bundle-selector")?.scrollIntoView({ behavior: "smooth" })
      }
    }
    document.addEventListener("click", handler)
    return () => document.removeEventListener("click", handler)
  })

  // Wait for selection to commit so popup/cart/pixel all receive the requested offer.
  useEffect(() => {
    if (pendingLandingCheckout == null || selected !== pendingLandingCheckout) return
    setPendingLandingCheckout(null)
    handleAdd()
    // handleAdd is recreated with the committed selection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingLandingCheckout, selected, activeVariantIdx])

  // StickyBuyBar kích hoạt đặt hàng qua event — đăng ký lại mỗi render
  // để handleAdd luôn thấy gói đang chọn mới nhất
  useEffect(() => {
    const handler = () => { handleAdd() }
    window.addEventListener("pvb-order-now", handler)
    return () => window.removeEventListener("pvb-order-now", handler)
  })

  // Phát trạng thái loading cho StickyBuyBar mirror
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("pvb-order-state", { detail: { adding } }))
  }, [adding])

  const productMeta = (product.metadata ?? {}) as Record<string, any>
  // Digital product: every version shown as its own priced card, no fake urgency/return badges
  const isDigital = productMeta.digital_delivery === true || productMeta.digital_delivery === "true"
  const versionCards = isDigital && isMultiVariant

  return (
    <div className="rounded-2xl overflow-hidden border border-gray-200 shadow-sm">
      {popupOpen && (
        <CheckoutPopup
          product={product}
          options={options}
          variantLabels={isMultiVariant ? variantConfigs2.map(vc => vc.label ?? "") : []}
          qtyNote={activeVarConfig?.qty_note}
          qtyUnit={activeVarConfig?.qty_unit}
          activeVariantIdx={activeVariantIdx}
          onVariantChange={changeVariant}
          selected={selected}
          onSelect={setSelected}
          cartLine={cartLine}
          giftChoiceSlot={selectedOpt.giftChoice || unitChoice ? (
            <>
              {unitChoice && (
                <UnitChoicePicker
                  choice={unitChoice}
                  qty={selected}
                  picks={unitPicks}
                  onPick={(unit, i) => setUnitPicks((prev) => {
                    const next = [...prev]
                    for (let k = 0; k < unit; k++) if (!Number.isInteger(next[k])) next[k] = k % unitChoice.items.length
                    next[unit] = i
                    return next
                  })}
                />
              )}
              {selectedOpt.giftChoice && (
                <GiftChoicePicker
                  choice={selectedOpt.giftChoice}
                  picked={giftPick[selectedOpt.qty] ?? 0}
                  onPick={(i) => setGiftPick((prev) => ({ ...prev, [selectedOpt.qty]: i }))}
                />
              )}
            </>
          ) : null}
          onClose={() => setPopupOpen(false)}
        />
      )}
      {/* InitiateCheckout 1 lần/trang khi mở popup lần đầu (trang /checkout có tracker riêng) */}
      {popupEverOpened && (
        <CheckoutTracker
          contentIds={[variant?.id ?? ""]}
          value={selectedOpt.price}
          currency={(region.currency_code ?? "vnd").toUpperCase()}
          numItems={selected}
          productPixelId={productMeta.fb_pixel_id}
          productCapiToken={productMeta.fb_capi_token}
          tiktokPixelId={productMeta.tiktok_pixel_id}
          skipProductPixelInit
        />
      )}
      {!isDigital && (<>
      <div className="bg-gray-100 py-2 text-center text-xs font-semibold text-gray-500 tracking-widest uppercase">
        — Đổi trả 7 ngày — Hài lòng hoặc hoàn tiền —
      </div>

      <div className="bg-blue-600 text-white py-3 px-4 text-center" style={{ minHeight: "48px" }}>
        <p className="font-black text-base" style={{ lineHeight: "1.5", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
          🔥 NHANH! Ưu đãi kết thúc sau <Countdown minutes={17} /> ⏰
        </p>
      </div>
      </>)}

      {versionCards && (
        <div className="p-3 space-y-2.5 bg-white">
          <p className="text-xs font-bold text-gray-500 uppercase tracking-wide">Chọn phiên bản:</p>
          {variantConfigs2.map((vc, vi) => {
            const opt = vc.options?.[0]
            const isSel = activeVariantIdx === vi
            const hasTiers = (vc.options?.length ?? 0) > 1
            const shownPrice = isSel && hasTiers ? selectedOpt.price : opt?.price ?? 0
            const v = product.variants?.find((x) => x.id === vc.variantId)
            const ships = (v?.metadata as any)?.requires_shipping === true || (v?.metadata as any)?.requires_shipping === "true"
            return (
              <div
                key={vc.variantId}
                onClick={() => changeVariant(vi)}
                className={`rounded-xl border-2 cursor-pointer transition-all p-3 ${isSel ? "border-blue-600 shadow-md bg-blue-50/40" : "border-gray-200 hover:border-blue-300"}`}
              >
                {/* Header row: radio · title · price — always one line-ish on phones */}
                <div className="flex items-center gap-2.5">
                  <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center flex-shrink-0 ${isSel ? "border-blue-600" : "border-gray-300"}`}>
                    {isSel && <div className="w-2.5 h-2.5 rounded-full bg-blue-600" />}
                  </div>
                  <p className="flex-1 min-w-0 font-black text-gray-900 text-[15px] leading-tight">{vc.label}</p>
                  <p className="font-black text-orange-500 text-lg flex-shrink-0">{formatVND(shownPrice)}</p>
                </div>
                {/* Body: image (visible here because the gallery is off-screen on phones) + what's included */}
                <div className="flex gap-2.5 mt-2 items-start">
                  {(vc.thumb || vc.image) && (
                    <img src={vc.thumb || vc.image} alt="" className={`${isSel ? "w-[38%]" : "w-16"} flex-shrink-0 rounded-lg border border-gray-200 transition-all`} />
                  )}
                  {Array.isArray(vc.desc) && vc.desc.length ? (
                    <ul className="flex-1 min-w-0 space-y-1">
                      {(isSel ? vc.desc : vc.desc.slice(0, 1)).map((line, li) => (
                        <li key={li} className="text-[12.5px] text-gray-700 leading-snug">{line}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-[12px] text-gray-600 leading-snug">
                      {ships ? "📦 Lịch giao tận nhà, nhận hàng mới trả tiền · 📧 PDF + 27 video gửi email khi nhận lịch" : "📧 PDF 28 trang + 27 video gửi qua email ngay"}
                    </p>
                  )}
                </div>
                <VersionGifts gifts={validGifts(vc.gifts)} compact={!isSel} codAllowed={ships} />
                {isSel && hasTiers && (
                  <QtyTiers options={vc.options} selected={selected} onSelect={setSelected} note={vc.qty_note} unit={vc.qty_unit} />
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Variant selector — chỉ hiện khi có multi-variant config */}
      {isMultiVariant && !versionCards && (
        <div className="px-3 pt-3 pb-2 bg-white border-b border-gray-100">
          <p className="text-xs font-bold text-gray-500 mb-2 uppercase tracking-wide">Chọn loại:</p>
          <div className="flex gap-2 flex-wrap">
            {variantConfigs2.map((vc, vi) => (
              <button
                key={vc.variantId}
                onClick={() => changeVariant(vi)}
                className={`px-4 py-2 rounded-full text-sm font-bold border-2 transition-all ${
                  activeVariantIdx === vi
                    ? "border-blue-600 bg-blue-600 text-white"
                    : "border-gray-300 bg-white text-gray-600 hover:border-blue-400"
                }`}
              >
                {vc.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {!versionCards && <div className="p-3 space-y-2.5 bg-white">
        {options.map((opt) => {
          const isSelected = selected === opt.qty

          return (
            <div
              key={opt.qty}
              onClick={() => setSelected(opt.qty)}
              className={`rounded-xl border-2 cursor-pointer transition-all overflow-hidden ${
                isSelected
                  ? "border-blue-600 shadow-md"
                  : "border-gray-200 hover:border-blue-300"
              }`}
            >
              {opt.badge && (
                <div
                  className={`${opt.badgeColor} text-white text-[10px] font-black px-3 py-1 text-center tracking-wide`}
                >
                  {opt.badge}
                </div>
              )}

              <div className="p-3 sm:p-3.5 flex items-center gap-2 sm:gap-3">
                <div
                  className={`w-5 h-5 rounded-full border-2 flex items-center justify-center flex-shrink-0 ${
                    isSelected ? "border-blue-600" : "border-gray-300"
                  }`}
                >
                  {isSelected && (
                    <div className="w-2.5 h-2.5 rounded-full bg-blue-600" />
                  )}
                </div>

                {(opt.image || product.thumbnail) && (
                  <img
                    src={opt.image || product.thumbnail!}
                    alt={opt.label}
                    className="w-14 h-14 object-cover rounded-lg flex-shrink-0"
                  />
                )}

                <div className="flex-1 min-w-0">
                  <p className="font-black text-gray-900 text-sm">{opt.label}</p>
                  {opt.perks ? (
                    <p className={`text-[11.5px] font-bold leading-snug mt-0.5 ${opt.gifts?.length || opt.shippingFee === 0 ? "text-green-700" : "text-gray-600"}`}>
                      {opt.perks}
                    </p>
                  ) : opt.gifts && opt.gifts.length > 0 && (
                    <p className="text-xs text-blue-600 font-semibold">
                      +{opt.gifts.length} QUÀ TẶNG MIỄN PHÍ
                    </p>
                  )}
                </div>

                <div className="text-right flex-shrink-0">
                  <p className="font-black text-gray-900">{formatVND(opt.price)}</p>
                  {opt.shippingFee != null && !(opt.perks && opt.shippingFee === 0) && (
                    <p className="text-[11px] font-semibold text-gray-600">
                      {opt.shippingFee > 0 ? `+ ${formatVND(opt.shippingFee)} ship` : "Miễn phí giao hàng"}
                    </p>
                  )}
                  {opt.originalPrice > opt.price && (
                    <p className="text-xs text-gray-400 line-through">
                      {formatVND(opt.originalPrice)}
                    </p>
                  )}
                </div>
              </div>

              {isSelected && opt.gifts && opt.gifts.length > 0 && (
                <div className="border-t border-dashed border-blue-200 bg-blue-50 px-3.5 py-2.5 space-y-2">
                  {opt.gifts.map((gift, i) => (
                    <div key={i} className="flex items-center gap-2.5">
                      {gift.image ? (
                        <img
                          src={gift.image}
                          alt={gift.name}
                          className="w-10 h-10 object-cover rounded-lg border border-blue-200"
                        />
                      ) : (
                        <div className="w-10 h-10 bg-blue-100 rounded-lg flex items-center justify-center text-lg flex-shrink-0">
                          🎁
                        </div>
                      )}
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-semibold text-gray-700 line-clamp-1">
                          <span className="text-blue-600 font-black">TẶNG! </span>
                          {gift.name}
                        </p>
                      </div>
                      {gift.value > 0 && (
                        <p className="text-xs text-gray-400 line-through flex-shrink-0">
                          {formatVND(gift.value)}
                        </p>
                      )}
                    </div>
                  ))}
                  {opt.giftChoice && (
                    <GiftChoicePicker
                      choice={opt.giftChoice}
                      picked={giftPick[opt.qty] ?? 0}
                      onPick={(i) => setGiftPick((prev) => ({ ...prev, [opt.qty]: i }))}
                    />
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>}

      <div className="px-3 pb-4 pt-1 bg-white space-y-3">
        <button
          onClick={handleAdd}
          disabled={adding}
          className="w-full py-3 sm:py-4 rounded-xl font-black text-base sm:text-lg tracking-wide transition-all bg-blue-600 hover:bg-blue-700 text-white active:scale-[0.98] disabled:opacity-70 shadow-lg"
        >
          {adding ? "⏳ Đang thêm vào giỏ..." : isDigital ? `🛒 MUA NGAY — ${formatVND(selectedOpt.price)}` : "🛒 ĐẶT HÀNG NGAY"}
        </button>

        <div className="grid grid-cols-4 gap-1 pt-1">
          {(isDigital ? [
            activeShips ? { icon: "🚚", line1: "Miễn phí", line2: "giao hàng" } : { icon: "📧", line1: "Nhận file", line2: "ngay" },
            { icon: "🎬", line1: "27 video", line2: "bài giảng" },
            { icon: "🔤", line1: "Song ngữ", line2: "Việt – Anh" },
            activeShips ? { icon: "💵", line1: "Nhận hàng", line2: "mới trả tiền" } : { icon: "🔒", line1: "Chuyển khoản", line2: "QR" },
          ] : (product.metadata?.preorder === true || product.metadata?.preorder === "true") ? [
            { icon: "⏳", line1: "Đặt trước", line2: "giao sau" },
            { icon: "🚚", line1: "Miễn phí", line2: "giao hàng" },
            { icon: "💵", line1: "Nhận hàng", line2: "mới trả tiền" },
            { icon: "🔄", line1: "Đổi trả", line2: "7 ngày" },
          ] : [
            { icon: "⭐", line1: "4.8/5", line2: "Đánh giá" },
            { icon: "🔄", line1: "Đổi trả", line2: "7 ngày" },
            { icon: "🇻🇳", line1: "Hàng", line2: "Chính hãng" },
            { icon: "🔒", line1: "Thanh toán", line2: "An toàn" },
          ]).map((b) => (
            <div key={b.line1} className="flex flex-col items-center gap-0.5">
              <span className="text-xl sm:text-2xl">{b.icon}</span>
              <span className="text-[10px] text-gray-500 font-semibold text-center leading-tight">
                {b.line1}<br />{b.line2}
              </span>
            </div>
          ))}
        </div>

      </div>
    </div>
  )
}
