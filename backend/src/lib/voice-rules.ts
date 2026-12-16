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
/** Once the customer said one of these, a later "đồng ý" in the same call must not confirm the order. */
const BLOCKS_CONFIRM = new Set<string>(["doi_don", "huy", "khong_dat", "sai_so", "gap_nguoi"])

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

/** Returns an instruction for the agent when the outcome cannot be accepted, or null. */
export function refuseOutcome(next: Outcome, prev: string | null, missing: string[], addressPending: boolean): string | null {
  if (next !== "dong_y") return null
  if (prev && BLOCKS_CONFIRM.has(prev)) {
    return "Khách đã yêu cầu thay đổi hoặc không nhận nên không được chốt. Nói em đã ghi nhận, nhân viên sẽ gọi lại, rồi chào và gọi end_call."
  }
  if (addressPending) return "Địa chỉ mới chưa lưu. Đọc lại cho khách, khách nói đúng thì gọi luu_dia_chi rồi mới chốt."
  if (missing.length) return `Chưa chốt được vì còn thiếu: ${missing.join(", ")}. Hỏi khách rồi kiểm tra và lưu địa chỉ. Không lấy được thì ghi ket_qua là thieu_dia_chi.`
  return null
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

/** What the agent is told about this call — everything it may say comes from here. */
export function orderContext(o: any, attempt: number) {
  const items = (o.items ?? []) as any[]
  // Combos are split into several lines of the same product to keep prices whole — say the total.
  const say = (list: any[]) => {
    const qty = new Map<string, number>()
    for (const i of list) {
      const name = String(i.variation_info?.name ?? "").replace(/^🎁\s*/u, "").trim()
      qty.set(name, (qty.get(name) ?? 0) + Number(i.quantity))
    }
    return [...qty].map(([name, n]) => `${n} ${name}`).join(", ")
  }
  const paid = items.filter((i) => Number(i.variation_info?.retail_price) > 0)
  const gifts = items.filter((i) => !(Number(i.variation_info?.retail_price) > 0))
  const missing = missingAddress(o)
  const a = o.shipping_address ?? {}
  const address = [a.address, a.new_commune_name ?? a.commune_name ?? a.commnue_name, a.district_name, a.new_province_name ?? a.province_name]
    .map((x) => String(x ?? "").trim()).filter(Boolean).join(", ")
  return {
    loai_cuoc_goi: "Xác nhận đơn",
    muc_tieu: "Xác nhận khách có nhận đơn không, kiểm tra sản phẩm, số tiền, và có đủ địa chỉ giao hàng.",
    lan_goi_thu: attempt,
    // Given word for word: left to itself the agent guessed "anh" from the name (test call 16/12).
    cau_noi_tiep_theo: String(o.bill_full_name ?? "").trim()
      ? `Dạ có phải em đang gọi cho ${String(o.bill_full_name).trim()} không ạ?`
      : "Dạ có phải mình vừa đặt hàng trên web Phan Việt không ạ?",
    don_hang: {
      ten_nguoi_nhan: String(o.bill_full_name ?? "").trim() || "chưa rõ",
      san_pham: say(paid) || say(items),
      ...(gifts.length && paid.length ? { qua_tang_kem: say(gifts) } : {}),
      tong_tien_thu: `${vnd(Number(o.cod))}${Number(o.shipping_fee) > 0 && !o.is_free_shipping ? `, trong đó phí giao ${vnd(Number(o.shipping_fee))}` : ", đã gồm phí giao"}`,
      dia_chi_hien_co: address || "Chưa có",
      dia_chi_con_thieu: missing.join(", ") || "không thiếu",
    },
    duoc_noi: "Được mở hàng kiểm tra trước khi trả tiền.",
    khong_duoc: "Không báo giá khác, không hứa quà tặng ngoài đơn, không hứa ngày giao chính xác.",
  }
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

/** Outcome of an ended call: what the agent reported, else what the line says. */
export function finalOutcome(reported: string | null, call: { status?: string; billsec?: number }): { status: "xong" | "loi"; outcome: string | null } {
  if (reported) return { status: "xong", outcome: reported }
  if (call.status === "busy") return { status: "xong", outcome: "may_ban" }
  if (call.status === "failed") return { status: "loi", outcome: null }
  if (!(Number(call.billsec) > 0)) return { status: "xong", outcome: "knm" }
  return { status: "xong", outcome: "khong_ro" }
}
export const handsOff = (outcome: string) => !RETRY.has(outcome)
