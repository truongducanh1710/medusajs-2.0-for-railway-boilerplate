// Rules for AI confirmation calls on phanviet.vn orders. Pure functions: no DB, no network.
import { parseLandingPackage } from "./sale-queue"

const MIN = 60_000
const DAY = 86_400_000
const VN = 7 * 3600_000

/** What the agent may report. Only `dong_y`, `hen` and the no-answer codes are not a hand-over by themselves. */
export const OUTCOMES = {
  dong_y: "Khách đồng ý nhận",
  hen: "Hẹn gọi",
  doi_don: "Khách muốn đổi đơn",
  huy: "Khách muốn hủy",
  khong_dat: "Khách báo không đặt",
  sai_so: "Sai số",
  gap_nguoi: "Khách cần gặp nhân viên",
  thieu_dia_chi: "Chưa lấy đủ địa chỉ",
  knm: "KNM",
  may_ban: "Máy bận",
  khong_ro: "Nghe máy nhưng chưa có kết quả",
} as const
export type Outcome = keyof typeof OUTCOMES
/** After these the AI may call the same order again; anything else goes to the sale. */
const RETRY = new Set<string>(["knm", "may_ban", "hen"])
export const NOTE_PREFIX = "AI ·"
/** First call right away, then +2h, +4h, at any hour of the day (shop decision 16/12/2026); from the 4th call on it needs Zalo, so a person takes over. */
export const MAX_AI_CALLS = 3
const RETRY_AFTER = [2 * 60 * MIN, 4 * 60 * MIN]
const MAX_WITH_CALLBACK = 5
const MAX_ERRORS = 2
const MAX_AGE = 3 * DAY
/** A due AI call this late means something is broken: the sale queue shows the order as usual again. */
export const LATE = 30 * MIN
/** Past this the planned moment is gone (server down, AI switched off): hand over instead of dialing. */
export const TOO_LATE = 2 * 60 * MIN

export type PastCall = { status: string; outcome: string | null; endedAt: number; callbackAt: number | null }
export type NextStep =
  | { state: "scheduled"; dueAt: number; attempt: number; reason: string }
  | { state: "handoff"; label: string }

/** What happens to an order after its AI calls so far: one more call at a given time, or the sale. */
export function nextStep(o: { createdAt: number; calls: PastCall[]; now: number }): NextStep {
  const done = o.calls.filter((c) => c.status === "xong").sort((a, b) => a.endedAt - b.endedAt)
  const last = done[done.length - 1]
  if (last && !RETRY.has(last.outcome ?? "")) {
    return { state: "handoff", label: OUTCOMES[last.outcome as Outcome] ?? OUTCOMES.khong_ro }
  }
  const errors = o.calls.filter((c) => c.status === "loi")
  if (errors.length >= MAX_ERRORS) return { state: "handoff", label: "Gọi lỗi 2 lần" }
  if (o.now - o.createdAt > MAX_AGE) return { state: "handoff", label: "Đơn quá 3 ngày" }
  const limit = last?.outcome === "hen" ? MAX_WITH_CALLBACK : MAX_AI_CALLS
  if (done.length >= limit) return { state: "handoff", label: `Không nghe máy ${done.length} lần` }
  const base = !last ? o.createdAt
    : last.callbackAt && last.callbackAt > last.endedAt ? last.callbackAt
    : last.endedAt + RETRY_AFTER[Math.min(done.length, RETRY_AFTER.length) - 1]
  const lastError = Math.max(0, ...errors.map((c) => c.endedAt))
  const dueAt = Math.max(base, lastError ? lastError + 5 * MIN : 0)
  const reason = lastError > (last?.endedAt ?? 0) ? "Gọi lỗi, thử lại"
    : !last ? "Đơn mới"
    : last.outcome === "hen" ? "Khách hẹn"
    : last.outcome === "may_ban" ? "Máy bận" : "Không nghe máy"
  return { state: "scheduled", dueAt, attempt: done.length + 1, reason }
}

/** "2026-12-17T14:00" in Vietnam time → ms. Null when unusable (past or > 7 days). */
export function parseVnTime(s: string, now: number): number | null {
  const m = String(s ?? "").trim().match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/)
  if (!m) return null
  const at = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - VN
  if (!(at > now) || at > now + 7 * DAY) return null
  return at
}

export function fmtVnTime(ms: number): string {
  const d = new Date(ms + VN)
  const p = (n: number) => String(n).padStart(2, "0")
  return `${p(d.getUTCHours())}:${p(d.getUTCMinutes())} ${d.getUTCDate()}/${d.getUTCMonth() + 1}`
}

