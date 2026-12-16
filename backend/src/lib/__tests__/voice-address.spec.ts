import { pick, nameKey, matchAddress } from "../voice-address"

const g = (...names: string[]) => names.map((name, i) => ({ id: String(i), name }))
const names = (list: string[], spoken: string) => pick(g(...list), spoken).map((x) => x.name)

describe("pick", () => {
  it("strips unit words but not names that look like them", () => {
    expect(nameKey("Huyện Quản Bạ")).toBe("quan ba")
    expect(names(["Huyện Quản Bạ", "Huyện Đồng Văn"], "Quản Bạ")).toEqual(["Huyện Quản Bạ"])
    expect(names(["Xã Phượng Sơn"], "Phượng Sơn")).toEqual(["Xã Phượng Sơn"])
    expect(names(["Huyện Quản Bạ"], "quan ba")).toEqual(["Huyện Quản Bạ"])
    expect(names(["Phường 1", "Phường 11"], "phường 01")).toEqual(["Phường 1"])
  })
  it("uses tones when spoken, and returns every match when they are missing", () => {
    const l = ["Xã Hoằng Đông", "Xã Hoằng Đồng"]
    expect(names(l, "Hoằng Đồng")).toEqual(["Xã Hoằng Đồng"])
    expect(names(l, "hoang dong")).toHaveLength(2)
    expect(names(["Xã Ia Bang", "Xã Ia Băng"], "Ia Bang")).toHaveLength(2)
  })
  it("uses the unit word to split a town from a commune", () => {
    const l = ["Thị trấn Bình Minh", "Xã Bình Minh"]
    expect(names(l, "xã Bình Minh")).toEqual(["Xã Bình Minh"])
    expect(names(l, "Bình Minh")).toHaveLength(2)
  })
})

describe("matchAddress", () => {
  const data: Record<string, any[]> = {
    "/provinces?country_code=84": [{ id: "107", name: "Hải Dương" }, { id: "805", name: "An Giang" }],
    "/provinces?country_code=84&is_new=true": [{ id: "84_VN132", name: "An Giang" }],
    "/districts?province_id=107": [{ id: "10719", name: "Huyện Bình Giang" }],
    "/communes?district_id=10719": [{ id: "1071927", name: "Xã Bình Minh" }],
    "/communes?province_id=84_VN132": [{ id: "84_VN13256", name: "Xã An Biên" }],
  }
  beforeAll(() => {
    global.fetch = (async (u: string) => ({ ok: true, json: async () => ({ data: data[String(u).split("/geo")[1]] ?? [] }) })) as any
  })
  it("keeps an old address in the old catalog", async () => {
    expect(await matchAddress({ tinh: "Hải Dương", quan_huyen: "Bình Giang", phuong_xa: "Bình Minh" })).toMatchObject({
      status: "found", codes: { province_id: "107", district_id: "10719", commune_id: "1071927", render_type: "old" },
    })
  })
  it("asks for the district when the province no longer exists", async () => {
    expect(await matchAddress({ tinh: "Hải Dương", phuong_xa: "Bình Minh" })).toEqual({ status: "need", field: "quan_huyen" })
  })
  it("uses the new catalog when no district is given", async () => {
    expect(await matchAddress({ tinh: "An Giang", phuong_xa: "An Biên" })).toMatchObject({
      status: "found", codes: { commune_id: "84_VN13256", district_id: null, render_type: "new" },
    })
  })
})
