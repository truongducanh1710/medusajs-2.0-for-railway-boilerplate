// constants.ts pulls in env assertions that jest cannot resolve; these rules need none of it.
jest.mock("../constants", () => ({}))

import { aiState, buildNote, finalOutcome, notForAi, orderContext, parseVnTime, refuseOutcome, type PastCall } from "../voice-rules"
import { parseCallbackAt } from "../sale-queue"

const at = (s: string) => Date.parse(`${s}:00+07:00`)
const created = at("2026-12-16T09:00")
const call = (outcome: string | null, ended: string, extra: Partial<PastCall> = {}): PastCall => ({ status: outcome ? "xong" : "loi", outcome, endedAt: at(ended), callbackAt: null, ...extra })
const st = (calls: PastCall[], now: string, human: number | null = null) => aiState({ createdAt: created, humanTouchedAt: human, calls, now: at(now) })

describe("aiState", () => {
  it("follows the sale cadence, then hands over", () => {
    expect(st([], "2026-12-16T09:00")).toEqual({ state: "scheduled", attempt: 1, dueAt: created })
    expect(aiState({ createdAt: at("2026-12-16T23:30"), humanTouchedAt: null, calls: [], now: at("2026-12-16T23:31") })).toMatchObject({ dueAt: at("2026-12-16T23:30") })
    expect(st([call("knm", "2026-12-16T09:20")], "2026-12-16T10:00")).toMatchObject({ attempt: 2, dueAt: at("2026-12-16T11:20") })
    expect(st([call("knm", "2026-12-16T09:20"), call("may_ban", "2026-12-16T18:00")], "2026-12-16T19:00")).toMatchObject({ attempt: 3, dueAt: at("2026-12-16T22:00") })
    expect(st([call("knm", "2026-12-16T09:20"), call("knm", "2026-12-16T11:20"), call("knm", "2026-12-16T15:20")], "2026-12-16T16:00")).toMatchObject({ state: "handoff" })
  })
  it("leaves the order alone once a person touched it, the AI finished, or a call is running", () => {
    expect(st([], "2026-12-16T09:20", at("2026-12-16T09:10")).state).toBe("none")
    expect(st([call("dong_y", "2026-12-16T09:20")], "2026-12-16T12:00")).toMatchObject({ state: "handoff", label: "Khách đồng ý nhận" })
    expect(st([call(null, "2026-12-16T09:20", { status: "dang_goi" })], "2026-12-16T09:21").state).toBe("calling")
    expect(st([], "2026-12-20T09:00").state).toBe("none")
  })
  it("keeps a promised time and backs off after errors", () => {
    const hen = call("hen", "2026-12-16T09:20", { callbackAt: at("2026-12-16T14:00") })
    expect(st([hen], "2026-12-16T10:00")).toMatchObject({ dueAt: at("2026-12-16T14:00") })
    expect(st([call(null, "2026-12-16T09:20")], "2026-12-16T09:21")).toMatchObject({ attempt: 1, dueAt: at("2026-12-16T09:25") })
    expect(st([call(null, "2026-12-16T09:20"), call(null, "2026-12-16T09:25")], "2026-12-16T09:30").state).toBe("none")
  })
})

it("never confirms after a change request, without an address, or with an unsaved one", () => {
  expect(refuseOutcome("dong_y", "doi_don", [], false)).toContain("không được chốt")
  expect(refuseOutcome("dong_y", null, ["phường xã"], false)).toContain("phường xã")
  expect(refuseOutcome("dong_y", null, [], true)).toContain("luu_dia_chi")
  expect(refuseOutcome("dong_y", null, [], false)).toBeNull()
  expect(refuseOutcome("huy", "dong_y", ["phường xã"], true)).toBeNull()
})

it("accepts any future callback time within a week", () => {
  const now = at("2026-12-16T10:00")
  expect(parseVnTime("2026-12-17T14:00", now)).toBe(at("2026-12-17T14:00"))
  expect(parseVnTime("2026-12-16T22:30", now)).toBe(at("2026-12-16T22:30"))
  for (const bad of ["2026-12-16T09:00", "2026-12-30T10:00", "chiều mai", ""]) expect(parseVnTime(bad, now)).toBeNull()
})

it("writes a note both queues can read", () => {
  const cb = at("2026-12-17T14:00")
  const note = buildNote({ outcome: "hen", callbackAt: cb, handoff: false })
  expect(note).toBe("AI · Hẹn gọi 14:00 17/12")
  expect(parseCallbackAt(note, at("2026-12-16T10:00"))).toBe(cb)
  expect(buildNote({ outcome: "doi_don", callbackAt: null, detail: "Khách muốn 5 cái", handoff: true })).toBe("AI · Khách muốn đổi đơn · Khách muốn 5 cái · Chuyển sale")
})

it("reads the line result when the agent reported nothing", () => {
  expect(finalOutcome(null, { status: "missed", billsec: 0 })).toEqual({ status: "xong", outcome: "knm" })
  expect(finalOutcome(null, { status: "busy" }).outcome).toBe("may_ban")
  expect(finalOutcome(null, { status: "failed" }).status).toBe("loi")
  expect(finalOutcome(null, { status: "completed", billsec: 12 }).outcome).toBe("khong_ro")
  expect(finalOutcome("doi_don", { status: "completed", billsec: 12 }).outcome).toBe("doi_don")
})

it("screens orders and tells the agent only what the order holds", () => {
  const o = {
    status: 0, bill_phone_number: "0901234567", bill_full_name: "Lan", cod: 429000, duplicated_phone: false,
    items: [{ quantity: 1, variation_info: { name: "Chổi", retail_price: 200000 } }, { quantity: 2, variation_info: { name: "Chổi", retail_price: 114500 } }, { quantity: 2, variation_info: { name: "🎁 Khăn", retail_price: 0 } }],
    shipping_address: { address: "thôn 3", province_id: "84_VN1", province_name: "Hà Nội" },
  }
  expect(notForAi(o)).toBeNull()
  for (const bad of [{ status: 1 }, { bill_phone_number: "0241234567" }, { duplicated_phone: true }, { cod: 0 }, { items: [] }]) expect(notForAi({ ...o, ...bad })).toBeTruthy()
  expect(orderContext(o, 1).don_hang).toMatchObject({ san_pham: "3 Chổi", qua_tang_kem: "2 Khăn", dia_chi_hien_co: "thôn 3, Hà Nội", dia_chi_con_thieu: "phường xã" })
})
