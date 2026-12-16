// Turns an address SPOKEN on an AI call into Pancake address codes.
// Pancake accepts both catalogs (verified on TEST order #102614, 16/12/2026):
//   old (63 provinces, 3 levels): province_id + district_id + commune_id, render_type "old";
//        POS adds the new commune itself when one exists (~85% of old communes)
//   new (34 provinces, 2 levels): 84_VN… ids, render_type "new"
// So the customer's own wording is kept; nothing is converted here.

const GEO = "https://pos.pages.fm/api/v1/geo"
const TTL = 24 * 3600_000
type Geo = { id: string; name: string; new_id?: string | null }
const cache = new Map<string, { at: number; data: Geo[] }>()

async function geo(path: string): Promise<Geo[]> {
  const hit = cache.get(path)
  if (hit && Date.now() - hit.at < TTL) return hit.data
  // Firetell gives a tool 8s in total, and one lookup needs up to 3 of these.
  const r = await fetch(GEO + path, { signal: AbortSignal.timeout(2500) })
  if (!r.ok) throw new Error(`geo ${path} → ${r.status}`)
  const data = ((await r.json())?.data ?? []).map((x: any) => ({ id: String(x.id), name: String(x.name), new_id: x.new_id ?? null }))
  if (data.length) cache.set(path, { at: Date.now(), data })
  return data
}

// Unit words are stripped WITH their tones: "Quản Bạ" and "Phượng Sơn" are names, not units.
const UNIT = /^(tỉnh|thành phố|tp|quận|huyện|thị xã|thị trấn|phường|xã|đặc khu)\s+/
const UNIT_PLAIN = /^(tinh|thanh pho|tp|quan|huyen|thi xa|thi tran|phuong|xa|dac khu)\s+/
const tidy = (s: string) => s.normalize("NFC").toLowerCase().replace(/[.,]/g, " ").replace(/\s+/g, " ").trim()
const fold = (s: string) => tidy(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d")
const hasTone = (s: string) => fold(s) !== tidy(s)
const bare = (s: string) => tidy(s).replace(UNIT, "").replace(/^0+(?=\d)/, "")
/** "Huyện Gia Lộc" → "gia loc"; "Phường 01" → "1". */
export const nameKey = (s: string): string => fold(bare(s))
/** Ways to read what was said; without tones "quan ba" may be "Quản Bạ" or "Quận Ba". */
const spokenKeys = (s: string) => (hasTone(s) ? [nameKey(s)] : [nameKey(s), fold(s).replace(UNIT_PLAIN, "")])

function distance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = cur
  }
  return prev[b.length]
}

/** Exact name matches only; the caller reads the result back, but must never guess a place. */
export function pick(list: Geo[], spoken: string): Geo[] {
  const keys = spokenKeys(spoken)
  const same = list.filter((x) => keys.includes(nameKey(x.name)))
  if (same.length < 2) return same
  // Tones tell "Hoằng Đông" from "Hoằng Đồng" — only when the spoken text has any.
  const tone = hasTone(spoken) ? same.filter((x) => bare(x.name) === bare(spoken)) : []
  const pool = tone.length ? tone : same
  // "Thị trấn X" and "Xã X" can share a name: use the unit word when it was said.
  const full = pool.filter((x) => tidy(x.name) === tidy(spoken))
  return full.length && hasTone(spoken) ? full : pool
}

/** Near misses to offer as a question ("có phải xã … không ạ?"), never as an answer. */
function similar(list: Geo[], spoken: string): string[] {
  const k = nameKey(spoken)
  return list.map((x) => ({ n: x.name, d: distance(nameKey(x.name), k) }))
    .filter((x) => x.d <= (k.length >= 6 ? 2 : 1) && !/^\d+$/.test(k))
    .sort((a, b) => a.d - b.d).slice(0, 3).map((x) => x.n)
}

