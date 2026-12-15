"use client"

import { useEffect, useRef, useState } from "react"
import { Noto_Serif } from "next/font/google"
import { BOXES, BULK, DAILY, FAQ, GIFT, GIFT_END, GUARANTEES, IMG, MAIN_BOX, MILESTONES, NEEDS, ORDER_CUTOFF, SHIP_DAYS, TRIAL, formatVnd, type CheItem } from "../data"
import { getUtmFromCookie } from "@lib/utm"
import { generateEventId } from "@lib/pixel"

const serif = Noto_Serif({ subsets: ["vietnamese", "latin"], weight: ["600", "700"], display: "swap" })

const BACKEND = process.env.NEXT_PUBLIC_MEDUSA_BACKEND_URL || "https://api.phanviet.vn"
const PUB_KEY = process.env.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY || ""
const PHONE_RE = /^(0|\+84)[0-9]{8,9}$/
const MESSENGER = "https://m.me/1465853889953173"
/** Fallback when the pixel holder product (admin: "Trà Minh Phương", handle tra-minh-phuong) can't be read. */
const TMP_PIXEL_FALLBACK = "2280195902545453"
const cookie = (k: string) => (typeof document === "undefined" ? "" : document.cookie.split("; ").find((c) => c.startsWith(k + "="))?.split("=")[1] ?? "")

/** Adds the tea pixel (ID from the pixel holder product's metadata) next to the store pixel the layout loads. */
function useTeaPixel() {
  useEffect(() => {
    let id = TMP_PIXEL_FALLBACK
    let ready = false
    let fetched = false
    const go = () => {
      if (!ready || !fetched || !id) return
      window.fbq?.("init", id)
      window.fbq?.("trackSingle", id, "PageView")
    }
    const onReady = () => { ready = true; go() }
    fetch(`${BACKEND}/store/tu-van?page=che-thai-nguyen`, { headers: { "x-publishable-api-key": PUB_KEY } })
      .then((r) => r.json())
      .then((j) => { if (j?.pixel_id) id = String(j.pixel_id) })
      .catch(() => {})
      .finally(() => { fetched = true; go() })
    if ((window as any).__fbqReady) onReady()
    else window.addEventListener("fbq:ready", onReady, { once: true })
    return () => window.removeEventListener("fbq:ready", onReady)
  }, [])
}

// Palette: deep moss green, antique gold, warm cream.
const C = { ink: "#0f2a1f", moss: "#163b2c", gold: "#c9a24a", goldLight: "#e8cf8a", cream: "#f7f1e3" }

/** <img> that walks its candidate list: Codex's luxury set first, the real photos as fallback. */
function Pic({ srcs, alt, className = "", eager = false }: { srcs: string[]; alt: string; className?: string; eager?: boolean }) {
  const [i, setI] = useState(0)
  const ref = useRef<HTMLImageElement>(null)
  // A server-rendered <img> can fail before hydration attaches onError: check it once mounted.
  useEffect(() => {
    const el = ref.current
    if (el && el.complete && el.naturalWidth === 0 && i < srcs.length - 1) setI(i + 1)
  }, [i, srcs.length])
  return (
    <img
      ref={ref}
      src={srcs[Math.min(i, srcs.length - 1)]}
      alt={alt}
      loading={eager ? "eager" : "lazy"}
      onError={() => i < srcs.length - 1 && setI(i + 1)}
      className={className}
    />
  )
}

function Kicker({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-center justify-center gap-3 text-[12px] font-bold tracking-[0.25em] uppercase" style={{ color: C.gold }}>
      <span className="h-px w-8" style={{ background: C.gold }} />
      {children}
      <span className="h-px w-8" style={{ background: C.gold }} />
    </p>
  )
}

function H2({ children, light = false }: { children: React.ReactNode; light?: boolean }) {
  return (
    <h2 className={`${serif.className} mt-2 text-center text-[26px] sm:text-4xl leading-tight`} style={{ color: light ? C.cream : C.ink }}>
      {children}
    </h2>
  )
}

function GoldButton({ onClick, children, full = false }: { onClick: () => void; children: React.ReactNode; full?: boolean }) {
  return (
    <button
      onClick={onClick}
      className={`${full ? "w-full" : ""} rounded-full px-7 py-3.5 font-black text-[15px] shadow-lg transition hover:brightness-105 active:scale-[0.98]`}
      style={{ background: `linear-gradient(180deg, ${C.goldLight}, ${C.gold})`, color: C.ink }}
    >
      {children}
    </button>
  )
}

/** Current time, ticking; null on the server and first client render so SSR and hydration agree. */
function useNow(everyMs = 1000) {
  const [now, setNow] = useState<number | null>(null)
  useEffect(() => {
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), everyMs)
    return () => clearInterval(t)
  }, [everyMs])
  return now
}

