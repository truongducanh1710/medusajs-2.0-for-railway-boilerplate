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

// ---- Reading the address the customer typed on the web form ----

const PROVINCE_SHORT: Record<string, string> = { hn: "ha noi", "ha noi": "ha noi", hcm: "ho chi minh", tphcm: "ho chi minh", "sai gon": "ho chi minh", "dak lak": "dak lak", "dac lac": "dak lak" }
const words = (s: string) => fold(s).replace(/[^a-z0-9/]+/g, " ").trim()

/**
 * Finds the commune inside a typed address, so the AI can read the full address once instead of
 * looking it up during the call. Only a single clear match counts: the commune named with its unit
 * ("phường X", "P. X"), next to its district, or standing alone before the province ("nghĩa tân hà
 * nội"). `detail` is empty when no house number or street was typed. The customer still hears the
 * whole address and confirms it.
 */
export async function addressFromText(typed: string, provinceName?: string | null): Promise<{ codes: AddressCodes; detail: string; text: string } | null> {
  const clean = String(typed ?? "").normalize("NFC").replace(/,?\s*Việt Nam\.?/gi, "").replace(/\s+/g, " ").trim()
  // One folded character per original character, so a match position is valid in both.
  const flat = [...clean].map((ch) => fold(ch) || " ").map((ch) => (/[a-z0-9/]/.test(ch) ? ch[0] : " ")).join("")
  if (flat.length !== [...clean].length) return null
  const at = (name: string, from = 0): number => {
    const m = new RegExp(`(?<![a-z0-9/])${words(name).replace(/ /g, " +")}(?![a-z0-9/])`).exec(flat.slice(from))
    return m ? m.index + from : -1
  }
  const lastAt = (name: string): number => { let i = at(name), last = -1; while (i >= 0) { last = i; i = at(name, i + 1) } return last }

  const [oldProvs, newProvs] = await Promise.all([geo("/provinces?country_code=84"), geo("/provinces?country_code=84&is_new=true")])
  const named = (list: Geo[]) => {
    const hits = list.map((p) => ({ p, i: lastAt(nameKey(p.name)) })).filter((x) => x.i >= 0)
    for (const [short, full] of Object.entries(PROVINCE_SHORT)) {
      const i = lastAt(short), p = list.find((x) => provKey(x.name) === full)
      if (i >= 0 && p) hits.push({ p, i })
    }
    return hits.sort((a, b) => b.i - a.i)[0]?.p ?? (provinceName ? pickProvince(list, provinceName) : null)
  }
  const unitBefore = (i: number) => /(^| )(phuong|xa|thi tran|tt|p|x) *$/.test(flat.slice(0, i))
  const streetBefore = (i: number) => /(^| )(duong|pho|ngo|ngach|hem|toa|khu|kdt|cho|chung cu) *$/.test(flat.slice(0, i))
  type Hit = { i: number; unit: boolean; codes: AddressCodes; names: string[] }
  const hits: Hit[] = []

  const oldP = named(oldProvs)
  if (oldP) {
    for (const d of await geo(`/districts?province_id=${oldP.id}`)) {
      const dk = nameKey(d.name)
      const di = /^\d+$/.test(dk) ? Math.max(at(`quan ${dk}`), at(`q ${dk}`), at(`q${dk}`)) : lastAt(dk)
      if (di < 0) continue
      for (const c of await geo(`/communes?district_id=${d.id}`)) {
        const i = communeAt(nameKey(c.name), di)
        if (i >= 0) hits.push({ i, unit: unitBefore(i), codes: { province_id: oldP.id, district_id: d.id, commune_id: c.id, render_type: "old" }, names: [c.name, d.name, oldP.name] })
      }
    }
  }
  const newP = named(newProvs)
  // "xóm Văn Sơn 1, xã Đô Lương": a commune named with its unit beats a bare name near an old district.
  if (newP && !hits.some((h) => h.unit)) {
    for (const c of await geo(`/communes?province_id=${newP.id}`)) {
      const i = communeAt(nameKey(c.name), flat.length)
      if (i >= 0 && unitBefore(i)) hits.push({ i, unit: true, codes: { province_id: newP.id, district_id: null, commune_id: c.id, render_type: "new" }, names: [c.name, newP.name] })
    }
  }
  /** Last mention of the commune before `end` that is not a street name. Numbers need "phường"/"p". */
  function communeAt(key: string, end: number): number {
    if (/^\d+$/.test(key)) {
      const m = new RegExp(`(?<![a-z0-9/])(?:phuong +|p *)0?${key}(?![a-z0-9/])`).exec(flat.slice(0, end))
      return m ? m.index + m[0].length - key.length : -1
    }
    let found = -1
    for (let i = at(key); i >= 0 && i + key.length <= end; i = at(key, i + 1)) if (!streetBefore(i)) found = i
    return found
  }

  // Nothing named with a unit or a district: the last part before the province may be a bare commune
  // name. "12, Trần Phú" is a street though, so a lone house number before it does not count.
  if (!hits.length) {
    // Cut every province name off the end: the form adds one after what the customer typed.
    const provinces = [...new Set([oldP, newP].flatMap((p) => (p ? [nameKey(p.name)] : [])).concat(Object.keys(PROVINCE_SHORT)))]
    const tail = new RegExp(`(^|[^a-z0-9/])((thanh pho|tinh|tp) +)?(${provinces.map((p) => words(p).replace(/ /g, " +")).join("|")}) *$`)
    let end = flat.length
    for (let m = tail.exec(flat); m; m = tail.exec(flat.slice(0, end))) end = m.index
    const head = [...clean].slice(0, end).join("").replace(/[\s,.;-]+$/, "")
    const start = Math.max(head.lastIndexOf(","), head.lastIndexOf("-"), head.lastIndexOf(".")) + 1
    const part = head.slice(start).trim(), before = words(head.slice(0, start))
    if (/^[^\d]+$/.test(part) && words(part).includes(" ") && !/^\S*\d\S*$/.test(before)) {
      const i = head.indexOf(part, start)
      const now = newP ? pick(await geo(`/communes?province_id=${newP.id}`), part) : []
      if (newP && now.length === 1) hits.push({ i, unit: false, codes: { province_id: newP.id, district_id: null, commune_id: now[0].id, render_type: "new" }, names: [now[0].name, newP.name] })
      else if (oldP) {
        const districts = await geo(`/districts?province_id=${oldP.id}`)
        const lists = await Promise.all(districts.map((d) => geo(`/communes?district_id=${d.id}`)))
        districts.forEach((d, n) => pick(lists[n], part).forEach((c) => hits.push({ i, unit: false, codes: { province_id: oldP.id, district_id: d.id, commune_id: c.id, render_type: "old" }, names: [c.name, d.name, oldP.name] })))
      }
    }
  }

  const strong = hits.filter((h) => h.unit)
  const pool = strong.length ? strong : hits
  if (pool.length !== 1) return null
  const h = pool[0]
  const detail = [...clean].slice(0, h.i).join("").replace(/[\s,.;-]*(phường|phuong|xã|xa|thị trấn|thi tran|tt|p|x)?[\s,.;-]*$/i, "").trim()
  return { codes: h.codes, detail, text: [detail, ...h.names].filter(Boolean).join(", ") }
}
