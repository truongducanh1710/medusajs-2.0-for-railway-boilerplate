"use client"

import { useState, useEffect, useRef, type FocusEvent, type ReactNode } from "react"
import { trackFunnel } from "@lib/funnel"
import { HttpTypes } from "@medusajs/types"
import {
  updateCart,
  placeOrder,
  setShippingMethod,
  ensurePaymentSession,
  clearCompletedCart,
  retrieveCart,
  prepareQuickCheckout,
} from "@lib/data/cart"
import { convertToLocale } from "@lib/util/money"
import { useRouter } from "next/navigation"
import { useParams } from "next/navigation"
import Thumbnail from "@modules/products/components/thumbnail"
import { getUtmFromCookie, hasUtm, pickUtm, type UtmData } from "@lib/utm"

const BACKEND = process.env.NEXT_PUBLIC_MEDUSA_BACKEND_URL
const PUB_KEY = process.env.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY || ""
const DEFAULT_SEPAY_DISCOUNT = 20000
const ORDER_ERROR_MESSAGE =
  "Đặt hàng chưa thành công, vui lòng thử lại hoặc gọi 0967 993 609 để được hỗ trợ."

function isRedirectError(err: unknown) {
  const digest = (err as any)?.digest
  return typeof digest === "string" && digest.startsWith("NEXT_REDIRECT")
}

const sepayHeaders = {
  "Content-Type": "application/json",
  "x-publishable-api-key": PUB_KEY,
}

async function readResponseBody(response: Response) {
  const raw = await response.text()

  if (!raw) {
    return null
  }

  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}

function logCheckoutError(
  stage: string,
  error: unknown,
  extra?: Record<string, unknown>
) {
  const payload =
    error instanceof Error
      ? {
          message: error.message,
          stack: error.stack,
          name: error.name,
        }
      : { error }

  console.error(`[SimpleCheckout] ${stage}`, {
    ...payload,
    ...extra,
  })
}

function formatVND(n: number) {
  return new Intl.NumberFormat("vi-VN").format(Math.round(n)) + "đ"
}

function roundDiscountUp(amount: number, step = 1000) {
  if (amount <= 0) {
    return 0
  }

  return Math.ceil(amount / step) * step
}

