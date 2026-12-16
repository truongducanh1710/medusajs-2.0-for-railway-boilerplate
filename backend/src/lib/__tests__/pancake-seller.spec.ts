jest.mock("../sale-queue", () => ({ pos: jest.fn() }))
jest.mock("../pancake", () => ({ pushOrderToPancake: jest.fn() }))
jest.mock("../notify", () => ({ notifyTelegramByEmail: jest.fn() }))
jest.mock("../fbclid-attribution", () => ({ recoverUtmFromFbclid: jest.fn() }))
import { saleDoPosTuGan } from "../pancake-push"

const doi = (cu: string | null, moi: string | null, editor: string | null, s: number) =>
  ({ updated_at: `2026-12-16T11:08:${String(s).padStart(2, "0")}`, editor_id: editor, assigning_seller_id: { old: cu, new: moi } })
const don = (histories: any[], x = {}) => ({ id: 1, status: 0, assigning_seller_id: "linh", histories, ...x })

it("chỉ gỡ sale do POS tự gắn", () => {
  const tuGan = [doi(null, "linh", null, 1), doi("linh", null, "api", 4), doi(null, "linh", null, 30)]
  expect(saleDoPosTuGan(don(tuGan))).toBe(true)
  expect(saleDoPosTuGan(don([...tuGan].reverse()))).toBe(true)
  expect(saleDoPosTuGan(don([...tuGan, doi("linh", "ha", "truong-nhom", 40)]))).toBe(false)
  expect(saleDoPosTuGan(don(tuGan, { assigning_seller_id: null }))).toBe(false)
  expect(saleDoPosTuGan(don(tuGan, { status: 1 }))).toBe(false)
  expect(saleDoPosTuGan(don([]))).toBe(false)
  expect(saleDoPosTuGan(don(Array.from({ length: 11 }, (_, i) => doi(null, "linh", null, i))))).toBe(false)
})