const VN = "Asia/Ho_Chi_Minh"
/** "d/m" in VN time, e.g. 5/2 (shift to UTC+7 then read UTC fields, independent of the viewer's zone). */
const dm = (ms: number) => {
  const d = new Date(ms + 7 * 3_600_000)
  return `${d.getUTCDate()}/${d.getUTCMonth() + 1}`
}
const DAY = 86_400_000

function splitLeft(ms: number) {
  const s = Math.floor(ms / 1000)
  return { d: Math.floor(s / 86400), h: Math.floor((s % 86400) / 3600), m: Math.floor((s % 3600) / 60), s: s % 60 }
}
const pad = (n: number) => String(n).padStart(2, "0")

/** Sticky bar: countdown to the last Tết order day. Hidden once the cutoff has passed. */
function CutoffBar() {
  const now = useNow()
  const end = new Date(ORDER_CUTOFF).getTime()
  if (now !== null && now >= end) return null
  const l = now === null ? null : splitLeft(end - now)
  return (
    <div className="sticky top-0 z-20 text-center px-3 py-2 text-[13px] sm:text-sm font-bold" style={{ background: "#9b2c1f", color: "#fff" }}>
      ⏳ Chốt đơn Tết {dm(end)} · còn{" "}
      <span className="tabular-nums" style={{ color: C.goldLight }}>
        {l ? `${l.d} ngày ${pad(l.h)}:${pad(l.m)}:${pad(l.s)}` : "--"}
      </span>
    </div>
  )
}

/** "Order today, expected delivery" line, computed from the visitor's day (VN time). */
function DeliveryEstimate({ light = true }: { light?: boolean }) {
  const now = useNow(60_000)
  if (now === null || now >= new Date(ORDER_CUTOFF).getTime()) return null
  const r = (a: number, b: number) => `${dm(now + a * DAY)}–${dm(now + b * DAY)}`
  return (
    <p className="text-[13px] sm:text-sm" style={{ color: light ? "#d9e4dc" : "#374151" }}>
      🚚 Đặt hôm nay ({dm(now)}), dự kiến nhận: <b style={{ color: light ? C.goldLight : C.moss }}>Hà Nội {r(SHIP_DAYS.hn[0], SHIP_DAYS.hn[1])}</b> · tỉnh khác {r(SHIP_DAYS.tinh[0], SHIP_DAYS.tinh[1])}
    </p>
  )
}

