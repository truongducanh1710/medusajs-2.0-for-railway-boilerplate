"use client"

import { useEffect, useState } from "react"
import { CHE_GROUPS, NEEDS, formatVnd, type CheItem } from "../data"
import { getUtmFromCookie } from "@lib/utm"

const BACKEND = process.env.NEXT_PUBLIC_MEDUSA_BACKEND_URL || "https://api.phanviet.vn"
const PUB_KEY = process.env.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY || ""
const PHONE_RE = /^(0|\+84)[0-9]{8,9}$/

export default function ChePage() {
  const [active, setActive] = useState(CHE_GROUPS[0].key)
  const [picked, setPicked] = useState<CheItem | null>(null)
  const [open, setOpen] = useState(false)

  const ask = (item: CheItem | null) => {
    setPicked(item)
    setOpen(true)
  }

  return (
    <>
      <nav className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-emerald-100">
        <div className="max-w-5xl mx-auto px-4 flex gap-2 overflow-x-auto py-2">
          {CHE_GROUPS.map((g) => (
            <a
              key={g.key}
              href={`#${g.key}`}
              onClick={() => setActive(g.key)}
              className={`shrink-0 rounded-full px-4 py-1.5 text-sm font-bold border ${
                active === g.key ? "bg-emerald-700 border-emerald-700 text-white" : "bg-white border-emerald-200 text-emerald-800"
              }`}
            >
              {g.label}
            </a>
          ))}
        </div>
      </nav>

      <div className="max-w-5xl mx-auto px-4 pb-28">
        {CHE_GROUPS.map((g) => (
          <section key={g.key} id={g.key} className="scroll-mt-16 pt-6">
            <h2 className="text-xl font-black text-gray-900">{g.label}</h2>
            <p className="text-sm text-gray-600 mt-1">{g.intro}</p>
            <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {g.items.map((item) => (
                <Card key={item.id} item={item} onAsk={() => ask(item)} />
              ))}
            </div>
          </section>
        ))}

        <section className="pt-8">
          <h2 className="text-xl font-black text-gray-900">Mua ở đây có gì yên tâm</h2>
          <ul className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3 text-[15px]">
            {[
              ["Trà làm tại xưởng Thái Nguyên", "Trà Minh Phương sao tại xưởng, nhãn túi ghi rõ cơ sở sản xuất."],
              ["Ảnh thật trước khi giao", "Sale chụp đúng hộp sẽ giao gửi bạn xem trước."],
              ["Kiểm tra hàng khi nhận", "Mở xem hàng rồi mới thanh toán."],
              ["Hộp móp đổi hộp mới", "Quà biếu phải đẹp, hộp móp méo khi nhận được đổi."],
            ].map(([t, d]) => (
              <li key={t} className="rounded-xl bg-white border border-emerald-100 p-3">
                <p className="font-bold text-emerald-800">{t}</p>
                <p className="text-gray-600 text-sm mt-0.5">{d}</p>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <div className="fixed bottom-0 inset-x-0 z-30 bg-white border-t border-emerald-100 p-3 sm:hidden">
        <button onClick={() => ask(null)} className="w-full rounded-xl bg-red-600 text-white font-black py-3 text-base">
          Nhận tư vấn chọn quà
        </button>
      </div>

      {open && <ConsultForm item={picked} onClose={() => setOpen(false)} />}
    </>
  )
}

function Card({ item, onAsk }: { item: CheItem; onAsk: () => void }) {
  const [img, setImg] = useState(0)
  return (
    <div className="rounded-2xl bg-white border border-emerald-100 overflow-hidden flex flex-col">
      <div className="relative aspect-[4/5] bg-emerald-50">
        <img src={item.images[img]} alt={item.name} className="w-full h-full object-cover object-[center_72%]" loading="lazy" />
        {item.badge && (
          <span className="absolute top-2 left-2 rounded-full bg-red-600 text-white text-xs font-black px-2.5 py-1">{item.badge}</span>
        )}
        {item.images.length > 1 && (
          <div className="absolute bottom-2 inset-x-0 flex justify-center gap-1.5">
            {item.images.map((_, i) => (
              <button
                key={i}
                aria-label={`Ảnh ${i + 1}`}
                onClick={() => setImg(i)}
                className={`h-2 w-2 rounded-full ${i === img ? "bg-white" : "bg-white/50"}`}
              />
            ))}
          </div>
        )}
      </div>
      <div className="p-3 flex flex-col flex-1">
        <h3 className="font-black text-gray-900 leading-snug">{item.name}</h3>
        <p className="text-[13px] text-gray-600 mt-0.5">{item.spec}</p>
        <p className="mt-2 font-black text-lg text-red-600">{item.price ? formatVnd(item.price) : "Báo giá khi tư vấn"}</p>
        <ul className="mt-1 space-y-0.5 text-[13px] text-gray-700 flex-1">
          {item.points.map((p) => (
            <li key={p}>✓ {p}</li>
          ))}
        </ul>
        <button onClick={onAsk} className="mt-3 w-full rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold py-2.5">
          Nhận tư vấn
        </button>
      </div>
    </div>
  )
}

function ConsultForm({ item, onClose }: { item: CheItem | null; onClose: () => void }) {
  const [name, setName] = useState("")
  const [phone, setPhone] = useState("")
  const [need, setNeed] = useState("")
  const [note, setNote] = useState("")
  const [state, setState] = useState<"idle" | "sending" | "done" | "error">("idle")
  const [err, setErr] = useState("")

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose()
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const p = phone.replace(/[\s.]/g, "")
    if (!PHONE_RE.test(p)) {
      setErr("Số điện thoại chưa đúng")
      return
    }
    setErr("")
    setState("sending")
    try {
      const utm = getUtmFromCookie() as Record<string, any>
      const r = await fetch(`${BACKEND}/store/tu-van`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-publishable-api-key": PUB_KEY },
        body: JSON.stringify({
          name,
          phone: p,
          product_id: item?.id ?? "",
          product_name: item?.name ?? "Chưa chọn sản phẩm",
          price: item?.price ?? 0,
          need,
          note,
          page: "che-thai-nguyen",
          ...utm,
        }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || j?.ok === false) throw new Error(j?.error || "send failed")
      setState("done")
      ;(window as any).fbq?.("track", "Lead", { content_name: item?.name ?? "Trà Minh Phương" })
    } catch {
      setState("error")
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center" onClick={onClose}>
      <div className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl p-5 max-h-[92vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        {state === "done" ? (
          <div className="text-center py-6">
            <p className="text-2xl">🍵</p>
            <p className="mt-2 font-black text-lg text-gray-900">Đã nhận thông tin của bạn</p>
            <p className="mt-1 text-gray-600">Sale Trà Minh Phương sẽ gọi lại để tư vấn và gửi ảnh thật hộp quà.</p>
            <button onClick={onClose} className="mt-5 w-full rounded-xl bg-emerald-700 text-white font-bold py-3">Đóng</button>
          </div>
        ) : (
          <form onSubmit={submit}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-black text-lg text-gray-900">Nhận tư vấn chọn trà</p>
                {item && (
                  <p className="text-sm text-emerald-800 font-semibold mt-0.5">
                    {item.name}
                    {item.price ? ` · ${formatVnd(item.price)}` : ""}
                  </p>
                )}
              </div>
              <button type="button" onClick={onClose} aria-label="Đóng" className="text-gray-400 text-2xl leading-none">×</button>
            </div>

            <label className="block mt-4 text-sm font-semibold text-gray-700">Số điện thoại *</label>
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              inputMode="tel"
              autoComplete="tel"
              placeholder="VD: 0912 345 678"
              className="mt-1 w-full rounded-xl border border-gray-300 px-3 py-2.5 text-base focus:border-emerald-600 outline-none"
            />
            {err && <p className="text-red-600 text-sm mt-1">{err}</p>}

            <label className="block mt-3 text-sm font-semibold text-gray-700">Tên của bạn</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="name"
              placeholder="Anh/chị ..."
              className="mt-1 w-full rounded-xl border border-gray-300 px-3 py-2.5 text-base focus:border-emerald-600 outline-none"
            />

            <p className="mt-3 text-sm font-semibold text-gray-700">Bạn định mua để làm gì?</p>
            <div className="mt-1 flex flex-wrap gap-2">
              {NEEDS.map((n) => (
                <button
                  type="button"
                  key={n}
                  onClick={() => setNeed(need === n ? "" : n)}
                  className={`rounded-full px-3 py-1.5 text-sm border ${need === n ? "bg-emerald-700 border-emerald-700 text-white" : "border-gray-300 text-gray-700"}`}
                >
                  {n}
                </button>
              ))}
            </div>

            <label className="block mt-3 text-sm font-semibold text-gray-700">Ghi chú (không bắt buộc)</label>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              placeholder="VD: cần giao trước 25 tháng Chạp, giao 2 địa chỉ..."
              className="mt-1 w-full rounded-xl border border-gray-300 px-3 py-2 text-base focus:border-emerald-600 outline-none"
            />

            {state === "error" && <p className="text-red-600 text-sm mt-2">Gửi chưa được, bạn thử lại hoặc gọi 0967 993 609.</p>}
            <button
              disabled={state === "sending"}
              className="mt-4 w-full rounded-xl bg-red-600 disabled:opacity-60 text-white font-black py-3 text-base"
            >
              {state === "sending" ? "Đang gửi..." : "Gửi, sale gọi lại tư vấn"}
            </button>
            <p className="mt-2 text-[12px] text-gray-500 text-center">Chưa phải đặt hàng. Sale gọi tư vấn, bạn ưng mới chốt.</p>
          </form>
        )}
      </div>
    </div>
  )
}