const vnd = (n: number) => `${new Intl.NumberFormat("vi-VN").format(Math.round(n))} đồng`

export function missingAddress(o: any): string[] {
  const a = o?.shipping_address ?? {}
  const out: string[] = []
  if (!a.province_id && !a.new_province_id) out.push("tỉnh thành")
  if (!a.commune_id && !a.new_commune_id) out.push("phường xã")
  if (!String(a.address ?? "").trim()) out.push("số nhà hoặc thôn xóm")
  return out
}

/** Why the AI must leave this order to a person, or null when it may call. `o` is the live POS order. */
export function notForAi(o: any): string | null {
  if (!o) return "không thấy đơn trên POS"
  if (o.status !== 0) return "đơn không còn ở trạng thái Mới"
  if (!/^(0|84|\+84)[35789]\d{8}$/.test(String(o.bill_phone_number ?? "").replace(/[\s.-]/g, ""))) return "số điện thoại không phải di động Việt Nam"
  if (o.duplicated_phone) return "khách có đơn khác, cần người kiểm tra trùng"
  if (!(Number(o.cod) > 0)) return "đơn đã trả trước hoặc không thu tiền"
  if (!(o.items ?? []).length) return "đơn không có sản phẩm"
  // The customer picked one offer, the order holds another price: a person has to sort it out.
  const pkg = parseLandingPackage(o.note)
  if (pkg?.price && pkg.price !== Number(o.cod)) return "giá trên đơn khác gói khách chọn"
  return null
}

/** "KỆ ĐỰNG LỌ" is read out badly; names typed in capitals are spoken as a sentence. */
const spoken = (s: string) => (s === s.toUpperCase() ? s.charAt(0) + s.slice(1).toLowerCase() : s)
const nameCase = (s: string) => s.toLowerCase().replace(/(^|\s)(\S)/g, (_m, a, b) => a + b.toUpperCase())

/**
 * What the agent is told about this call — everything it may say comes from here.
 * `readAddress` = the address worked out from what the customer typed, when that succeeded (without a
 * house number its `detail` is empty and the agent asks for it).
 */
export function orderContext(o: any, attempt: number, readAddress: { text: string; detail: string } | null = null) {
  const items = (o.items ?? []) as any[]
  // Combos are split into several lines of the same product to keep prices whole — say the total.
  const say = (list: any[]) => {
    const qty = new Map<string, number>()
    for (const i of list) {
      const name = spoken(String(i.variation_info?.name ?? "").replace(/^🎁\s*/u, "").trim())
      qty.set(name, (qty.get(name) ?? 0) + Number(i.quantity))
    }
    return [...qty].map(([name, n]) => `${n} ${name}`).join(", ")
  }
  const paid = items.filter((i) => Number(i.variation_info?.retail_price) > 0)
  const gifts = items.filter((i) => !(Number(i.variation_info?.retail_price) > 0))
  const missing = readAddress ? (readAddress.detail ? [] : ["số nhà hoặc thôn xóm"]) : missingAddress(o)
  const who = nameCase(String(o.bill_full_name ?? "").trim())
  const a = o.shipping_address ?? {}
  // The form already ends the typed address with the province ("…, Thành phố Hà Nội"): say it once.
  const province = String(a.new_province_name ?? a.province_name ?? "").trim()
  const typed = String(a.address ?? "").split(",").map((x) => x.trim())
    .filter((x) => x && x.replace(/^(thành phố|tỉnh|tp\.?)\s+/i, "").toLowerCase() !== province.toLowerCase()).join(", ")
  const address = [typed, a.new_commune_name ?? a.commune_name ?? a.commnue_name, a.district_name, province]
    .map((x) => String(x ?? "").trim()).filter(Boolean).join(", ")
  return {
    loai_cuoc_goi: "Xác nhận đơn",
    muc_tieu: "Xác nhận khách có nhận đơn không, kiểm tra sản phẩm, số tiền, và có đủ địa chỉ giao hàng.",
    lan_goi_thu: attempt,
    don_hang: {
      ten_nguoi_nhan: who || "chưa rõ",
      san_pham: say(paid) || say(items),
      ...(gifts.length && paid.length ? { qua_tang_kem: say(gifts) } : {}),
      tong_tien_thu: `${vnd(Number(o.cod))}${Number(o.shipping_fee) > 0 && !o.is_free_shipping ? `, trong đó phí giao ${vnd(Number(o.shipping_fee))}` : ", đã gồm phí giao"}`,
      tien_doc: money(Number(o.cod)),
      dia_chi_hien_co: readAddress?.text ?? (address || "Chưa có"),
      dia_chi_con_thieu: missing.join(", ") || "không thiếu",
    },
    duoc_noi: "Được mở hàng kiểm tra trước khi trả tiền.",
    khong_duoc: "Không báo giá khác, không hứa quà tặng ngoài đơn, không hứa ngày giao chính xác.",
  }
}