/** Timeline of real promo deadlines with live "còn X ngày" for each. */
function Milestones() {
  const now = useNow(60_000)
  return (
    <section className="max-w-5xl mx-auto px-5 pt-10">
      <Kicker>Các mốc cần nhớ</Kicker>
      <div className="mt-5 grid sm:grid-cols-3 gap-3">
        {MILESTONES.map((m, i) => {
          const end = new Date(m.end).getTime()
          const over = now !== null && now >= end
          const days = now === null ? null : Math.floor((end - now) / DAY)
          return (
            <div key={m.title} className="relative rounded-2xl p-4 border bg-white" style={{ borderColor: over ? "#e5e7eb" : C.gold, opacity: over ? 0.55 : 1 }}>
              <div className="flex items-center gap-3">
                <span className={`${serif.className} shrink-0 h-10 w-10 rounded-full flex items-center justify-center text-lg`} style={{ background: over ? "#e5e7eb" : C.moss, color: over ? "#6b7280" : C.goldLight }}>{i + 1}</span>
                <div className="min-w-0">
                  <p className="font-black text-[15px]" style={{ color: C.ink }}>{m.title}</p>
                  <p className="text-[12px] text-gray-600">{m.note}</p>
                </div>
              </div>
              <div className="mt-3 flex items-baseline justify-between">
                <span className="text-[13px] text-gray-600">Đến hết {new Date(end).toLocaleDateString("vi-VN", { timeZone: VN })}</span>
                <span className="text-[13px] font-black" style={{ color: over ? "#6b7280" : "#9b2c1f" }}>
                  {over ? "Đã kết thúc" : days === null ? "" : days < 1 ? "Hôm nay là ngày cuối" : `Còn ${days} ngày`}
                </span>
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}

export default function ChePage() {
  useTeaPixel()
  const [picked, setPicked] = useState<CheItem | null>(null)
  const [open, setOpen] = useState(false)
  const ask = (item: CheItem | null) => {
    setPicked(item)
    setOpen(true)
  }

  return (
    <div style={{ background: C.cream, color: C.ink }} className="pb-24 sm:pb-0">
      <CutoffBar />

      {/* HERO */}
      <section className="relative overflow-hidden" style={{ background: C.ink }}>
        <Pic srcs={IMG.heroWide} alt="Hộp quà Tết Trà Minh Phương" eager className="hidden sm:block absolute inset-0 w-full h-full object-cover opacity-90" />
        <div className="hidden sm:block absolute inset-0" style={{ background: `linear-gradient(90deg, ${C.ink} 30%, ${C.ink}cc 50%, transparent 80%)` }} />
        <div className="relative max-w-6xl mx-auto px-5 pt-8 pb-10 sm:py-24">
          <div className="sm:max-w-[520px] text-center sm:text-left">
            <p className="text-[12px] font-bold tracking-[0.3em] uppercase" style={{ color: C.gold }}>Trà Minh Phương · Đặc sản Thái Nguyên</p>
            <h1 className={`${serif.className} mt-3 text-[34px] sm:text-[54px] leading-[1.1]`} style={{ color: C.cream }}>
              Quà Tết trà Thái
              <br />
              <span style={{ color: C.goldLight }}>biếu là thấy trọn lòng</span>
            </h1>
            <p className="mt-4 text-[15px] sm:text-lg leading-relaxed" style={{ color: "#d9e4dc" }}>
              Trà sao ngay trong ngày tại xưởng Minh Phương. Hộp vàng lót lụa, 3 hộp nhỏ bên trong, xách đi biếu không cần gói thêm.
            </p>
          </div>
          <Pic srcs={IMG.hero} alt="Hộp quà Tết Trà Minh Phương mở nắp" eager className="sm:hidden mt-6 w-full aspect-[4/5] object-cover rounded-2xl shadow-2xl" />
          <div className="mt-6 sm:max-w-[520px] flex flex-col sm:flex-row items-center gap-3">
            <div className="text-center sm:text-left sm:mr-3">
              <p className="text-[13px]" style={{ color: C.goldLight }}>Hộp quà Tết 300g</p>
              <p className={`${serif.className} text-4xl`} style={{ color: C.cream }}>{formatVnd(MAIN_BOX.price)}</p>
            </div>
            <GoldButton onClick={() => ask(MAIN_BOX)}>Nhận tư vấn & ảnh thật</GoldButton>
          </div>
          <div className="mt-4 text-center sm:text-left">
            <DeliveryEstimate />
            <p className="mt-1 text-[13px]" style={{ color: "#b8c9bd" }}>Giao tận nơi, kiểm hàng rồi mới trả tiền</p>
          </div>
        </div>
      </section>

      {/* GUARANTEES STRIP */}
      <section style={{ background: C.moss }}>
        <div className="max-w-6xl mx-auto px-4 py-5 grid grid-cols-2 sm:grid-cols-5 gap-3">
          {GUARANTEES.map(([icon, t], i) => (
            <div key={t} className={`flex items-center gap-2 ${i === 4 ? "col-span-2 sm:col-span-1 justify-center sm:justify-start" : ""}`}>
              <span className="text-xl">{icon}</span>
              <span className="text-[13px] font-bold leading-tight" style={{ color: C.cream }}>{t}</span>
            </div>
          ))}
        </div>
      </section>

      <GiftPromo onAsk={() => ask(GIFT)} />
      <Milestones />

      {/* PAIN → ANSWER */}
      <section className="max-w-3xl mx-auto px-5 py-14">
        <Kicker>Đi biếu Tết</Kicker>
        <H2>Ai mua trà biếu cũng từng lo</H2>
        <div className="mt-8 grid gap-3">
          {[
            ["“Mua về pha nhạt, không mùi không vị”", "Mỗi bộ kèm gói 10g để bạn pha thử trước. Không hợp thì trả hộp chưa bóc trong 3 ngày."],
            ["“Ảnh trên mạng đẹp, nhận về khác hẳn”", "Nhân viên chụp ảnh thật đúng hộp của bạn trước khi giao; nhận hàng được mở kiểm."],
            ["“Hộp nhìn rẻ, đem biếu ngại”", "Hộp vàng nắp nam châm, lót lụa, kèm túi giấy. Hộp móp khi giao được đổi hộp mới."],
          ].map(([q, a]) => (
            <div key={q} className="rounded-2xl bg-white p-5 shadow-sm border" style={{ borderColor: "#eadfc4" }}>
              <p className={`${serif.className} text-lg`} style={{ color: C.moss }}>{q}</p>
              <p className="mt-1.5 text-[15px] text-gray-700 leading-relaxed">→ {a}</p>
            </div>
          ))}
        </div>
      </section>

      {/* MAIN PRODUCT */}
      <section className="bg-white">
        <div className="max-w-6xl mx-auto px-5 py-14 grid sm:grid-cols-2 gap-8 items-center">
          <div className="grid grid-cols-2 gap-3">
            <Pic srcs={IMG.benTrong} alt="Bên trong hộp quà: 3 hộp đỏ trên lụa vàng" className="col-span-2 w-full aspect-square object-cover rounded-2xl" />
            <Pic srcs={IMG.hopDong} alt="Hộp quà và túi giấy" className="w-full aspect-square object-cover rounded-2xl" />
            <Pic srcs={IMG.traKho} alt="Búp trà Thái Nguyên" className="w-full aspect-square object-cover rounded-2xl" />
          </div>
          <div>
            <p className="text-[12px] font-bold tracking-[0.25em] uppercase" style={{ color: C.gold }}>Mẫu bán chạy</p>
            <h3 className={`${serif.className} mt-2 text-3xl leading-tight`}>{MAIN_BOX.name}</h3>
            <p className={`${serif.className} mt-3 text-4xl`} style={{ color: "#9b2c1f" }}>{formatVnd(MAIN_BOX.price)}</p>
            <ul className="mt-5 space-y-3 text-[15px]">
              {[
                ["Hộp ngoài", "Màu vàng cứng cáp, nắp nam châm, lòng hộp lót lụa vàng"],
                ["Bên trong", "3 hộp đỏ “Trà Đặc Sản”, tổng 300g Trà Tôm Nõn Thái Nguyên"],
                ["Kèm theo", "Túi giấy để xách đi biếu + 1 gói 10g để pha thử"],
                ["Vị trà", "Nước xanh vàng, thơm cốm, chát nhẹ đầu lưỡi rồi ngọt hậu"],
                ["Biếu linh hoạt", "Biếu trọn một nhà, hoặc tách 3 hộp nhỏ cho 3 nơi"],
              ].map(([k, v]) => (
                <li key={k} className="flex gap-3">
                  <span className="shrink-0 w-28 font-bold" style={{ color: C.moss }}>{k}</span>
                  <span className="text-gray-700">{v}</span>
                </li>
              ))}
            </ul>
            <div className="mt-7">
              <GoldButton full onClick={() => ask(MAIN_BOX)}>Đặt hộp quà 349K</GoldButton>
            </div>
          </div>
        </div>
      </section>

      {/* REAL PHOTOS: the page is styled, so show unretouched shots to back the "ảnh thật" promise */}
      <section className="max-w-6xl mx-auto px-5 py-14">
        <Kicker>Không chỉnh sửa</Kicker>
        <H2>Ảnh thật hộp quà &amp; túi trà</H2>
        <p className="mt-3 text-center text-[15px] text-gray-700 max-w-2xl mx-auto">
          Ảnh chụp bằng điện thoại, không qua chỉnh sửa. Khi tư vấn, nhân viên chụp đúng hộp sẽ giao cho bạn xem trước.
        </p>
        <div className="mt-8 grid grid-cols-2 gap-3 sm:gap-5 max-w-2xl mx-auto">
          {[
            ["/che/set4-mo.jpg", "Hộp quà 349K mở nắp: 3 hộp đỏ trên lụa vàng"],
            ["/che/tui-minh-phuong.jpg", "Túi trà Minh Phương hút chân không"],
          ].map(([src, cap]) => (
            <figure key={src}>
              <img src={src} alt={cap} loading="lazy" className="w-full aspect-[9/16] object-cover rounded-xl border" style={{ borderColor: "#eadfc4" }} />
              <figcaption className="mt-1.5 text-center text-[12px] sm:text-[13px] text-gray-600">{cap}</figcaption>
            </figure>
          ))}
        </div>
      </section>

      {/* TRIAL */}
      <section className="relative overflow-hidden" style={{ background: C.ink }}>
        <div className="max-w-6xl mx-auto px-5 py-14 grid sm:grid-cols-2 gap-8 items-center">
          <div className="order-2 sm:order-1">
            <p className="text-[12px] font-bold tracking-[0.25em] uppercase" style={{ color: C.gold }}>Nếm trước · biếu sau</p>
            <h3 className={`${serif.className} mt-2 text-3xl sm:text-4xl leading-tight`} style={{ color: C.cream }}>
              Chưa chắc vị? Nếm thử 3 loại chỉ {formatVnd(TRIAL.price)}
            </h3>
            <div className="mt-5 grid grid-cols-3 gap-2">
              {["Trà Búp", "Trà Móc Câu", "Trà Tôm Nõn"].map((v, i) => (
                <div key={v} className="rounded-xl py-3 text-center border" style={{ borderColor: `${C.gold}66`, background: "#ffffff0d" }}>
                  <p className="text-[11px]" style={{ color: C.goldLight }}>Vị {i + 1}</p>
                  <p className="font-bold text-[14px]" style={{ color: C.cream }}>{v}</p>
                  <p className="text-[11px]" style={{ color: "#b8c9bd" }}>10g</p>
                </div>
              ))}
            </div>
            <ul className="mt-5 space-y-2 text-[15px]" style={{ color: "#d9e4dc" }}>
              <li>✦ 39K đã gồm ship, nhận hàng mới trả tiền</li>
              <li>✦ Pha lần lượt 3 vị, thấy rõ khác nhau từ búp thường tới Tôm Nõn</li>
              <li>✦ Ưng thì đặt hộp quà, <b style={{ color: C.goldLight }}>trừ lại đủ 39K</b> (đến 25/1/2027)</li>
            </ul>
            <div className="mt-7">
              <GoldButton onClick={() => ask(TRIAL)}>Đăng ký nếm thử 39K</GoldButton>
            </div>
          </div>
          <Pic srcs={IMG.nemThu} alt="Gói nếm thử 3 vị trà" className="order-1 sm:order-2 w-full aspect-square object-cover rounded-2xl shadow-2xl" />
        </div>
      </section>

      {/* GUARANTEES DETAIL */}
      <section className="max-w-6xl mx-auto px-5 py-14">
        <Kicker>Cam kết của shop</Kicker>
        <H2>5 điều để bạn yên tâm đặt</H2>
        <div className="mt-8 grid sm:grid-cols-5 gap-3">
          {GUARANTEES.map(([icon, t, d]) => (
            <div key={t} className="rounded-2xl bg-white p-5 text-center shadow-sm border" style={{ borderColor: "#eadfc4" }}>
              <div className="mx-auto h-12 w-12 rounded-full flex items-center justify-center text-2xl" style={{ background: C.cream, border: `1px solid ${C.gold}` }}>{icon}</div>
              <p className="mt-3 font-black text-[15px]" style={{ color: C.moss }}>{t}</p>
              <p className="mt-1 text-[13px] text-gray-600 leading-relaxed">{d}</p>
            </div>
          ))}
        </div>
      </section>

      {/* PICK BY RECIPIENT */}
      <section className="bg-white">
        <div className="max-w-6xl mx-auto px-5 py-14">
          <Kicker>Chọn quà</Kicker>
          <H2>Biếu ai, chọn hộp nào?</H2>
          <div className="mt-8 grid sm:grid-cols-3 gap-5">
            {BOXES.map((b) => (
              <div key={b.id} className="rounded-2xl overflow-hidden border flex flex-col" style={{ borderColor: "#eadfc4" }}>
                <div className="relative">
                  <Pic srcs={b.images} alt={b.name} className="w-full aspect-[4/3] object-cover" />
                  {b.badge && <span className="absolute top-3 left-3 rounded-full px-3 py-1 text-xs font-black" style={{ background: C.gold, color: C.ink }}>{b.badge}</span>}
                </div>
                <div className="p-5 flex flex-col flex-1">
                  <p className="text-[13px] font-bold" style={{ color: C.gold }}>{b.forWho}</p>
                  <h3 className={`${serif.className} mt-1 text-xl leading-snug`}>{b.name}</h3>
                  <p className="mt-1 text-[13px] text-gray-600">{b.spec}</p>
                  <ul className="mt-2 space-y-1 text-[13px] text-gray-700 flex-1">
                    {b.points.map((p) => <li key={p}>✓ {p}</li>)}
                  </ul>
                  <p className={`${serif.className} mt-3 text-2xl`} style={{ color: "#9b2c1f" }}>{formatVnd(b.price)}</p>
                  <button onClick={() => ask(b)} className="mt-3 w-full rounded-full py-3 font-bold text-white" style={{ background: C.moss }}>
                    Nhận tư vấn mẫu này
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* BULK */}
      <section className="max-w-6xl mx-auto px-5 py-14">
        <Kicker>Biếu nhiều nhà</Kicker>
        <H2>Nhà nội, nhà ngoại, bác trưởng… một lần là xong</H2>
        <p className="mt-3 text-center text-[15px] text-gray-700 max-w-2xl mx-auto">
          Đặt cùng một mẫu cho tất cả, các suất đồng đều, không nhà nào hơn nhà nào. Nhà quan trọng nhất thì nâng lên hộp cao cấp.
        </p>
        <Pic srcs={IMG.bieuNhieu} alt="Nhiều hộp quà xếp đều" className="mt-8 w-full aspect-[16/9] object-cover rounded-2xl" />
        <div className="mt-5 grid sm:grid-cols-2 gap-4">
          {BULK.map((b) => (
            <div key={b.id} className="rounded-2xl bg-white p-5 border" style={{ borderColor: "#eadfc4" }}>
              <h3 className={`${serif.className} text-xl`}>{b.name}</h3>
              <p className="mt-1 text-[14px] text-gray-600">{b.spec}</p>
              <ul className="mt-2 space-y-1 text-[14px] text-gray-700">{b.points.map((p) => <li key={p}>✓ {p}</li>)}</ul>
              <button onClick={() => ask(b)} className="mt-4 w-full rounded-full py-3 font-bold text-white" style={{ background: C.moss }}>
                Nhận báo giá số lượng
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* ORIGIN */}
      <section className="relative overflow-hidden" style={{ background: C.ink }}>
        <Pic srcs={IMG.doiChe} alt="Đồi chè Thái Nguyên" className="absolute inset-0 w-full h-full object-cover opacity-30" />
        <div className="relative max-w-6xl mx-auto px-5 py-16">
          <Kicker>Nguồn gốc</Kicker>
          <H2 light>Từ đồi chè tới hộp quà</H2>
          <div className="mt-10 grid grid-cols-2 sm:grid-cols-4 gap-4">
            {[
              ["01", "Hái búp", "Chè hái về xưởng Minh Phương, Thái Nguyên."],
              ["02", "Sao trong ngày", "Sao ngay trong ngày để giữ hương cốm."],
              ["03", "Vò & ra mẻ", "Vò cho búp xoăn, rải nguội rồi mới đóng túi."],
              ["04", "Đóng hộp quà", "Chia 3 hộp đỏ, xếp trên lụa vàng."],
            ].map(([n, t, d]) => (
              <div key={n} className="rounded-2xl p-5 border" style={{ borderColor: `${C.gold}55`, background: "#0f2a1fcc" }}>
                <p className={`${serif.className} text-3xl`} style={{ color: C.gold }}>{n}</p>
                <p className="mt-2 font-bold" style={{ color: C.cream }}>{t}</p>
                <p className="mt-1 text-[13px]" style={{ color: "#b8c9bd" }}>{d}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* BREWING */}
      <section className="bg-white">
        <div className="max-w-6xl mx-auto px-5 py-14 grid sm:grid-cols-2 gap-8 items-center">
          <Pic srcs={IMG.nuocTra} alt="Chén trà Thái nước xanh vàng" className="w-full aspect-[4/5] object-cover rounded-2xl" />
          <div>
            <p className="text-[12px] font-bold tracking-[0.25em] uppercase" style={{ color: C.gold }}>Pha cho ngon</p>
            <h3 className={`${serif.className} mt-2 text-3xl leading-tight`}>4 bước pha ấm trà Thái</h3>
            <ol className="mt-6 space-y-4">
              {[
                "Tráng ấm chén bằng nước sôi cho nóng đều.",
                "Cho 5–7g trà, tráng nhanh một lượt rồi đổ bỏ.",
                "Chế nước khoảng 80–85°C (nước sôi để nguội 2–3 phút).",
                "Hãm 1–2 phút rồi rót: nước xanh vàng, thơm cốm, hậu ngọt.",
              ].map((s, i) => (
                <li key={s} className="flex gap-4">
                  <span className={`${serif.className} shrink-0 h-9 w-9 rounded-full flex items-center justify-center`} style={{ background: C.moss, color: C.goldLight }}>{i + 1}</span>
                  <span className="pt-1.5 text-[15px] text-gray-700">{s}</span>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>

      {/* GIFT MOMENT + DAILY TEA */}
      <section className="max-w-6xl mx-auto px-5 py-14 grid sm:grid-cols-2 gap-6">
        <div className="rounded-2xl overflow-hidden relative" style={{ background: C.ink }}>
          <Pic srcs={IMG.bieuTang} alt="Trao hộp quà Tết" className="w-full aspect-[4/5] object-cover opacity-80" />
          <div className="absolute inset-x-0 bottom-0 p-6" style={{ background: `linear-gradient(0deg, ${C.ink}, transparent)` }}>
            <p className={`${serif.className} text-2xl`} style={{ color: C.cream }}>Không về quê được?</p>
            <p className="mt-1 text-[14px]" style={{ color: "#d9e4dc" }}>Shop giao thẳng tới nhà bố mẹ. Bạn chỉ cần gửi tên, số điện thoại, địa chỉ người nhận.</p>
            <button onClick={() => ask(MAIN_BOX)} className="mt-4 rounded-full px-5 py-2.5 font-bold text-[14px]" style={{ background: C.gold, color: C.ink }}>Gửi quà về quê</button>
          </div>
        </div>
        <div className="rounded-2xl bg-white border p-6 flex flex-col" style={{ borderColor: "#eadfc4" }}>
          <Pic srcs={DAILY.images} alt={DAILY.name} className="w-full aspect-[4/3] object-cover object-top rounded-xl" />
          <h3 className={`${serif.className} mt-4 text-2xl`}>{DAILY.name}</h3>
          <p className="mt-1 text-[14px] text-gray-600 flex-1">{DAILY.spec}. Sale tư vấn loại hợp khẩu vị, uống hằng ngày hay tiếp khách.</p>
          <button onClick={() => ask(DAILY)} className="mt-4 w-full rounded-full py-3 font-bold text-white" style={{ background: C.moss }}>Hỏi giá trà uống</button>
        </div>
      </section>

      {/* FAQ */}
      <section className="bg-white">
        <div className="max-w-3xl mx-auto px-5 py-14">
          <Kicker>Hỏi đáp</Kicker>
          <H2>Câu anh chị hay hỏi</H2>
          <div className="mt-8 divide-y" style={{ borderColor: "#eadfc4" }}>
            {FAQ.map(([q, a]) => (
              <details key={q} className="group py-4">
                <summary className="cursor-pointer list-none flex justify-between gap-4 font-bold text-[16px]" style={{ color: C.moss }}>
                  {q}
                  <span className="shrink-0 transition group-open:rotate-45" style={{ color: C.gold }}>＋</span>
                </summary>
                <p className="mt-2 text-[15px] text-gray-700 leading-relaxed">{a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* FINAL CTA */}
      <section style={{ background: C.ink }}>
        <div className="max-w-2xl mx-auto px-5 py-16 text-center">
          <Kicker>Đặt sớm cho kịp Tết</Kicker>
          <H2 light>Để lại số, nhân viên gọi tư vấn & gửi ảnh thật hộp quà</H2>
          <p className="mt-3 text-[15px]" style={{ color: "#d9e4dc" }}>Chưa phải đặt hàng. Bạn ưng mới chốt. Nhận đơn đến 5/2/2027.</p>
          <div className="mt-7 flex flex-col sm:flex-row gap-3 justify-center">
            <GoldButton onClick={() => ask(null)}>Nhận tư vấn chọn quà</GoldButton>
            <a href={MESSENGER} target="_blank" rel="noopener" className="rounded-full px-7 py-3.5 font-bold text-[15px] border" style={{ borderColor: C.gold, color: C.goldLight }}>
              Nhắn Messenger
            </a>
          </div>
          <p className="mt-10 text-[12px]" style={{ color: "#8da394" }}>Trà Minh Phương · Quà biếu Thái Nguyên · phân phối bởi Phan Việt</p>
        </div>
      </section>

      {/* STICKY MOBILE BAR */}
      <div className="fixed bottom-0 inset-x-0 z-30 p-3 sm:hidden grid grid-cols-[1fr_2fr] gap-2" style={{ background: `${C.ink}f2` }}>
        <a href={MESSENGER} target="_blank" rel="noopener" className="rounded-full py-3 text-center font-bold text-[14px] border" style={{ borderColor: C.gold, color: C.goldLight }}>
          Messenger
        </a>
        <GoldButton full onClick={() => ask(null)}>Nhận tư vấn & ảnh thật</GoldButton>
      </div>

      {open && <ConsultForm item={picked} onClose={() => setOpen(false)} />}
    </div>
  )
}

/** Gift block with a live countdown to GIFT_END; renders nothing once the promo is over. */
function GiftPromo({ onAsk }: { onAsk: () => void }) {
  const end = new Date(GIFT_END).getTime()
  const [left, setLeft] = useState<number | null>(null) // null until mounted: avoids SSR/client clock mismatch
  useEffect(() => {
    const tick = () => setLeft(Math.max(0, end - Date.now()))
    tick()
    const t = setInterval(tick, 1000)
    return () => clearInterval(t)
  }, [end])
  if (left === 0) return null
  const s = Math.floor((left ?? 0) / 1000)
  const parts: [number, string][] = [
    [Math.floor(s / 86400), "Ngày"],
    [Math.floor((s % 86400) / 3600), "Giờ"],
    [Math.floor((s % 3600) / 60), "Phút"],
    [s % 60, "Giây"],
  ]
  return (
    <section className="max-w-5xl mx-auto px-5 pt-12">
      <div className="rounded-3xl overflow-hidden grid sm:grid-cols-2 shadow-xl border-2" style={{ borderColor: C.gold, background: "#fff" }}>
        <Pic srcs={["/che/lp/qua-bo-am.jpg", "/che/qua-bo-am.jpg"]} alt="Bộ ấm chén sứ trắng quà tặng" className="w-full h-full object-cover aspect-[4/3] sm:aspect-auto" />
        <div className="p-6 sm:p-8 text-center sm:text-left" style={{ background: C.ink }}>
          <p className="inline-block rounded-full px-3 py-1 text-[12px] font-black tracking-wider uppercase" style={{ background: "#9b2c1f", color: "#fff" }}>🎁 Chương trình quà tặng</p>
          <h2 className={`${serif.className} mt-3 text-[26px] sm:text-3xl leading-tight`} style={{ color: C.cream }}>
            Tặng bộ ấm chén sứ trắng
          </h2>
          <p className="mt-2 text-[15px]" style={{ color: "#d9e4dc" }}>Để lại số điện thoại, nhân viên gọi báo cách nhận quà.</p>
          <p className="mt-5 text-[12px] font-bold tracking-widest uppercase" style={{ color: C.goldLight }}>Chương trình kết thúc sau</p>
          <div className="mt-2 flex justify-center sm:justify-start gap-2">
            {parts.map(([v, l]) => (
              <div key={l} className="w-16 rounded-xl py-2 text-center" style={{ background: "#ffffff12", border: `1px solid ${C.gold}66` }}>
                <p className={`${serif.className} text-2xl tabular-nums`} style={{ color: C.cream }}>{left === null ? "--" : String(v).padStart(2, "0")}</p>
                <p className="text-[11px]" style={{ color: C.goldLight }}>{l}</p>
              </div>
            ))}
          </div>
          <div className="mt-6">
            <GoldButton onClick={onAsk}>Để lại số nhận quà</GoldButton>
          </div>
        </div>
      </div>
    </section>
  )
}

function ConsultForm({ item, onClose }: { item: CheItem | null; onClose: () => void }) {
  const [name, setName] = useState("")
  const [phone, setPhone] = useState("")
  const [need, setNeed] = useState(item?.id === "nem-thu" ? "Nếm thử 39K" : "")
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
      const eventId = generateEventId()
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
          event_id: eventId,
          fbp: cookie("_fbp"),
          fbc: cookie("_fbc"),
          page_url: window.location.href,
          ...utm,
        }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || j?.ok === false) throw new Error(j?.error || "send failed")
      setState("done")
      ;(window as any).fbq?.("track", "Lead", { content_name: item?.name ?? "Trà Minh Phương", value: item?.price ?? 0, currency: "VND" }, { eventID: eventId })
    } catch {
      setState("error")
    }
  }

  const input = "mt-1 w-full rounded-xl border border-gray-300 px-3 py-2.5 text-base outline-none focus:border-[#163b2c]"

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center" onClick={onClose}>
      <div className="w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl p-5 max-h-[92vh] overflow-y-auto" style={{ background: C.cream }} onClick={(e) => e.stopPropagation()}>
        {state === "done" ? (
          <div className="text-center py-6">
            <p className="text-3xl">🍵</p>
            <p className={`${serif.className} mt-2 text-xl`} style={{ color: C.ink }}>Đã nhận thông tin của bạn</p>
            <p className="mt-1 text-gray-700">Nhân viên Trà Minh Phương sẽ gọi lại tư vấn và gửi ảnh thật hộp quà.</p>
            <button onClick={onClose} className="mt-5 w-full rounded-full py-3 font-bold text-white" style={{ background: C.moss }}>Đóng</button>
          </div>
        ) : (
          <form onSubmit={submit}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className={`${serif.className} text-xl`} style={{ color: C.ink }}>Nhận tư vấn chọn quà</p>
                {item && item.id !== "qua-bo-am" && (
                  <p className="text-sm font-semibold mt-0.5" style={{ color: C.moss }}>
                    {item.name}
                    {item.price ? ` · ${formatVnd(item.price)}` : ""}
                  </p>
                )}
              </div>
              <button type="button" onClick={onClose} aria-label="Đóng" className="text-gray-500 text-2xl leading-none">×</button>
            </div>
            {Date.now() < new Date(GIFT_END).getTime() && (
              <p className="mt-3 rounded-xl px-3 py-2 text-sm font-bold" style={{ background: "#fbeed0", color: "#7a4a0c" }}>
                🎁 Đang có chương trình mua chè tặng ấm
              </p>
            )}
            <div className="mt-2"><DeliveryEstimate light={false} /></div>

            <label className="block mt-4 text-sm font-semibold text-gray-700">Số điện thoại *</label>
            <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" autoComplete="tel" placeholder="VD: 0912 345 678" className={input} />
            {err && <p className="text-red-600 text-sm mt-1">{err}</p>}

            <label className="block mt-3 text-sm font-semibold text-gray-700">Tên của bạn</label>
            <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" placeholder="Anh/chị ..." className={input} />

            <p className="mt-3 text-sm font-semibold text-gray-700">Bạn cần gì?</p>
            <div className="mt-1 flex flex-wrap gap-2">
              {NEEDS.map((n) => (
                <button
                  type="button"
                  key={n}
                  onClick={() => setNeed(need === n ? "" : n)}
                  className="rounded-full px-3 py-1.5 text-sm border"
                  style={need === n ? { background: C.moss, borderColor: C.moss, color: "#fff" } : { borderColor: "#c9c2b0", color: "#374151" }}
                >
                  {n}
                </button>
              ))}
            </div>

            <label className="block mt-3 text-sm font-semibold text-gray-700">Ghi chú (không bắt buộc)</label>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="VD: gửi về quê cho bố ở Nam Định, cần trước 25 tháng Chạp..." className={input} />

            {state === "error" && <p className="text-red-600 text-sm mt-2">Gửi chưa được, bạn thử lại hoặc nhắn Messenger cho shop.</p>}
            <button disabled={state === "sending"} className="mt-4 w-full rounded-full py-3.5 font-black text-base disabled:opacity-60" style={{ background: `linear-gradient(180deg, ${C.goldLight}, ${C.gold})`, color: C.ink }}>
              {state === "sending" ? "Đang gửi..." : "Gửi, nhân viên gọi lại tư vấn"}
            </button>
            <p className="mt-2 text-[12px] text-gray-500 text-center">Chưa phải đặt hàng. Nhân viên gọi tư vấn, bạn ưng mới chốt.</p>
          </form>
        )}
      </div>
    </div>
  )
}