function SepayModal({ orderCode, amount, onClose, onSuccess, closeLabel = "Quay lại chọn COD" }: {
  orderCode: string
  amount: number
  onClose: () => void
  onSuccess: (orderId: string) => void
  closeLabel?: string
}) {
  const [qrUrl, setQrUrl] = useState("")
  const [info, setInfo] = useState<any>(null)
  const [paid, setPaid] = useState(false)
  const [shortfall, setShortfall] = useState<number | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const [showBankPicker, setShowBankPicker] = useState(false)

  const serverAmount = Number(info?.amount)
  const effectiveAmount = Number.isFinite(serverAmount) && serverAmount > 0 ? serverAmount : amount

  const STORE_URL = typeof window !== "undefined" ? window.location.origin : ""

  const BANKS = [
    { app: "bidv",        name: "BIDV",         autofill: true  },
    { app: "icb",         name: "VietinBank",   autofill: true  },
    { app: "vcb",         name: "Vietcombank",  autofill: false },
    { app: "mb",          name: "MB Bank",      autofill: false },
    { app: "vpbank",      name: "VPBank NEO",   autofill: false },
    { app: "tpbank",      name: "TPBank",       autofill: false },
    { app: "acb",         name: "ACB",          autofill: false },
    { app: "sacombank",   name: "Sacombank",    autofill: false },
    { app: "techcombank", name: "Techcombank",  autofill: false },
    { app: "agribank",    name: "Agribank",     autofill: false },
    { app: "shb",         name: "SHB",          autofill: false },
    { app: "hdbank",      name: "HDBank",       autofill: false },
    { app: "msb",         name: "MSB",          autofill: false },
    { app: "vib",         name: "VIB",          autofill: false },
    { app: "ocb",         name: "OCB",          autofill: false },
  ]

  const openBankApp = (appCode: string) => {
    if (!info?.accountNumber) return
    const ba = info.bankBin
      ? `${info.accountNumber}@${info.bankBin}`
      : info.accountNumber
    const params = new URLSearchParams({
      app: appCode,
      ba,
      am: String(Math.round(effectiveAmount)),
      tn: `PV${orderCode}`,
      bn: "PHAN VIET",
      url: `${STORE_URL}/vn/checkout`,
    })
    window.open(`https://dl.vietqr.io/pay?${params.toString()}`, "_blank")
    setShowBankPicker(false)
  }

  const copyToClipboard = (text: string, field: string) => {
    navigator.clipboard?.writeText(text).then(() => {
      setCopied(field)
      setTimeout(() => setCopied(null), 2000)
    })
  }

  useEffect(() => {
    console.info("[SimpleCheckout][SePay] open modal", { orderCode, amount })

    const loadQr = async () => {
      try {
        const response = await fetch(`${BACKEND}/store/sepay/qr`, {
          method: "POST",
          headers: sepayHeaders,
          body: JSON.stringify({ orderCode, amount }),
        })
        const body = await readResponseBody(response)

        if (!response.ok) {
          console.error("[SimpleCheckout][SePay] QR request failed", {
            orderCode,
            amount,
            status: response.status,
            statusText: response.statusText,
            body,
          })
          return
        }

        console.info("[SimpleCheckout][SePay] QR response received", {
          orderCode,
          amount,
          hasQrUrl: Boolean(body?.qrUrl),
        })
        setQrUrl(body?.qrUrl || "")
        if (body?.qrUrl) trackFunnel("qr_shown")
        setInfo(body)
      } catch (error) {
        logCheckoutError("SePay QR request threw", error, { orderCode, amount })
      }
    }

    void loadQr()

    const iv = setInterval(async () => {
      try {
        const response = await fetch(`${BACKEND}/store/sepay/qr?orderCode=${orderCode}`, {
          headers: sepayHeaders,
        })
        const body = await readResponseBody(response)

        if (!response.ok) {
          console.error("[SimpleCheckout][SePay] status poll failed", {
            orderCode,
            status: response.status,
            statusText: response.statusText,
            body,
          })
          return
        }

        // Backend đã kiểm tra số tiền + tạo đơn (orderId) — client chỉ chuyển trang
        if (body?.paid && body?.orderId) {
          console.info("[SimpleCheckout][SePay] payment confirmed", {
            orderCode,
            body,
          })
          setPaid(true)
          trackFunnel("paid")
          clearInterval(iv)
          setTimeout(() => onSuccess(body.orderId), 1500)
        } else {
          if (body?.reason === "amount_mismatch" && body.expected != null) {
            setShortfall(Math.max(0, Number(body.expected) - Number(body.received ?? 0)))
          }
          console.info("[SimpleCheckout][SePay] payment not found yet", {
            orderCode,
            body,
          })
        }
      } catch (error) {
        logCheckoutError("SePay status poll threw", error, { orderCode })
      }
    }, 5000)
    return () => clearInterval(iv)
  }, [])

  return (
    <div className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl max-w-sm w-full overflow-hidden shadow-2xl">
        <div className="bg-blue-600 px-5 py-4 text-white text-center">
          <p className="font-black text-lg">Quét mã QR để thanh toán</p>
          <p className="text-blue-200 text-sm mt-1">Mã: <strong className="text-white">PV{orderCode}</strong></p>
        </div>
        <div className="p-5">
          {paid ? (
            <div className="text-center py-8">
              <div className="text-6xl mb-4">✅</div>
              <p className="font-black text-xl text-green-600">Thanh toán thành công!</p>
            </div>
          ) : (
            <>
              <div className="flex justify-center mb-4">
                {qrUrl
                  ? <img src={qrUrl} alt="QR" className="w-56 h-56 rounded-xl border border-gray-200" />
                  : <div className="w-56 h-56 bg-gray-100 rounded-xl flex items-center justify-center"><div className="animate-spin w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full" /></div>
                }
              </div>
              {info && (
                <div className="bg-gray-50 rounded-xl p-3 text-sm space-y-2 mb-4">
                  <div className="flex justify-between items-center">
                    <span className="text-gray-500">Ngân hàng</span>
                    <span className="font-bold">{info.bank}</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-gray-500">Số tài khoản</span>
                    <button
                      onClick={() => copyToClipboard(info.accountNumber, "stk")}
                      className="font-mono font-bold text-blue-600 flex items-center gap-1"
                    >
                      {info.accountNumber}
                      <span className="text-xs">{copied === "stk" ? "✅" : "📋"}</span>
                    </button>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-gray-500">Số tiền</span>
                    <button
                      onClick={() => copyToClipboard(String(Math.round(effectiveAmount)), "amount")}
                      className="font-black text-orange-500 flex items-center gap-1"
                    >
                      {formatVND(effectiveAmount)}
                      <span className="text-xs">{copied === "amount" ? "✅" : "📋"}</span>
                    </button>
                  </div>
                  <div className="flex justify-between items-center border-t pt-2">
                    <span className="text-gray-500">Nội dung CK</span>
                    <button
                      onClick={() => copyToClipboard(`PV${orderCode}`, "content")}
                      className="font-black text-blue-600 flex items-center gap-1"
                    >
                      PV{orderCode}
                      <span className="text-xs">{copied === "content" ? "✅" : "📋"}</span>
                    </button>
                  </div>
                </div>
              )}
              {info?.accountNumber && (
                <button
                  onClick={() => setShowBankPicker(true)}
                  className="w-full py-3 rounded-xl text-white font-black text-sm flex items-center justify-center gap-2 mb-3"
                  style={{ background: "#E8420A" }}
                >
                  🏦 Mở app ngân hàng
                </button>
              )}
              {shortfall != null && shortfall > 0 && (
                <p className="text-center text-xs font-semibold text-red-600 bg-red-50 rounded-lg px-3 py-2 mb-3">
                  Đã nhận tiền nhưng còn thiếu {formatVND(shortfall)} — vui lòng chuyển thêm với cùng nội dung PV{orderCode}
                </p>
              )}
              <p className="text-center text-xs text-gray-400 mb-3">🔄 Tự động xác nhận khi nhận được tiền</p>
              <button onClick={onClose} className="w-full py-2.5 rounded-xl border border-gray-300 text-gray-600 text-sm hover:bg-gray-50">{closeLabel}</button>

              {showBankPicker && (
                <div className="fixed inset-0 bg-black/60 z-50 flex items-end justify-center" onClick={() => setShowBankPicker(false)}>
                  <div className="bg-white w-full max-w-sm rounded-t-2xl p-4 pb-8" onClick={e => e.stopPropagation()}>
                    <div className="flex justify-between items-center mb-1">
                      <p className="font-black text-base">Chọn app ngân hàng</p>
                      <button onClick={() => setShowBankPicker(false)} className="text-gray-400 text-xl leading-none">✕</button>
                    </div>
                    <p className="text-xs text-gray-400 mb-3">
                      <span className="text-green-600 font-bold">✓ Tự điền</span> = điền sẵn thông tin · còn lại mở app rồi nhập tay
                    </p>
                    <div className="grid grid-cols-3 gap-2 max-h-72 overflow-y-auto">
                      {BANKS.map(bank => (
                        <button
                          key={bank.app}
                          onClick={() => openBankApp(bank.app)}
                          className="flex flex-col items-center gap-1 px-2 py-3 rounded-xl border border-gray-100 hover:border-orange-300 hover:bg-orange-50 active:bg-orange-100 transition-colors relative"
                        >
                          {bank.autofill && (
                            <span className="absolute top-1 right-1 text-[8px] font-black text-green-600 bg-green-50 px-1 rounded">✓</span>
                          )}
                          <span className="text-sm font-bold text-gray-700">{bank.name}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}

function useCountdown(minutes: number) {
  const [secs, setSecs] = useState(minutes * 60)
  useEffect(() => {
    const t = setInterval(() => setSecs(s => (s > 0 ? s - 1 : 0)), 1000)
    return () => clearInterval(t)
  }, [])
  const m = String(Math.floor(secs / 60)).padStart(2, "0")
  const s = String(secs % 60).padStart(2, "0")
  return { m, s, expired: secs === 0 }
}

type SimpleCheckoutProps = {
  // null while the checkout popup is still creating the cart in the background
  cart: HttpTypes.StoreCart | null
  shippingOptions: any[] | null
  // Popup mode (product page): no page header, single column, bundle picker instead of bundle line
  embedded?: boolean
  onClose?: () => void
  bundlePicker?: ReactNode
  // Variants rendered by bundlePicker — their cart lines are hidden from the item list
  bundleVariantIds?: string[]
  // Price of the picked bundle, used for totals until the cart catches up
  pendingBundlePrice?: number
  // Separate fee for the picked offer while popup cart synchronization is pending.
  pendingShippingFee?: number
  // payment_discount_amount of the picked bundle's cart line (variant metadata, else product)
  pendingPaymentDiscount?: unknown
  // Original (strike-through) price of the picked bundle — popup footer shows the saving
  compareAtBundlePrice?: number
  syncing?: boolean
  // Resolves (with the cart's shipping options) once the cart reflects the picked bundle;
  // awaited before submitting
  ensureReady?: () => Promise<any[] | null>
  // Digital product (PDF + video by email): SePay only, email required,
  // shipping address only when the picked variant also ships a physical item
  digitalDelivery?: { requiresShipping: boolean; gifts?: { name: string; when?: "any" | "transfer" }[] }
  // Address-based shipping (ICEgel): the fee is unknown until the customer picks a province, so the
  // parent quotes it from the typed phone/province. awaitingAddress hides the fee from the total.
  shippingQuote?: { awaitingAddress: boolean; fee: number; label?: string } | null
  onShipInput?: (input: { phone: string; province: string }) => void
  // Pre-order product: hide the QR / bank-transfer option, COD only
  codOnly?: boolean
}

const EMPTY_CART = { id: "", items: [] } as unknown as HttpTypes.StoreCart

const PHONE_RE = /^(0|\+84)[0-9]{8,9}$/

/** Accept what customers really type: "0912.345.678", "84 912 345 678", "912345678" → 0912345678 */
function normalizePhone(raw: string): string {
  let p = raw.replace(/[^\d+]/g, "").replace(/(?!^)\+/g, "")
  p = p.replace(/^(?:\+|00)?84(?=0?[2-9]\d{8}$)0?/, "0")
  if (/^[35789]\d{8}$/.test(p)) p = "0" + p
  return p
}

export default function SimpleCheckout({
  cart: cartProp,
  shippingOptions,
  embedded = false,
  onClose,
  bundlePicker,
  bundleVariantIds,
  pendingBundlePrice,
  pendingShippingFee,
  pendingPaymentDiscount,
  compareAtBundlePrice,
  syncing = false,
  ensureReady,
  digitalDelivery,
  shippingQuote,
  onShipInput,
  codOnly = false,
}: SimpleCheckoutProps) {
  const router = useRouter()
  const params = useParams()
  const countryCode = params.countryCode as string
  const countdown = useCountdown(12)
  const cart = cartProp ?? EMPTY_CART

  const [form, setForm] = useState({ name: "", phone: "", email: "", street: "", note: "", province: "", ward: "" })
  const [provinces, setProvinces] = useState<{ code: number; name: string }[]>([])
  const [wards, setWards] = useState<{ code: number; name: string }[]>([])
  const [wardSearch, setWardSearch] = useState("")
  const [wardOpen, setWardOpen] = useState(false)
  const [loadingWards, setLoadingWards] = useState(false)
  const [provinceSearch, setProvinceSearch] = useState("")
  const [provinceOpen, setProvinceOpen] = useState(false)
  const [payment, setPayment] = useState<"cod" | "sepay">(digitalDelivery && !digitalDelivery.requiresShipping ? "sepay" : "cod")
  const isDigital = !!digitalDelivery
  useEffect(() => { trackFunnel("checkout_open") }, [])
  const onShipInputRef = useRef(onShipInput)
  onShipInputRef.current = onShipInput
  // "province" carries the whole typed address: the popup has one free-text address field
  useEffect(() => { onShipInputRef.current?.({ phone: normalizePhone(form.phone), province: [form.street, form.ward, form.province].filter(Boolean).join(", ") }) }, [form.phone, form.street, form.ward, form.province])
  const needsAddress = !digitalDelivery || digitalDelivery.requiresShipping
  // Pre-order products (product.metadata.cod_only, 1688 test items not in stock yet) take COD
  // only: no prepayment to refund if the item is never imported
  const preorderCodOnly =
    codOnly ||
    (cart.items ?? []).some((it: any) => {
      const v = it?.variant?.product?.metadata?.cod_only
      return v === true || v === "true"
    })
  // Digital variants that ship a physical item (printed calendar) are COD only (user 28/11),
  // so COD earns every gift; download-only variants stay bank-transfer only
  const sepayAllowed = !(isDigital && needsAddress) && !preorderCodOnly
  const allGifts = digitalDelivery?.gifts ?? []
  const codGifts = sepayAllowed ? allGifts.filter((g) => g.when !== "transfer") : allGifts
  const [digitalDone, setDigitalDone] = useState<{ email: string } | null>(null)
  // Download-only digital variants are bank-transfer only; ones that ship a physical
  // item (printed calendar) may be COD — files are emailed once Pancake marks it delivered
  const codAllowed = !isDigital || needsAddress
  useEffect(() => {
    if (!codAllowed && payment !== "sepay") setPayment("sepay")
    if (!sepayAllowed && payment !== "cod") setPayment("cod")
  }, [codAllowed, sepayAllowed, payment])
  const [submitting, setSubmitting] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [submitError, setSubmitError] = useState("")
  const [showNote, setShowNote] = useState(false)
  const [showQR, setShowQR] = useState(false)
  const [orderId, setOrderId] = useState("")
  const [qtyLoading, setQtyLoading] = useState<Record<string, boolean>>({})
  const [localItems, setLocalItems] = useState<any[] | null>(null)
  const [liveDiscount, setLiveDiscount] = useState<number | null>(null)
  const configuredQtyBusy = useRef(false)
  const configuredQtyError = useRef(false)

  // Popup swaps in a fresh cart after each bundle switch — drop local overrides of the old one
  // (Medusa re-applies promo codes itself, new discount_total comes with the cart)
  useEffect(() => {
    setLocalItems(null)
    setLiveDiscount(null)
  }, [cartProp])

  const roundThousand = (n: number) => Math.round(n / 1000) * 1000

  const backendUrl = process.env.NEXT_PUBLIC_MEDUSA_BACKEND_URL || "http://localhost:9000"
  const pubKey = process.env.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY || ""

  const waitForBundlePrices = async (cartId: string, expectedItems: any[]) => {
    for (let attempt = 0; attempt < 20; attempt++) {
      const response = await fetch(backendUrl + "/store/carts/" + cartId + "?fields=" + encodeURIComponent("+items,+items.metadata,+items.variant,+items.variant.product,+discount_total"), {
        headers: { "x-publishable-api-key": pubKey }, cache: "no-store",
      })
      const result = await readResponseBody(response)
      if (!response.ok || result?.cart?.id !== cartId) throw new Error("Không tải được giỏ hàng. Vui lòng thử lại.")
      const fresh = result.cart as HttpTypes.StoreCart
      const expected = expectedItems.length ? expectedItems : (fresh.items ?? []).filter((line) => line.metadata?.bundle_shipping_fee != null)
      const settled = expected.length > 0 && expected.every((expected) => {
        const current = fresh.items?.find((line) => line.variant_id === expected.variant_id)
        const metadata = expected.metadata as any
        return current && current.quantity === Number(metadata.bundle_qty) &&
          Number((current.metadata as any)?.bundle_qty) === Number(metadata.bundle_qty) &&
          Math.abs(Number(current.unit_price) * current.quantity - Number(metadata.bundle_price)) < 1 &&
          Number((current.metadata as any)?.bundle_shipping_fee) === Number(metadata.bundle_shipping_fee) &&
          String((current.metadata as any)?.gifts ?? "[]") === String(metadata.gifts ?? "[]")
      })
      if (settled) return fresh
      if (attempt < 19) await new Promise((resolve) => setTimeout(resolve, 250))
    }
    throw new Error("Giá combo đang cập nhật. Vui lòng thử lại sau ít giây.")
  }

  const handleQtyChange = async (lineId: string, newQty: number) => {
    if (configuredQtyBusy.current || submitting) return
    if (newQty < 1) {
      // Optimistic remove
      setLocalItems(prev => (prev ?? cart.items ?? []).filter((i: any) => i.id !== lineId))
      try {
        await fetch(`${backendUrl}/store/carts/${cart.id}/line-items/${lineId}`, {
          method: "DELETE",
          headers: { "x-publishable-api-key": pubKey },
        })
      } catch (e) {
        console.error("[SimpleCheckout] delete failed", e)
        // revert
        setLocalItems(null)
      }
      return
    }
    const items = localItems ?? cart.items ?? []
    const item = items.find((i: any) => i.id === lineId)
    if (!item) return
    const meta = item.metadata as any
    const opts: Array<{ qty: number; price: number; label?: string; shippingFee?: number; gifts?: unknown[] }> = (() => {
      try { return meta?.bundle_options ? JSON.parse(meta.bundle_options) : [] } catch { return [] }
    })()
    const hasConfiguredShipping = meta?.bundle_shipping_fee != null
    const exactOption = opts.find((option) => option.qty === newQty)
    // Shipping-configured offers must stay on an actual configured bundle.
    if (hasConfiguredShipping && !exactOption) return
    const nextMetadata = hasConfiguredShipping && exactOption
      ? {
          ...meta,
          bundle_label: exactOption.label ?? meta.bundle_label,
          bundle_shipping_fee: typeof exactOption.shippingFee === "number" && Number.isFinite(exactOption.shippingFee) && exactOption.shippingFee >= 0
            ? Math.floor(exactOption.shippingFee) : 0,
          gifts: JSON.stringify(exactOption.gifts ?? []),
        }
      : meta
    let newPrice: number
    if (opts.length === 0) {
      newPrice = item.unit_price * newQty
    } else {
      const sorted = [...opts].sort((a, b) => a.qty - b.qty)
      const exact = sorted.find(o => o.qty === newQty)
      if (exact) {
        newPrice = exact.price
      } else {
        const maxOpt = sorted[sorted.length - 1]
        if (newQty > maxOpt.qty) {
          const unitPerItem = maxOpt.price / maxOpt.qty
          const discount = 1 - unitPerItem / (item.unit_price || unitPerItem)
          const extraDiscount = discount * 0.5
          const unitExtra = item.unit_price * (1 - discount - extraDiscount)
          newPrice = roundThousand(maxOpt.price + unitExtra * (newQty - maxOpt.qty))
        } else {
          const lo = [...sorted].reverse().find(o => o.qty < newQty) ?? sorted[0]
          const hi = sorted.find(o => o.qty > newQty) ?? maxOpt
          if (lo.qty === hi.qty) {
            newPrice = lo.price
          } else {
            newPrice = roundThousand(lo.price + (hi.price - lo.price) * (newQty - lo.qty) / (hi.qty - lo.qty))
          }
        }
      }
    }
    newPrice = roundThousand(newPrice)
    const metadata = { ...nextMetadata, bundle_qty: newQty, bundle_price: newPrice }
    if (hasConfiguredShipping && !item.variant_id) return
    if (hasConfiguredShipping) {
      configuredQtyBusy.current = true
      configuredQtyError.current = false
      setSubmitError("")
    }
    setLocalItems(prev => (prev ?? cart.items ?? []).map((line: any) => line.id === lineId
      ? { ...line, metadata } : line))
    setQtyLoading(state => ({ ...state, [lineId]: true }))
    try {
      if (hasConfiguredShipping) {
        // Recreate the line so cart.line_item.created applies the new bundle unit price.
        const result = await prepareQuickCheckout({
          variantId: item.variant_id,
          quantity: newQty,
          countryCode: countryCode || "vn",
          metadata,
          replaceVariantIds: [item.variant_id],
        })
        const fresh = await waitForBundlePrices(result.cart.id, [{ ...item, metadata }])
        setLocalItems(fresh.items ?? [])
        setLiveDiscount(Number(fresh.discount_total ?? 0))
      } else {
        await fetch(backendUrl + "/store/carts/" + cart.id + "/line-items/" + lineId, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-publishable-api-key": pubKey },
          body: JSON.stringify({ quantity: newQty, metadata }),
        })
      }
    } catch (error) {
      console.error("[SimpleCheckout] qty change failed", error)
      if (hasConfiguredShipping) {
        configuredQtyError.current = true
        setSubmitError(error instanceof Error ? error.message : "Không đổi được combo. Vui lòng thử lại.")
        // A deleted previous line must not be displayed as a successful rollback.
        const fresh = await retrieveCart().catch(() => null)
        if (fresh) setLocalItems(fresh.items ?? [])
      }
    } finally {
      if (hasConfiguredShipping) configuredQtyBusy.current = false
      setQtyLoading(state => ({ ...state, [lineId]: false }))
    }
  }

  // Load provinces on mount
  useEffect(() => {
    fetch("https://provinces.open-api.vn/api/?depth=1")
      .then(r => r.json())
      .then((data: any[]) => setProvinces(data.map((p: any) => ({ code: p.code, name: p.name }))))
      .catch(() => {})
  }, [])

  // Load wards when province changes
  useEffect(() => {
    if (!form.province) { setWards([]); return }
    const prov = provinces.find(p => p.name === form.province)
    if (!prov) return
    setLoadingWards(true)
    setWards([])
    setForm((f: typeof form) => ({ ...f, ward: "" }))
    setWardSearch("")
    fetch(`https://provinces.open-api.vn/api/p/${prov.code}?depth=3`)
      .then(r => r.json())
      .then((data: any) => {
        const allWards = (data.districts || []).flatMap((d: any) => d.wards || [])
        setWards(allWards.map((w: any) => ({ code: w.code, name: w.name })))
      })
      .catch(() => {})
      .finally(() => setLoadingWards(false))
  }, [form.province, provinces])

  // Load saved form data
  useEffect(() => {
    const saved = localStorage.getItem('phanviet_checkout_form')
    if (saved) {
      try {
        const parsed = JSON.parse(saved)
        // Chỉ khôi phục thông tin giao hàng — phương thức thanh toán luôn mặc định COD
        setForm({ name: "", phone: "", email: "", street: "", note: "", province: "", ward: "", ...(parsed.form || {}) })
      } catch (e) {
        // ignore
      }
    }
  }, [])

  // Save form data on change
  useEffect(() => {
    localStorage.setItem('phanviet_checkout_form', JSON.stringify({ form, payment }))
  }, [form, payment])

  useEffect(() => {
    console.info("[SimpleCheckout] checkout screen ready", {
      cartId: cart.id,
      countryCode,
      payment,
      itemCount: cart.items?.length ?? 0,
      shippingOptions: shippingOptions?.length ?? 0,
    })
  }, [cart.id, countryCode, payment, shippingOptions?.length])

  // Đơn nháp: khi khách có SĐT hợp lệ nhưng thoát trang mà chưa đặt hàng.
  // Dùng ref để giữ snapshot mới nhất mà không phải đăng ký lại listener mỗi lần gõ.
  const abandonStateRef = useRef({
    form,
    items: localItems ?? cart.items ?? [],
    cartId: cart.id,
    // Chặn bắn nháp khi: đã submit đặt hàng, đang xem QR SePay, hoặc đã bắn rồi
    placed: false,
    showingQR: false,
    fired: false,
  })
  abandonStateRef.current.form = form
  abandonStateRef.current.items = localItems ?? cart.items ?? []
  abandonStateRef.current.cartId = cart.id
  abandonStateRef.current.showingQR = showQR
  // placed chỉ chuyển true một chiều (khi đặt hàng thành công) — không reset theo submitting

  useEffect(() => {
    const sendAbandon = () => {
      const st = abandonStateRef.current
      // Không bắn nếu đang đặt hàng / xem QR / đã bắn 1 lần cho phiên này
      if (st.fired || st.placed || st.showingQR) return
      const phone = normalizePhone(st.form.phone)
      if (!PHONE_RE.test(phone)) return
      st.fired = true

      const items = (st.items || []).map((item: any) => ({
        title: item.title,
        quantity: item.quantity,
        unit_price: item.unit_price,
        bundle_qty: item.metadata?.bundle_qty ?? item.quantity,
        bundle_price: item.metadata?.bundle_price ?? null,
      }))

      const backendUrl = process.env.NEXT_PUBLIC_MEDUSA_BACKEND_URL || "https://api.phanviet.vn"
      // Kèm UTM để đơn nháp trên Pancake ghép được về camp/video quảng cáo
      const utm = getUtmFromCookie()
      const payload = JSON.stringify({
        cartId: st.cartId,
        name: st.form.name,
        phone,
        street: st.form.street,
        province: st.form.province,
        ward: st.form.ward,
        note: st.form.note,
        items,
        utm_source: utm.utm_source,
        utm_medium: utm.utm_medium,
        utm_campaign: utm.utm_campaign,
        utm_content: utm.utm_content,
        utm_term: utm.utm_term,
      })

      // fetch + keepalive: gửi được kể cả khi tab đóng (như sendBeacon)
      // nhưng cho phép gửi header x-publishable-api-key mà Medusa /store/* yêu cầu.
      fetch(`${backendUrl}/store/checkout-abandon`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-publishable-api-key": PUB_KEY },
        body: payload,
        keepalive: true,
      }).catch(() => {})
    }

    // Chỉ bắn khi tab thực sự bị ẩn (đóng/chuyển app) — không bắn ở beforeunload
    // vì điều hướng nội bộ (bấm đặt hàng → /confirmed) cũng kích hoạt beforeunload.
    const onPageHide = () => sendAbandon()
    const onVisibility = () => { if (document.visibilityState === "hidden") sendAbandon() }

    document.addEventListener("visibilitychange", onVisibility)
    window.addEventListener("pagehide", onPageHide)
    return () => {
      document.removeEventListener("visibilitychange", onVisibility)
      window.removeEventListener("pagehide", onPageHide)
    }
  }, [])

  const sortedItems = [...(localItems ?? cart.items ?? [])].sort((a: any, b: any) =>
    (a.created_at ?? "") > (b.created_at ?? "") ? -1 : 1
  )

  const bundleVariantSet = new Set(bundleVariantIds ?? [])
  // Popup: lines of the picked product are shown by bundlePicker, only other cart lines listed
  const displayItems = sortedItems.filter((item: any) => !bundleVariantSet.has(item.variant_id))

  // Use bundle_price from metadata if available (bundle selector stores correct total there)
  // Medusa unit_price × qty is wrong for bundles (qty is always 1, bundle_price = real total)
  const lineTotal = (item: any) => {
    const bundlePrice = (item.metadata as any)?.bundle_price
    return bundlePrice != null ? Number(bundlePrice) : item.unit_price * item.quantity
  }
  const cartPending = embedded && pendingBundlePrice != null && (syncing || !cartProp)
  const subtotal = cartPending
    ? pendingBundlePrice + displayItems.reduce((sum, item) => sum + lineTotal(item), 0)
    : sortedItems.reduce((sum, item) => sum + lineTotal(item), 0)
  const rawPromoDiscount = liveDiscount ?? (cart as any).discount_total ?? 0
  const promoDiscount = Math.min(subtotal, roundDiscountUp(rawPromoDiscount))
  const promoDiscountRoundingAdjustment = Math.max(0, promoDiscount - rawPromoDiscount)
  const lineShippingFee = (item: any) => {
    const fee = Number(item.metadata?.bundle_shipping_fee ?? 0)
    return Number.isFinite(fee) && fee >= 0 ? Math.floor(fee) : 0
  }
  const hasBundleShipping = pendingShippingFee != null || sortedItems.some((item: any) => item.metadata?.bundle_shipping_fee != null)
  // Shipping is separate from goods and promotion discounts. One parcel uses the highest offer fee.
  const shippingFee = shippingQuote
    ? (shippingQuote.awaitingAddress ? 0 : Math.max(0, shippingQuote.fee))
    : cartPending
      ? Math.max(0, pendingShippingFee ?? 0, ...displayItems.map(lineShippingFee))
      : Math.max(0, ...sortedItems.map(lineShippingFee))
  const shipAwaiting = !!shippingQuote?.awaitingAddress
  const shipLabel = shipAwaiting ? "Nhập địa chỉ để tính" : shippingFee > 0 ? formatVND(shippingFee) : (shippingQuote?.label || "Miễn phí")
  const cartTotal = Math.max(0, subtotal - promoDiscount) + shippingFee
  // A product may cap or disable the order-level QR incentive; zero is a valid override.
  // For mixed carts use the smallest configured incentive instead of adding discounts.
  const parsePaymentDiscount = (raw: unknown): number[] => {
    if (raw == null || (typeof raw !== "number" && typeof raw !== "string") || (typeof raw === "string" && !raw.trim())) return []
    const amount = Number(raw)
    return Number.isFinite(amount) && amount >= 0 ? [Math.floor(amount)] : []
  }
  // Popup: the picked bundle's value is authoritative (its cart line may still be the old pick
  // while syncing); other cart lines keep their own value.
  const configuredPaymentDiscounts = embedded && pendingBundlePrice != null
    ? [...parsePaymentDiscount(pendingPaymentDiscount), ...displayItems.flatMap((item: any) => parsePaymentDiscount(item.metadata?.payment_discount_amount))]
    : sortedItems.flatMap((item: any) => parsePaymentDiscount(item.metadata?.payment_discount_amount))
  // Digital products get no QR incentive unless a product/variant configures one
  const paymentDiscount = configuredPaymentDiscounts.length
    ? Math.min(...configuredPaymentDiscounts, Math.max(0, cartTotal - 1000))
    : isDigital || (embedded && !cartProp) ? 0 : DEFAULT_SEPAY_DISCOUNT
  const sepayTotal = Math.max(1000, cartTotal - paymentDiscount)
  const baseTotal = cartTotal
  const finalTotal = payment === "sepay" ? sepayTotal : baseTotal


  const buildAddress = () =>
    [form.street, form.ward, form.province].filter(Boolean).join(", ")

  const validate = () => {
    const e: Record<string, string> = {}
    if (!form.name.trim()) e.name = "Vui lòng nhập họ tên"
    if (!form.phone.trim()) e.phone = "Vui lòng nhập số điện thoại"
    else if (!PHONE_RE.test(normalizePhone(form.phone))) e.phone = "Số điện thoại chưa đúng, vui lòng kiểm tra lại (10 số, bắt đầu bằng 0)"
    if (needsAddress && !form.street.trim()) e.street = "Vui lòng nhập địa chỉ nhận hàng"
    if (isDigital && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) e.email = "Vui lòng nhập email để nhận tài liệu"
    setErrors(e)
    // Bring the customer to the first wrong field — on phones the red text is often off screen
    const bad = (["name", "phone", "email", "street"] as const).filter((k) => e[k])
    if (bad.length) {
      trackFunnel("checkout_invalid", bad.join(","), { repeat: true })
      setSubmitError(e[bad[0]])
      const el = Array.from(document.querySelectorAll<HTMLElement>(`[data-field="${bad[0]}"]`)).find((x) => x.offsetParent)
      el?.focus({ preventScroll: true })
      el?.scrollIntoView({ block: "center", behavior: "smooth" })
    }
    return bad.length === 0
  }

  // UTM cho đơn, theo thứ tự tin cậy: trình duyệt (cookie → localStorage) → UTM đã lưu
  // vào giỏ lúc bấm mua (rememberUtmOnCart). Đọc lại giỏ từ server chỉ khi hai nguồn
  // đầu đều trống — tức gần như chỉ đơn tự nhiên, không làm chậm đơn từ quảng cáo.
  // Phải truyền vào metadata đơn chứ không trông vào metadata giỏ: updateCart bên dưới
  // ghi metadata mới cho giỏ, UTM không nằm trong đó là mất.
  const resolveOrderUtm = async (): Promise<UtmData> => {
    const fromBrowser = getUtmFromCookie()
    if (hasUtm(fromBrowser)) return fromBrowser
    let fromCart = pickUtm(cart?.metadata as Record<string, any> | undefined)
    if (!hasUtm(fromCart)) {
      const fresh = await retrieveCart().catch(() => null)
      fromCart = pickUtm(fresh?.metadata as Record<string, any> | undefined)
    }
    return hasUtm(fromCart) ? { ...fromBrowser, ...fromCart } : fromBrowser
  }

  const handleSubmit = async () => {
    trackFunnel("checkout_submit", undefined, { repeat: true })
    if (configuredQtyBusy.current || configuredQtyError.current) {
      setSubmitError("Vui lòng chờ giỏ hàng cập nhật hoặc chọn lại combo trước khi đặt hàng.")
      return
    }
    if (!validate()) return
    trackFunnel("checkout_valid")
    setSubmitting(true)
    setSubmitError("")

    try {
      // Popup: wait for the background add-to-cart / bundle switch to land first
      // (its shipping options win — the prop may still be null when the button was pressed)
      const availableShippingOptions = (ensureReady ? await ensureReady() : null) ?? shippingOptions

      console.info("[SimpleCheckout] submit start", {
        cartId: cart.id,
        payment,
        countryCode,
      })

      // Cập nhật cart với thông tin giao hàng
      const fullAddress = needsAddress ? buildAddress() : "Sản phẩm số - gửi qua email"
      const orderUtm = await resolveOrderUtm()
      const updatedCart = await updateCart({
        email: isDigital ? form.email.trim() : `guest${Date.now()}@example.com`,
        shipping_address: {
          first_name: form.name,
          last_name: "",
          address_1: fullAddress,
          address_2: form.ward || "",
          city: form.province || "Việt Nam",
          province: form.ward || "",
          country_code: countryCode || "vn",
          phone: normalizePhone(form.phone),
        },
        billing_address: {
          first_name: form.name,
          last_name: "",
          address_1: fullAddress,
          address_2: form.ward || "",
          city: form.province || "Việt Nam",
          country_code: countryCode || "vn",
          phone: normalizePhone(form.phone),
        },
        metadata: {
          note: form.note,
          payment_method: payment,
          ...(isDigital
            ? { digital_delivery: true, requires_shipping: needsAddress, customer_email: form.email.trim() }
            : {}),
          // So sánh tỷ lệ chốt đơn popup trên trang SP vs trang /checkout
          checkout_mode: embedded ? "popup" : "page",
          // Phiên bản bố cục popup — đổi khi thay layout để so tỷ lệ chốt giữa các bản
          ...(embedded ? { checkout_layout: "popup_v2" } : {}),
          province: form.province || "",
          ward: form.ward || "",
          ...(promoDiscountRoundingAdjustment > 0
            ? {
                promo_discount_raw: rawPromoDiscount,
                promo_discount_rounded: promoDiscount,
                promo_discount_rounding_adjustment: promoDiscountRoundingAdjustment,
              }
            : {}),
          ...(hasBundleShipping ? { sepay_discount: payment === "sepay" ? paymentDiscount : 0 } : payment === "sepay" ? { sepay_discount: paymentDiscount } : {}),
          ...orderUtm,
          client_user_agent: typeof navigator !== "undefined" ? navigator.userAgent : undefined,
        }
      })
      console.info("[SimpleCheckout] cart updated", {
        cartId: updatedCart.id,
        email: updatedCart.email,
        shippingMethods: updatedCart.shipping_methods?.length ?? 0,
      })

      if (hasBundleShipping) {
        const expectedItems = (localItems ?? cart.items ?? []).filter((line: any) => line.metadata?.bundle_shipping_fee != null)
        await waitForBundlePrices(updatedCart.id, embedded ? [] : expectedItems)
        // Server selects its configured native shipping option and validates the offer fee.
        const response = await fetch(`${backendUrl}/store/carts/${updatedCart.id}/bundle-shipping`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-publishable-api-key": pubKey },
          body: JSON.stringify({}),
        })
        const result = await readResponseBody(response)
        if (!response.ok || result?.cart?.id !== updatedCart.id) {
          throw new Error(result?.message || result?.error || "Chưa xác nhận được phí giao hàng. Vui lòng thử lại.")
        }
      } else {
        // Set shipping method — ưu tiên option miễn phí (amount=0), bỏ qua nếu không có
        if (availableShippingOptions && availableShippingOptions.length > 0) {
          const freeOption = availableShippingOptions.find((o: any) => (o.amount ?? 0) === 0)
          if (freeOption) {
            await setShippingMethod({
              cartId: updatedCart.id,
              shippingMethodId: freeOption.id,
            })
            console.info("[SimpleCheckout] free shipping method set", {
              cartId: updatedCart.id,
              shippingMethodId: freeOption.id,
            })
          } else {
            // Không có free shipping option — bỏ qua, không tính phí ship
            console.info("[SimpleCheckout] no free shipping option found, skipping", {
              cartId: updatedCart.id,
              options: availableShippingOptions.map((o: any) => ({ id: o.id, amount: o.amount, name: o.name })),
            })
          }
        }

      }

      const preferredProviderId = payment === "sepay" ? "pp_sepay_sepay" : "pp_system_default"
      const resolvedProviderId = await ensurePaymentSession(
        updatedCart.id,
        preferredProviderId
      )

      console.info("[SimpleCheckout] payment session ready", {
        cartId: updatedCart.id,
        preferredProviderId,
        resolvedProviderId,
      })

      if (payment === "sepay") {
        // Dùng full cart ID (không prefix) làm orderCode để match nội dung CK
        const code = updatedCart.id.replace(/^cart_/, "").toUpperCase()
        setOrderId(code)
        setShowQR(true)
        setSubmitting(false)
        return
      }

      // COD: đặt hàng sau khi payment session đã được tạo
      console.info("[SimpleCheckout] placing COD order", {
        cartId: updatedCart.id,
      })

      const result: any = await placeOrder().catch((error) => {
        if (!isRedirectError(error)) {
          logCheckoutError("placeOrder failed for COD", error, {
            cartId: updatedCart.id,
            payment,
          })
        }
        throw error
      })

      console.info("[SimpleCheckout] placeOrder result", {
        cartId: updatedCart.id,
        resultType: result?.type,
        orderId: result?.order?.id,
      })

      if (result?.type === "order") {
        // Đặt hàng thành công → khóa đơn nháp để không bắn trùng khi rời trang
        abandonStateRef.current.placed = true
        trackFunnel("order", "cod")
        router.push(`/${countryCode}/order/confirmed/${result.order.id}`)
      } else if (result) {
        // placeOrder thành công sẽ redirect; trả về cart nghĩa là complete thất bại
        setSubmitError(ORDER_ERROR_MESSAGE)
      }
    } catch (err) {
      // placeOrder() redirect sang /order/confirmed: Next đã điều hướng rồi mới reject
      // action promise bằng NEXT_REDIRECT — thành công, không phải lỗi
      if (isRedirectError(err)) {
        abandonStateRef.current.placed = true
        trackFunnel("order", "cod")
        return
      }
      logCheckoutError("handleSubmit failed", err, {
        cartId: cart.id,
        payment,
        countryCode,
      })
      setSubmitError(ORDER_ERROR_MESSAGE)
    } finally {
      setSubmitting(false)
    }
  }

  // Backend (webhook hoặc status poll) đã kiểm tra số tiền + tạo đơn → chỉ xoá cookie giỏ và chuyển trang
  const handleSepaySuccess = async (createdOrderId: string) => {
    setShowQR(false)
    setSubmitting(true)
    abandonStateRef.current.placed = true
    console.info("[SimpleCheckout] SePay confirmed, order created by backend", {
      cartId: cart.id,
      orderCode: orderId,
      orderId: createdOrderId,
    })
    try {
      await clearCompletedCart()
    } catch (err) {
      logCheckoutError("clearCompletedCart failed", err, { cartId: cart.id })
    }
    if (isDigital && embedded) {
      // Stay in the popup: files are emailed by the backend once payment is confirmed
      setSubmitting(false)
      setDigitalDone({ email: form.email.trim() })
      return
    }
    router.push(`/${countryCode}/order/confirmed/${createdOrderId}`)
  }

  const sepayModal = showQR && (
    <SepayModal
      orderCode={orderId}
      amount={sepayTotal}
      onClose={() => setShowQR(false)}
      onSuccess={handleSepaySuccess}
      closeLabel={isDigital ? "Quay lại" : undefined}
    />
  )

  // iOS: bàn phím + footer dính có thể che ô đang nhập — cuộn ô đó ra giữa vùng popup
  const scrollFieldIntoView = (e: FocusEvent<HTMLElement>) => {
    const el = e.currentTarget
    setTimeout(() => el.scrollIntoView({ block: "center", behavior: "smooth" }), 300)
  }

  const fieldClass = (hasError?: boolean) =>
    `w-full border rounded-xl px-4 py-3 text-base outline-none focus:border-orange-400 transition-colors ${hasError ? "border-red-400" : "border-gray-200"}`

  // Popup trên trang SP: form lên màn hình đầu, gói thu gọn, nút đặt hàng dính đáy
  if (embedded) {
    const compareAt = compareAtBundlePrice != null && pendingBundlePrice != null && compareAtBundlePrice > pendingBundlePrice
      ? compareAtBundlePrice - pendingBundlePrice
      : 0
    const totalSaved = compareAt + Math.max(0, subtotal - finalTotal)

    if (digitalDone) {
      return (
        <div className="bg-white px-5 py-8 text-center space-y-3">
          <div className="text-5xl">✅</div>
          <p className="font-black text-xl text-green-600">Thanh toán thành công!</p>
          <p className="text-sm text-gray-700">Cảm ơn bạn đã tin chọn Lịch Toán Thông Minh của Phan Việt.</p>
          <div className="bg-green-50 border border-green-200 rounded-xl p-3 text-left text-sm text-gray-800 space-y-2">
            <p>⏱️ Trong <strong>5–10 phút</strong>, shop gửi link tài liệu (PDF 28 trang + 27 video) tới:</p>
            <p>📱 <strong>Zalo</strong> số điện thoại bạn vừa nhập</p>
            <p>📧 Email <strong className="break-all">{digitalDone.email}</strong> <span className="text-gray-500">(xem cả mục Quảng cáo / Spam)</span></p>
            {needsAddress && <p>📦 Lịch để bàn giao tới địa chỉ của bạn trong 3–5 ngày tuỳ vùng miền.</p>}
          </div>
          <a
            href="https://zalo.me/g/ua65oi9tadphum8tmte3"
            target="_blank"
            rel="noopener noreferrer"
            className="block w-full py-3 rounded-xl bg-[#0068FF] text-white font-black text-sm"
          >
            💬 Vào nhóm Zalo hỗ trợ
          </a>
          <p className="text-xs text-gray-500 -mt-1">Vào nhóm để được hướng dẫn dùng tài liệu và hỏi đáp trực tiếp.</p>
          <p className="text-xs text-gray-500">Sau 10 phút chưa nhận được? Nhắn Zalo / gọi <strong>0967 993 609</strong> kèm SĐT đặt hàng.</p>
          <button onClick={onClose} className="w-full mt-2 py-3 rounded-xl bg-orange-500 text-white font-black">Đóng</button>
        </div>
      )
    }

    return (
      <>
        {sepayModal}
        <div className="bg-gray-50">
          {/* Header 1 dòng: tiêu đề + countdown + đóng */}
          <div className="sticky top-0 z-40 bg-white border-b border-gray-200 px-4 py-2.5 flex items-center gap-2">
            <span className="font-black text-base text-gray-900">🛒 Đặt hàng</span>
            {!hasBundleShipping && !isDigital && (
            <span className={`ml-auto text-[11px] font-black text-white rounded-full px-2 py-1 ${countdown.expired ? "bg-red-600" : "bg-orange-500"}`}>
              {countdown.expired ? "⏰ Sắp hết ưu đãi" : <>⏰ Giữ giá <span className="tabular-nums">{countdown.m}:{countdown.s}</span></>}
            </span>
            )}
            <button
              onClick={onClose}
              aria-label="Đóng"
              className={`w-8 h-8 -mr-1 rounded-full flex items-center justify-center text-gray-500 hover:bg-gray-100 text-xl leading-none ${hasBundleShipping || isDigital ? "ml-auto" : ""}`}
            >✕</button>
          </div>

          <div className="px-3 pt-3 pb-4 space-y-3">
            {/* Gói đang chọn (thu gọn, bấm để đổi) */}
            <div className="bg-white rounded-2xl p-3 shadow-sm border border-gray-100 space-y-2">
              {bundlePicker}
              {displayItems.map((item: any) => (
                <div key={item.id} className="flex justify-between gap-2 text-xs text-gray-600 border-t border-gray-100 pt-2">
                  <span className="line-clamp-1">{item.title} × {item.metadata?.bundle_qty ?? item.quantity}</span>
                  <span className="font-bold flex-shrink-0">{formatVND(lineTotal(item))}</span>
                </div>
              ))}
            </div>

            {/* Thông tin giao hàng — ngay màn hình đầu */}
            <div className="bg-white rounded-2xl p-3 shadow-sm border border-gray-100 space-y-2.5">
              <p className="font-black text-sm text-gray-900">{isDigital ? "📧 Thông tin nhận tài liệu" : "🚚 Thông tin nhận hàng"}</p>
              <div>
                <input
                  type="text"
                  name="name"
                  autoComplete="name"
                  enterKeyHint="next"
                  placeholder="Họ và tên *"
                  data-field="name"
                  value={form.name}
                  onFocus={scrollFieldIntoView}
                  onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                  className={fieldClass(!!errors.name)}
                />
                {errors.name && <p className="text-red-500 text-xs mt-1">{errors.name}</p>}
              </div>
              <div>
                <input
                  type="tel"
                  name="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  enterKeyHint="next"
                  placeholder={isDigital ? "Số điện thoại Zalo *" : "Số điện thoại *"}
                  data-field="phone"
                  value={form.phone}
                  onFocus={scrollFieldIntoView}
                  onChange={e => setForm(f => ({ ...f, phone: e.target.value }))}
                  className={fieldClass(!!errors.phone)}
                />
                {errors.phone && <p className="text-red-500 text-xs mt-1">{errors.phone}</p>}
              </div>
              {isDigital && (
                <div>
                  <input
                    type="email"
                    name="email"
                    inputMode="email"
                    autoComplete="email"
                    enterKeyHint={needsAddress ? "next" : "done"}
                    placeholder="Email nhận PDF + video *"
                    data-field="email"
                    value={form.email}
                    onFocus={scrollFieldIntoView}
                    onChange={e => setForm(f => ({ ...f, email: e.target.value }))}
                    className={fieldClass(!!errors.email)}
                  />
                  {errors.email && <p className="text-red-500 text-xs mt-1">{errors.email}</p>}
                </div>
              )}
              {needsAddress && <div>
                <input
                  type="text"
                  name="street-address"
                  autoComplete="street-address"
                  enterKeyHint="done"
                  placeholder="Địa chỉ (số nhà, phường, tỉnh) *"
                  data-field="street"
                  value={form.street}
                  onFocus={scrollFieldIntoView}
                  onChange={e => setForm(f => ({ ...f, street: e.target.value }))}
                  className={fieldClass(!!errors.street)}
                />
                {errors.street && <p className="text-red-500 text-xs mt-1">{errors.street}</p>}
              </div>}
              {showNote || form.note ? (
                <textarea
                  placeholder="Ghi chú (màu sắc, giờ nhận hàng...)"
                  value={form.note}
                  onFocus={scrollFieldIntoView}
                  onChange={e => setForm(f => ({ ...f, note: e.target.value }))}
                  rows={2}
                  className="w-full border border-gray-200 rounded-xl px-4 py-3 text-base outline-none focus:border-orange-400 transition-colors resize-none"
                />
              ) : (
                <button onClick={() => setShowNote(true)} className="text-xs font-semibold text-blue-600">
                  + Thêm ghi chú
                </button>
              )}
            </div>

            {/* Thanh toán — gọn, COD mặc định */}
            <div className="bg-white rounded-2xl p-3 shadow-sm border border-gray-100 space-y-2">
              <p className="font-black text-sm text-gray-900">💳 Thanh toán</p>
              {!codAllowed ? (
                <div className="px-3 py-2.5 rounded-xl border-2 border-blue-600 bg-blue-50">
                  <p className="text-sm font-bold text-gray-900">Chuyển khoản QR</p>
                  <p className="text-[11px] text-gray-600">Thanh toán xong, hệ thống tự gửi PDF + video vào email của bạn.</p>
                  {allGifts.length > 0 && <p className="text-[11px] font-semibold text-blue-700">🎁 Tặng kèm: {allGifts.map((g) => g.name).join(" + ")}</p>}
                </div>
              ) : (<>
              <label className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl border-2 cursor-pointer ${payment === "cod" ? "border-orange-500 bg-orange-50" : "border-gray-200"}`}>
                <input type="radio" name="payment" value="cod" checked={payment === "cod"} onChange={() => setPayment("cod")} className="accent-orange-500" />
                <span className="flex-1 text-sm font-bold text-gray-900">Thanh toán khi nhận hàng
                  {isDigital && <span className="block text-[11px] font-normal text-gray-600">PDF + video gửi email sau khi nhận lịch</span>}
                  {codGifts.length > 0 && <span className="block text-[11px] font-semibold text-green-700">🎁 Tặng {codGifts.map((g) => g.name).join(" + ")}</span>}
                  {!isDigital && !hasBundleShipping && <span className="block text-[11px] font-normal text-gray-600">✅ Kiểm tra hàng trước · 🔄 Đổi trả 7 ngày · 🛡️ Bảo hành</span>}
                </span>
              </label>
              {sepayAllowed && <label className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl border-2 cursor-pointer ${payment === "sepay" ? "border-blue-600 bg-blue-50" : "border-gray-200"}`}>
                <input type="radio" name="payment" value="sepay" checked={payment === "sepay"} onChange={() => setPayment("sepay")} className="accent-blue-600" />
                <span className="flex-1 text-sm font-bold text-gray-900">Chuyển khoản QR
                  {isDigital && <span className="block text-[11px] font-normal text-gray-600">Nhận PDF + video qua email ngay</span>}
                  {allGifts.length > codGifts.length && <span className="block text-[11px] font-semibold text-blue-700">🎁 Tặng đủ {allGifts.length} quà: {allGifts.map((g) => g.name).join(" + ")}</span>}
                </span>
                {paymentDiscount > 0 && <span className="bg-green-500 text-white text-[10px] font-black px-2 py-0.5 rounded-full">-{formatVND(paymentDiscount)}</span>}
              </label>}
              </>)}
            </div>
          </div>

          {/* Footer dính đáy: tổng tiền + nút đặt + cam kết */}
          <div className="sticky bottom-0 z-40 bg-white border-t border-gray-200 px-3 pt-2.5 pb-3 space-y-2 shadow-[0_-4px_12px_rgba(0,0,0,0.06)]">
            {submitError && (
              <p className="text-center text-xs font-semibold text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {submitError}
              </p>
            )}
            <div className="flex items-baseline justify-between">
              <span className="text-sm text-gray-500">
                Tổng cộng
                {hasBundleShipping && <span className="block text-[11px]">{shipAwaiting ? "Chưa gồm phí ship" : shippingFee > 0 ? `Đã gồm ${formatVND(shippingFee)} phí ship` : (shippingQuote?.label || "Miễn phí giao hàng")}</span>}
                {promoDiscount > 0 && <span className="text-green-600"> · đã giảm {formatVND(promoDiscount)}</span>}
                {payment === "sepay" && paymentDiscount > 0 && <span className="text-green-600"> · QR -{formatVND(paymentDiscount)}</span>}
              </span>
              <span className="text-right">
                <span className="font-black text-xl text-orange-500">{formatVND(finalTotal)}</span>
                {totalSaved > 0 && (
                  <span className="block text-[11px] font-bold text-green-600">Tiết kiệm {formatVND(totalSaved)}</span>
                )}
              </span>
            </div>
            <button
              onClick={handleSubmit}
              disabled={submitting}
              className="w-full bg-orange-500 hover:bg-orange-600 text-white font-black text-lg py-3.5 rounded-xl transition-all active:scale-[0.98] disabled:opacity-70 shadow-lg shadow-orange-200"
            >
              {submitting ? "⏳ Đang xử lý..." : payment === "sepay" ? "💳 THANH TOÁN QR NGAY" : "🛒 ĐẶT HÀNG NGAY"}
            </button>
            {(isDigital || hasBundleShipping) && <p className="text-center text-[11px] text-gray-500">
              {isDigital
                ? (needsAddress
                    ? (payment === "cod" ? "📦 Lịch giao 3–5 ngày, trả tiền khi nhận · 📧 PDF + video gửi email sau khi nhận" : "📧 Nhận PDF + video qua email ngay · 📦 Lịch in giao sau")
                    : "📧 Nhận PDF + video qua email ngay sau khi thanh toán")
                : "Thanh toán khi nhận hàng · Hỗ trợ theo chính sách đổi trả"}
            </p>}
          </div>
        </div>
      </>
    )
  }

  return (
    <>
      {sepayModal}

      <div className="min-h-screen bg-gray-50">
        {/* Header — 1 hàng gọn: back + logo + bước hiện tại */}
        <div className="bg-white border-b border-gray-200 px-4 py-2.5">
          <div className="max-w-5xl mx-auto flex items-center gap-3">
            <button
              onClick={() => router.back()}
              aria-label="Quay lại"
              className="text-gray-500 text-xl leading-none p-1 -ml-1"
            >‹</button>
            <img src="/logo-vietmate.png.png" alt="Vietmate" className="h-7 object-contain" />
            <span className="text-gray-300">|</span>
            <span className="text-gray-500 text-sm">Đặt hàng</span>
          </div>
        </div>

        {/* Countdown banner — sticky để giữ urgency khi cuộn, header phía trên cuộn mất */}
        {!hasBundleShipping && (
        <div className={`sticky top-0 z-40 px-4 py-2.5 text-center text-sm font-black tracking-wide ${countdown.expired ? "bg-red-600" : "bg-orange-500"} text-white`}>
          {countdown.expired
            ? "⏰ Ưu đãi có thể kết thúc bất cứ lúc nào — hoàn tất đặt hàng ngay nhé!"
            : <>🎁 Giá ưu đãi + quà tặng đang được giữ riêng cho bạn <span className="tabular-nums bg-white/20 rounded px-1">{countdown.m}:{countdown.s}</span></>
          }
        </div>
        )}

        <div className="max-w-5xl mx-auto px-4 py-6">
          <div className="flex flex-col lg:flex-row gap-6 items-start">

          {/* ĐƠN HÀNG — luôn hiện trên cùng */}
          <div className="lg:w-[420px] lg:sticky lg:top-6 flex-shrink-0">
          <div className="bg-white rounded-2xl overflow-hidden shadow-sm border border-gray-100">
            <div className="bg-orange-500 px-5 py-3 flex items-center justify-between">
              <h2 className="font-black text-white text-base">📦 Đơn hàng của bạn</h2>
              <span className="text-orange-100 text-xs font-semibold">{sortedItems.length} sản phẩm</span>
            </div>
            <div className="p-5 space-y-4">
              {displayItems.map((item) => {
                const gifts = (() => {
                  try {
                    const parsed = JSON.parse((item.metadata?.gifts as string) || "[]")
return parsed
                  } catch { return [] }
                })()

                return (
                  <div key={item.id}>
                    <div className="flex gap-3 items-start">
                      <div className="w-16 h-16 rounded-xl overflow-hidden flex-shrink-0 border border-gray-100">
                        <Thumbnail
                          thumbnail={item.variant?.product?.thumbnail}
                          images={item.variant?.product?.images}
                          size="square"
                        />
                      </div>
                      <div className="flex-1 min-w-0">
                        {(item.metadata as any)?.bundle_label ? (
                          <>
                            <p className="font-black text-sm text-blue-600">{(item.metadata as any).bundle_label}</p>
                            <p className="text-xs text-gray-400 line-clamp-1 mt-0.5">{item.title}</p>
                          </>
                        ) : (
                          <p className="font-bold text-sm text-gray-900 line-clamp-2">{item.title}</p>
                        )}
                        {(() => {
                          const meta = item.metadata as any
                          const price = meta?.bundle_price != null
                            ? Number(meta.bundle_price)
                            : item.unit_price * item.quantity
                          // Giá gốc: lấy originalPrice của option khớp đúng qty đang chọn
                          const original = (() => {
                            try {
                              const opts = JSON.parse(meta?.bundle_options || "[]")
                              const q = Number(meta?.bundle_qty ?? item.quantity)
                              const exact = opts.find((o: any) => o.qty === q)
                              return exact?.originalPrice && exact.originalPrice > price
                                ? Number(exact.originalPrice)
                                : null
                            } catch { return null }
                          })()
                          return (
                            <div className="flex items-baseline gap-2 mt-1 flex-wrap">
                              <p className="font-black text-orange-500 text-sm">{formatVND(price)}</p>
                              {original && (
                                <>
                                  <p className="text-xs text-gray-400 line-through">{formatVND(original)}</p>
                                  <span className="bg-red-50 text-red-500 text-[10px] font-black px-1.5 py-0.5 rounded">
                                    -{Math.round((1 - price / original) * 100)}%
                                  </span>
                                </>
                              )}
                            </div>
                          )
                        })()}
                        <div className="flex items-center gap-2 mt-2">
                          <button
                            onClick={() => {
                              const cur = (localItems ?? cart.items ?? []).find((i: any) => i.id === item.id)?.metadata as any
                              const curQty = cur?.bundle_qty != null ? Number(cur.bundle_qty) : item.quantity
                              handleQtyChange(item.id, curQty - 1)
                            }}
                            disabled={qtyLoading[item.id]}
                            className="w-7 h-7 rounded-lg border border-gray-200 flex items-center justify-center text-gray-600 hover:bg-gray-100 disabled:opacity-40 font-bold text-base leading-none"
                          >−</button>
                          <span className="text-sm font-bold text-gray-900 w-6 text-center">
                            {qtyLoading[item.id] ? "…" : ((item.metadata as any)?.bundle_qty ?? item.quantity)}
                          </span>
                          <button
                            onClick={() => {
                              const cur = (localItems ?? cart.items ?? []).find((i: any) => i.id === item.id)?.metadata as any
                              const curQty = cur?.bundle_qty != null ? Number(cur.bundle_qty) : item.quantity
                              handleQtyChange(item.id, curQty + 1)
                            }}
                            disabled={qtyLoading[item.id]}
                            className="w-7 h-7 rounded-lg border border-gray-200 flex items-center justify-center text-gray-600 hover:bg-gray-100 disabled:opacity-40 font-bold text-base leading-none"
                          >+</button>
                        </div>
                      </div>
                    </div>

                    {/* Gifts — hiện nổi bật */}
                    {gifts.length > 0 && (
                      <div className="mt-3 bg-orange-50 border border-orange-100 rounded-xl p-3 space-y-2">
                        {gifts.map((g: any, i: number) => (
                          <div key={i} className="flex items-center gap-2.5">
                            <span className="text-lg flex-shrink-0">🎁</span>
                            <div className="flex-1 min-w-0">
                              <p className="text-xs font-bold text-orange-600">QUÀ TẶNG MIỄN PHÍ</p>
                              <p className="text-xs text-gray-700 font-semibold line-clamp-1">{g.name}</p>
                            </div>
                            <span className="text-xs text-gray-400 line-through flex-shrink-0">{formatVND(g.value || 0)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}

              {/* Totals — ô nhập mã giảm giá đã bỏ; giỏ có promotion sẵn vẫn hiện dòng giảm */}
              <div className="border-t border-gray-100 pt-4 space-y-2">
                <div className="flex justify-between text-sm text-gray-500">
                  <span>Tạm tính</span>
                  <span>{formatVND(subtotal)}</span>
                </div>
                {hasBundleShipping && (
                  <div className="flex justify-between text-sm text-gray-600">
                    <span>Phí giao hàng</span>
                    <span className={shipAwaiting ? "text-gray-400 italic" : shippingFee === 0 ? "text-green-600 font-semibold" : ""}>{shipLabel}</span>
                  </div>
                )}
                {promoDiscount > 0 && (
                  <div className="flex justify-between text-sm text-green-600 font-semibold">
                    <span>Mã giảm giá</span>
                    <span>-{formatVND(promoDiscount)}</span>
                  </div>
                )}
                {payment === "sepay" && paymentDiscount > 0 && (
                  <div className="flex justify-between text-sm text-green-600 font-semibold">
                    <span>Giảm thanh toán QR</span>
                    <span>-{formatVND(paymentDiscount)}</span>
                  </div>
                )}
                <div className="flex justify-between font-black text-xl pt-2 border-t border-gray-200">
                  <span>Tổng cộng</span>
                  <span className="text-orange-500">{formatVND(finalTotal)}</span>
                </div>
                {(() => {
                  const saved = subtotal - finalTotal
                  return saved > 0 ? (
                    <div className="bg-green-50 border border-green-200 rounded-xl px-4 py-2.5 flex items-center gap-2">
                      <span className="text-green-500 text-lg">🎉</span>
                      <p className="text-sm font-black text-green-700">
                        Bạn tiết kiệm được <span className="text-green-600">{formatVND(saved)}</span> cho đơn hàng này!
                      </p>
                    </div>
                  ) : null
                })()}
              </div>
            </div>
          </div>

          </div>{/* end sticky wrapper */}

          {/* FORM + PAYMENT — 1 cột, đơn giản */}
          <div className="flex-1 space-y-4">
            {/* Payment method — đặt trước form để khách chọn nhanh */}
            <div className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100">
              <h2 className="font-black text-base text-gray-900 mb-4">💳 Phương thức thanh toán</h2>
              <div className="space-y-3">
                <label className={`flex items-center gap-3 p-4 rounded-xl border-2 cursor-pointer transition-all ${payment === "cod" ? "border-orange-500 bg-orange-50" : "border-gray-200"}`}>
                  <input type="radio" name="payment" value="cod" checked={payment === "cod"} onChange={() => setPayment("cod")} className="accent-orange-500" />
                  <div className="flex-1">
                    <p className="font-bold text-sm text-gray-900">THANH TOÁN KHI NHẬN HÀNG</p>
                    <p className="text-xs text-gray-500">Kiểm tra hàng trước, thanh toán sau</p>
                  </div>
                  <span className="text-2xl">💵</span>
                </label>

                {sepayAllowed && <label className={`flex items-center gap-3 p-4 rounded-xl border-2 cursor-pointer transition-all ${payment === "sepay" ? "border-blue-600 bg-blue-50" : "border-gray-200"}`}>
                  <input type="radio" name="payment" value="sepay" checked={payment === "sepay"} onChange={() => setPayment("sepay")} className="accent-blue-600" />
                  <div className="flex-1">
                    <div className="flex items-center gap-2">
                      <p className="font-bold text-sm text-gray-900">Chuyển khoản QR</p>
                      {paymentDiscount > 0 && <span className="bg-green-500 text-white text-[10px] font-black px-2 py-0.5 rounded-full">GIẢM {formatVND(paymentDiscount)}</span>}
                    </div>
                    <p className="text-xs text-gray-500">Quét mã QR — mọi ngân hàng đều được</p>
                  </div>
                  <span className="text-2xl">📱</span>
                </label>}
              </div>
            </div>

            {/* Shipping info */}
            <div className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100">
              <h2 className="font-black text-base text-gray-900 mb-4">🚚 Thông tin giao hàng</h2>
              <div className="space-y-3">
                <div>
                  <input
                    type="text"
                    placeholder="Họ và tên *"
                    data-field="name"
                    value={form.name}
                    onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                    className={`w-full border rounded-xl px-4 py-3 text-sm outline-none focus:border-orange-400 transition-colors ${errors.name ? "border-red-400" : "border-gray-200"}`}
                  />
                  {errors.name && <p className="text-red-500 text-xs mt-1">{errors.name}</p>}
                </div>
                <div>
                  <input
                    type="tel"
                    placeholder={isDigital ? "Số điện thoại Zalo *" : "Số điện thoại *"}
                    data-field="phone"
                    value={form.phone}
                    onChange={e => setForm(f => ({ ...f, phone: e.target.value }))}
                    className={`w-full border rounded-xl px-4 py-3 text-sm outline-none focus:border-orange-400 transition-colors ${errors.phone ? "border-red-400" : "border-gray-200"}`}
                  />
                  {errors.phone && <p className="text-red-500 text-xs mt-1">{errors.phone}</p>}
                </div>

                {/* Số nhà, tên đường */}
                <div>
                  <input
                    type="text"
                    placeholder="Số nhà, tên đường *"
                    data-field="street"
                    value={form.street}
                    onChange={e => setForm(f => ({ ...f, street: e.target.value }))}
                    className={`w-full border rounded-xl px-4 py-3 text-sm outline-none focus:border-orange-400 transition-colors ${errors.street ? "border-red-400" : "border-gray-200"}`}
                  />
                  {errors.street && <p className="text-red-500 text-xs mt-1">{errors.street}</p>}
                </div>
                <textarea
                  placeholder="Ghi chú (màu sắc, số lượng khác...)"
                  value={form.note}
                  onChange={e => setForm(f => ({ ...f, note: e.target.value }))}
                  rows={2}
                  className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm outline-none focus:border-orange-400 transition-colors resize-none"
                />
              </div>
            </div>

            {/* Trust badges */}
            <div className="grid grid-cols-2 gap-2 text-xs">
              {(hasBundleShipping ? [
                { icon: "💳", text: "Giá hàng và phí giao rõ ràng" },
                { icon: "🔄", text: "Hỗ trợ theo chính sách đổi trả" },
                { icon: "🎁", text: "Quà tặng ghi rõ trong đơn" },
              ] : [
                { icon: "✅", text: "Kiểm tra hàng trước khi thanh toán" },
                { icon: "🔄", text: "Đổi trả miễn phí trong 7 ngày" },
                { icon: "🛡️", text: "Bảo hành chính hãng 12 tháng" },
                { icon: "🚚", text: "Giao hàng toàn quốc 1-3 ngày" },
              ]).map(b => (
                <div key={b.text} className="flex items-center gap-1.5 bg-gray-50 rounded-lg px-2.5 py-2">
                  <span>{b.icon}</span>
                  <span className="text-gray-600 font-medium leading-tight">{b.text}</span>
                </div>
              ))}
            </div>

            {/* CTA */}
            {submitError && (
              <p className="text-center text-sm font-semibold text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3">
                {submitError}
              </p>
            )}
            <button
              onClick={handleSubmit}
              disabled={submitting || Object.values(qtyLoading).some(Boolean) || sortedItems.length === 0}
              className="w-full bg-orange-500 hover:bg-orange-600 text-white font-black text-xl py-5 rounded-xl transition-all active:scale-95 disabled:opacity-70 shadow-lg shadow-orange-200"
            >
              {submitting ? "⏳ Đang xử lý..." : payment === "sepay" ? "💳 THANH TOÁN QR NGAY" : "🛒 ĐẶT HÀNG NGAY →"}
            </button>

            <p className="text-center text-xs text-gray-400">
              Bằng cách đặt hàng, bạn đồng ý với <span className="underline">chính sách đổi trả</span> của chúng tôi
            </p>
          </div>
        </div>
      </div>
      </div>
    </>
  )
}