const money = (n: number) => (n % 1000 ? vnd(n) : `${n / 1000} nghìn đồng`)

/** Firetell's limit for greeting_message. */
const GREETING_MAX = 250

/**
 * Said as soon as the customer picks up: product, total, address and one question, so nobody
 * waits. No "có phải số của …" first (shop decision 16/12). What does not fit is left out and
 * the agent reads it next (see "Các bước" in its instructions).
 */
export function greeting(ctx: any): string {
  const d = ctx.don_hang
  const hi = "Dạ em chào anh chị, em gọi từ Gia Dụng Phan Việt. "
  const order = `Mình ${ctx.lan_goi_thu > 1 ? "có" : "vừa"} đặt ${d.san_pham}, tổng thu ${d.tien_doc}`
  const ask = d.dia_chi_con_thieu === "không thiếu"
    ? `, giao về ${d.dia_chi_hien_co}. Em gửi đơn này cho mình nhé ạ?`
    : d.dia_chi_hien_co === "Chưa có"
      ? ". Anh chị cho em xin địa chỉ nhận hàng ạ?"
      : `. Địa chỉ mình ghi là ${d.dia_chi_hien_co}, còn thiếu ${d.dia_chi_con_thieu}, anh chị cho em xin thêm ạ?`
  const options = [hi + order + ask, hi + order + ". Thông tin vậy đúng chưa ạ?", hi + "Em xác nhận đơn hàng mình vừa đặt ạ."]
  return options.map((s) => s.replace(/[\r\n{}]+/g, " ")).find((s) => s.length <= GREETING_MAX)!
}

/** The order as the block that replaces {{DON_HANG}} in the agent's instructions. */
export function orderBlock(ctx: any, greeted = false): string {
  const d = ctx.don_hang
  // Customer text goes into the instructions: keep it on one line so it cannot pose as a new section.
  const line = (s: unknown) => String(s ?? "").replace(/[\r\n#{}]+/g, " ").trim().slice(0, 500)
  return [
    `- Loại cuộc gọi: ${line(ctx.loai_cuoc_goi)} (lần gọi thứ ${ctx.lan_goi_thu})`,
    `- Mục tiêu: ${line(ctx.muc_tieu)}`,
    `- Câu mở đầu (${greeted ? "khách đã nghe khi nhấc máy, không nói lại" : "nói NGAY khi nối máy, đúng nguyên văn"}): "${line(greeting(ctx))}"`,
    `- Người nhận: ${line(d.ten_nguoi_nhan)}`,
    `- Sản phẩm: ${line(d.san_pham)}`,
    ...(d.qua_tang_kem ? [`- Quà tặng kèm: ${line(d.qua_tang_kem)}`] : []),
    `- Tổng tiền thu: ${line(d.tong_tien_thu)}`,
    `- Địa chỉ giao: ${line(d.dia_chi_hien_co)}`,
    `- Địa chỉ còn thiếu: ${line(d.dia_chi_con_thieu)}`,
    `- Được nói: ${line(ctx.duoc_noi)}`,
    `- Không được: ${line(ctx.khong_duoc)}`,
  ].join("\n")
}

/** One POS note per call, in the format both queues already read ("Hẹn gọi HH:MM D/M"). */
export function buildNote(c: { outcome: string; callbackAt: number | null; detail?: string | null; addressText?: string | null; handoff: boolean }): string {
  const parts = [NOTE_PREFIX.replace(" ·", "")]
  parts.push(c.outcome === "hen" && c.callbackAt ? `Hẹn gọi ${fmtVnTime(c.callbackAt)}` : OUTCOMES[c.outcome as Outcome] ?? OUTCOMES.khong_ro)
  if (c.addressText) parts.push(`Địa chỉ: ${c.addressText}`)
  if (c.detail) parts.push(c.detail)
  if (c.handoff) parts.push(c.outcome === "dong_y" ? "Sale kiểm tra rồi chốt" : "Chuyển sale")
  return parts.join(" · ")
}

/** What the line alone says about an ended call; `khong_ro` = somebody talked, read the transcript. */
export function finalOutcome(call: { status?: string; billsec?: number }): { outcome: Outcome | null } {
  if (call.status === "busy") return { outcome: "may_ban" }
  if (call.status === "failed") return { outcome: null }
  return { outcome: Number(call.billsec) > 0 ? "khong_ro" : "knm" }
}