const PROVINCE_ALIAS: Record<string, string> = {
  "sai gon": "ho chi minh", "hcm": "ho chi minh", "tphcm": "ho chi minh", "tp hcm": "ho chi minh",
  "hue": "thua thien hue", "vung tau": "ba ria vung tau", "dak lak": "dak lak", "dac lac": "dak lak", "dac nong": "dak nong",
}
const provKey = (s: string) => nameKey(s).replace(/\s*-\s*/g, " ")
function pickProvince(list: Geo[], spoken: string): Geo | null {
  const k = provKey(spoken)
  return list.find((p) => provKey(p.name) === k) ?? list.find((p) => provKey(p.name) === PROVINCE_ALIAS[k]) ?? null
}

export type AddressCodes = { province_id: string; district_id: string | null; commune_id: string; render_type: "old" | "new" }
export type AddressResult =
  | { status: "found"; codes: AddressCodes; text: string }
  | { status: "need"; field: "tinh" | "quan_huyen" | "phuong_xa" }
  | { status: "not_found"; field: "tinh" | "quan_huyen" | "phuong_xa"; suggestions: string[] }
  | { status: "many"; field: "quan_huyen" | "phuong_xa"; suggestions: string[] }

export async function matchAddress(a: { tinh?: string; quan_huyen?: string; phuong_xa?: string }): Promise<AddressResult> {
  const tinh = String(a.tinh ?? "").trim(), huyen = String(a.quan_huyen ?? "").trim(), xa = String(a.phuong_xa ?? "").trim()
  if (!tinh) return { status: "need", field: "tinh" }
  const [oldProvs, newProvs] = await Promise.all([geo("/provinces?country_code=84"), geo("/provinces?country_code=84&is_new=true")])
  const oldP = pickProvince(oldProvs, tinh), newP = pickProvince(newProvs, tinh)
  if (!oldP && !newP) return { status: "not_found", field: "tinh", suggestions: similar(oldProvs, tinh) }
  if (!xa) return { status: "need", field: "phuong_xa" }

  if (huyen) {
    // A district was said → the old 3-level address.
    if (!oldP) return { status: "not_found", field: "tinh", suggestions: [] }
    const districts = await geo(`/districts?province_id=${oldP.id}`)
    const ds = pick(districts, huyen)
    if (!ds.length) return { status: "not_found", field: "quan_huyen", suggestions: similar(districts, huyen) }
    // Some provinces have both "Thị xã X" and "Huyện X": search the commune in each.
    const hits: { d: Geo; c: Geo }[] = []
    let pool: Geo[] = []
    for (const d of ds) {
      const communes = await geo(`/communes?district_id=${d.id}`)
      pool = pool.concat(communes)
      for (const c of pick(communes, xa)) hits.push({ d, c })
    }
    if (!hits.length) return { status: "not_found", field: "phuong_xa", suggestions: similar(pool, xa) }
    if (hits.length > 1) return { status: "many", field: "phuong_xa", suggestions: hits.map((h) => `${h.c.name}, ${h.d.name}`).slice(0, 4) }
    const { d, c } = hits[0]
    return { status: "found", codes: { province_id: oldP.id, district_id: d.id, commune_id: c.id, render_type: "old" }, text: `${c.name}, ${d.name}, ${oldP.name}` }
  }

  // No district. A province that no longer exists means the old address: ask for the district.
  if (!newP) return { status: "need", field: "quan_huyen" }
  const communes = await geo(`/communes?province_id=${newP.id}`)
  const cs = pick(communes, xa)
  if (cs.length === 1) {
    return { status: "found", codes: { province_id: newP.id, district_id: null, commune_id: cs[0].id, render_type: "new" }, text: `${cs[0].name}, ${newP.name}` }
  }
  if (cs.length > 1) return { status: "many", field: "phuong_xa", suggestions: cs.map((c) => c.name).slice(0, 4) }
  // Not a current commune → most likely an old name, which needs its district.
  if (oldP) return { status: "need", field: "quan_huyen" }
  return { status: "not_found", field: "phuong_xa", suggestions: similar(communes, xa) }
}
