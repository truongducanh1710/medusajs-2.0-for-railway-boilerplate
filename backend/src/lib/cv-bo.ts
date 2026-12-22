// Quản lý BỘ chảo vàng tự động (user 9/11/2026: "tự scale tự làm tự bật tự lên camp mới; 1 bộ xác định là win thì luôn
// duy trì camp, xấu thì tắt, lên mới bật lại" — chốt: WIN 3 camp / SCALE 6, trần 12 camp, ngày xấu kiểu Xuân, chảo vàng trước).
//
// BỘ = tập post (object_story_id) trong các ad của camp. Camp cùng tập post = cùng bộ. Vòng đời bộ:
//   QUEUE (chờ test) → TEST (1 camp, 300k, chấm sau 3 ngày) → WIN (giữ 3 camp) ⇄ SCALE (6 camp) ⇄ GIU1 (1 camp) → NGHI (0 camp, 14 ngày) → QUEUE
//   TEST trượt → TRUOT. HOAN = người khoá (vd bộ Tết), hệ thống không đụng.
// Trong ngày theo kiểu Xuân (KINH_NGHIEM 35–37): tăng 300k→1tr khi 2 đơn ≤15%, 1tr→2tr khi ≥4 đơn ≤20%, 2tr→4tr khi ≥6 đơn ≤20% (6–20h);
// tắt tới hết ngày khi 0 đơn & 0 ĐK FB & chi ≥200k & (CPC ≥13k hoặc chi ≥300k), hoặc từ 15h có đơn mà >45% & chi ≥300k.
// User 10/11 siết thêm: 0 đơn & chi ≥300k (kể cả có ĐK) → tắt; chi ≥800k & >50% → tắt bất kể giờ; 0 ĐK & CPC ≥30k & chi ≥150k → tắt;
// 6h camp còn ngân sách >300k mà hôm nay chưa được tăng (đêm không về nền) → về 300k.
// 23h: về 300k, chấm bộ, lập danh sách bật lại 5h, lên camp mới (chỉ ngày tốt ≤35%) bằng ĐÚNG BÀI CŨ, chạy từ 5h hôm sau.
// 5h: bật lại theo danh sách. 21h: báo Telegram.
// Không gắn Tự scale cũ (auto_scale_camp) cho camp của bộ — 2 hệ thống không được cùng chạy trên 1 camp.

import { getPool } from "./db"
import { notifyTelegramByEmail } from "./notify"
import { MKT_ORDER_FILTER_SQL, ORDER_REVENUE_SQL } from "./mkt-today"
import { dayMode } from "./auto-scale-decide"
import { listExclusions } from "./ads-exclusion"
import { seedPost } from "./ads-seeding"
import { registerLaunch } from "./ads-tracking"
import { emailsForMkt } from "./auto-scale"

const GRAPH = "https://graph.facebook.com/v25.0"
const MKTS = ["XUANLT", "ANHTD"]
const MKT_NEW = "ANHTD" // từ 21/10 camp mới đặt MKT ANHTD
const ACCOUNTS: Record<string, string> = {
  ADS344: "act_1397084955139677", ADS342: "act_741222868885235", ADS329: "act_899712815703406", ADS349: "act_1108526648426194",
  ADS327: "act_1133464788237858", ADS348: "act_27214643188160995",
}
// Sản phẩm quản lý theo bộ. accounts = thứ tự ưu tiên tài khoản (chỉ tài khoản có pixel của SP).
// User 9/11: chảo vàng trước (344→342→329→349); 9/11 thêm kệ gia vị (pixel KGV chỉ có ở ADS342/329/327) và hộp nhựa (ADS344/349).
export type Prod = { key: string; label: string; sku: string; product: string; pixel: string; link: string; accounts: string[]; match: (n: string) => boolean; posKind?: string }
export const PRODUCTS: Prod[] = [
  { key: "CV", label: "Chảo vàng", posKind: "cv_pos", sku: "PHVVN026CV", product: "CHẢO VÀNG HẤP", pixel: "943650651603498",
    link: "https://www.giadungphanviet.shop/chaoultratitanmua1tang4", accounts: ["ADS342", "ADS329", "ADS344", "ADS327", "ADS349"], // user 21/11: thêm ADS327; thứ tự ưu tiên khi hoà
    match: (n) => n.startsWith("PHVVN026CV") || n.includes("CHẢO VÀNG") },
  { key: "KGV", label: "Kệ gia vị", posKind: "kgv_pos", sku: "PHVVN042KGV", product: "KỆ GIA VỊ", pixel: "648566867843285",
    link: "https://www.giadungphanviet.site/giamgiasoc", accounts: ["ADS342", "ADS344", "ADS329", "ADS327", "ADS348"], // 8/12: ADS344 đã có pixel kệ, trống do chảo hết hàng; 14/12 user: thêm ADS348 (chỉ được chọn khi đủ tệp loại trừ)
    match: (n) => n.startsWith("PHVVN042KGV") || n.includes("KỆ GIA VỊ") || n.includes("KỆ ĐỰNG GIA VỊ") },
  // User 9/11 "ok nhé": hộp nhựa vào Bộ tự động; pixel hộp nhựa chỉ có ở ADS344/349 (ưu tiên ADS344: CPM ADS349 cao hơn ~50%)
  { key: "TDH", label: "Hộp nhựa", posKind: "tdh_pos", sku: "PHVVN020TDH", product: "HỘP NHỰA NHIỀU NGĂN", pixel: "2563693040631730",
    link: "https://www.giadungphanviet.shop/thunghat", accounts: ["ADS344", "ADS329", "ADS342", "ADS327", "ADS349", "ADS348"], // 14/12 user: thêm ADS348; user 21/11: share pixel hộp nhựa sang TK khác — TK chỉ được chọn khi đã có tệp loại trừ của pixel
    match: (n) => n.startsWith("PHVVN020TDH") || n.includes("HỘP NHỰA") },
  // User 14/12 "đưa chổi 3 giẻ vào máy" (backtest care/_bcx_bt1412.mjs, mọi MKT 1/9–13/12: 104tr chi 30%, hoà vốn ~37%):
  // tắt trong ngày theo luật chung (phần chi bị cắt 64%, ròng +1,4tr; luật kệ chỉ hoà), tăng nấc nhỏ như kệ/hộp.
  // Chỉ camp ANHTD/XUANLT — camp chổi của ANHNT không thuộc bộ (giữ Tự scale như cũ). Bật bằng setting products.BCX.enabled.
  { key: "BCX", label: "Chổi 3 giẻ", sku: "PHVVN031BCX", product: "CHỔI 3 GIẺ", pixel: "648566867843285",
    link: "https://www.giadungphanviet.shop/bolaunhathongminh", accounts: ["ADS327", "ADS329", "ADS348"],
    match: (n) => (n.startsWith("PHVVN031BCX") || n.includes("CHỔI 3 GIẺ")) && /_(ANHTD|XUANLT)_/.test(n) },
]
const PROD = new Map(PRODUCTS.map((p) => [p.key, p]))
/** SP của camp theo tên (mã SKU hoặc tên kiểu cũ đầu năm "23/1_XUANLT_CHẢO VÀNG HẤP_..."). */
export const prodOf = (name: string) => { const n = String(name || "").normalize("NFC").toUpperCase(); return PRODUCTS.find((p) => p.match(n)) || null }
/** Camp thuộc diện quản lý theo bộ (chảo vàng, kệ gia vị) — Tự scale cũ không được gắn. */
export const isBoScope = (name: string) => !!prodOf(name)
/** SP đang bật: chảo vàng bật trừ khi products.CV.enabled=false; SP khác chỉ bật khi products.X.enabled=true. */
const prodOn = (st: CvBoSetting, k: string) => k === "CV" ? st.products?.CV?.enabled !== false : st.products?.[k]?.enabled === true
const prodNum = (st: CvBoSetting, k: string, f: "max_new_day" | "test_per_day") => Number(st.products?.[k]?.[f] ?? st[f])
let ON = new Set<string>(["CV"]) // SP đang bật trong lượt chạy hiện tại (đặt ở runCvBo)
const PAGE_CODE: Record<string, string> = {
  "1137319289463834": "MĐGD", "693411540511731": "SMH", "609893108864013": "TICS", "1001347993069244": "VIETMATE",
  "914112588453988": "THDH", "1047307628472038": "THDH2", "1052916304563402": "NAMDV1", "888705687664612": "NAMDV2",
}
const UTM = "utm_source={{campaign.name}}&utm_medium={{adset.name}}&utm_campaign={{campaign.id}}&utm_content={{ad.name}}&campaign_id={{campaign.id}}&adset_id={{adset.id}}&ad_id={{ad.id}}&placement={{placement}}"
export const BASE = 300_000
// User 19/12 "chốt, cho chạy đi. 600k 1 camp": camp xả kho kệ giá 299k/549k (ANHTD, đuôi tên _XK<số>) tính theo THU TIỀN MẶT, không theo % chi phí.
// Nền 600k/ngày; tắt tới hết ngày khi chi ≥400k mà 0 đơn hoặc >200k tiền ads/đơn (hoà tiền mặt ~216k/đơn 1 kệ). Không tự tăng trên 600k.
// Không tính vào % chung / lỗ ngày của kệ để không kéo theo camp kệ giá thường.
// Camp đuôi _PXCV_XK<số> (19/12, test pixel chảo vàng) và _M_XK<số> (21/12 user "lên 1 camp nhiều quảng cáo, ngân sách 300k"): nền 300k, mốc xét 250k.
// User 22/12 "hạ mốc xuống 200k luôn": 0 đơn mà chi ≥200k → tắt tới hết ngày, mọi camp XK (thử lại 19–22/12: cắt 6 camp-ngày, mất 0 đơn). minSpend chỉ còn áp khi đã có đơn.
const XK = { base: 600_000, minSpend: 400_000, zeroSpend: 200_000, maxCpo: 200_000 }
const XK_300 = { ...XK, base: 300_000, minSpend: 250_000 }
const xkOf = (name: string) => (/_(PXCV|M)_XK\d+$/.test(name) ? XK_300 : XK)
export const isXk = (name: string) => /KGV_.*_XK\d+$/.test(name)
const baseOf = (c: { name: string }) => (isXk(c.name) ? xkOf(c.name).base : BASE)
const xkBad = (name: string, s: number, o: number) => { const x = xkOf(name); return o === 0 ? s >= x.zeroSpend : s >= x.minSpend && s / o > x.maxCpo }
// User 28/11: chỉ tăng ngân sách khi CPC hôm nay ≤20k; tạm không test lại bộ từng thắng trên ADS342
export const RAISE_CPC_MAX = 20_000
export const RETEST_SKIP_ACC = "ADS342"
// User 1/12 "sửa luật chặn trùng kệ" (care/_kh0112*.mjs): kệ sống nhờ 1 bài (VID24.6) mà Kiên (ADS348) + ANHNT (ADS329) cũng chạy
// → luật chặn trùng làm bộ thắng duy nhất của kệ đứng 0 camp từ 20/11. SP trong danh sách này chỉ chặn TÀI KHOẢN mà MKT khác
// đang chạy bài đó (3 ngày có chi), vẫn bật lại / lên mới ở tài khoản khác. SP khác giữ chặn cả bộ.
// 14/12: chổi 3 giẻ cũng vậy — bài ảnh ANHNT chạy ở ADS329, ANHTD chạy ADS327 (user chọn "lên mới 1/ngày")
export const BUSY_BY_ACC = new Set(["KGV", "BCX"])
export const TARGET: Record<string, number> = { TEST: 1, WIN: 2, SCALE: 2, GIU1: 1, NGHI: 0, QUEUE: 0, TRUOT: 0, HOAN: 0 }
// User 22/11 "siết lại bộ scale" (DANHGIA_9010_2211.md): 27/39 camp mới CV là để lấp SCALE lên 6, camp mới ≤7 ngày của bộ SCALE
// 19,5tr ở 44% (camp cũ cùng bộ 23%), camp thứ 4–6 ra 40%; SCALE lật 12 lên / 8 về trong 12 ngày.
// → SCALE có độ trễ (lên 2 đêm liền, về khi >32%). Bộ vừa thắng test: 7 ngày đầu chưa được SCALE. Số camp: xem targetOf (22/11 lần 2: 2 camp).
export const FRESH_WIN_DAYS = 7
// User 27/11 "xả kho" kệ gia vị (backtest care/_kgv_bt2711.mjs, KGV 120 ngày mọi MKT, hoà vốn ~41%):
// - bật lại camp cũ: % lần chạy trước không đoán được lần sau (26 lần >40% → 3 ngày sau ~37%, +3tr) → bộ WIN/SCALE bỏ chặn ≤40%
// - lên camp mới bằng bài cũ: video 7 ngày 28–38% → 3 ngày đầu 37% (13 camp, +1tr); >38% → 55% → cần bộ ≤38% (≥3 đơn), bỏ điều kiện SP ≤30%
// SP khác giữ nguyên. null = không chặn.
type ProdRule = { reviveMaxPct: number | null; newBoPct: number; newBoMinOrders: number; newSpPct: number | null }
const DEFAULT_RULE: ProdRule = { reviveMaxPct: 40, newBoPct: 28, newBoMinOrders: 10, newSpPct: 30 }
const PROD_RULE: Record<string, Partial<ProdRule>> = { KGV: { reviveMaxPct: null, newBoPct: 38, newBoMinOrders: 3, newSpPct: null } }
const ruleOf = (k: string): ProdRule => ({ ...DEFAULT_RULE, ...(PROD_RULE[k] || {}) })
// User 22/11 (lần 2, "ok" sau DANHGIA_LUAT_USER_2211): bộ thắng (WIN/SCALE) tối đa 2 camp chạy cùng lúc — thử 7–10 ngày, chấm lại ~2/12.
// Camp thứ 3 chỉ khi bộ 7 ngày ≥10 đơn & ≤28% VÀ là camp cũ (đang chạy hoặc bật lại) có 7 ngày ≤30% — không lên camp mới cho suất này.
// Backtest: cv-bo 10–21/11 camp thứ 3+ ra 36–46%, cắt về 2 ròng +1,9–4,3tr (nhưng thời Xuân camp 3–7 ra 26–28% → nới lại khi có bộ mạnh).
export function targetOf(b: { key: string; state: string; state_since: string; extended: boolean }, D: BoData, asOf: string) {
  return TARGET[b.state] ?? 0
}
export function bonusThird(b: { key: string; state: string; state_since: string; extended: boolean }, D: BoData, asOf: string) {
  if (b.state !== "WIN" && b.state !== "SCALE") return false
  if (b.state === "WIN" && b.extended && daysBetween(b.state_since, asOf) < FRESH_WIN_DAYS) return false
  const w = D.sumSet(b.key, addD(asOf, -6), asOf)
  return w.o >= 10 && pctOf(w.s, w.ds) <= 28
}
export const STATE_LABEL: Record<string, string> = {
  QUEUE: "Chờ test", TEST: "Đang test", WIN: "Thắng (2 camp)", SCALE: "Scale (2–3 camp)", GIU1: "Yếu — giữ 1 camp",
  NGHI: "Nghỉ 14 ngày", TRUOT: "Trượt", HOAN: "Người khoá",
}
// User 12/11: mỗi bộ tối đa PER_SET_NEW camp mới/đêm; ngày xấu chỉ bộ mạnh (7 ngày chi ≥BAD_STRONG_MIN, ≤BAD_STRONG_PCT%) lên 1 camp, tổng BAD_NEW_MAX
// User 21/11 (backtest _nc2111_bt.mjs 10–20/11): 2 → 1 — 19/35 camp bù chết sau 1 ngày, phần thêm ra ~39%
const PER_SET_NEW = 1, BAD_NEW_MAX = 2, BAD_STRONG_PCT = 30, BAD_STRONG_MIN = 1_000_000
// User 12/11: camp test bộ chờ chạy cố định thứ 3 + thứ 5 (lượt 23h tối thứ 2/thứ 4 luôn lên, không xét ngày tốt/xấu),
// suất test tính riêng, không ăn vào max_new_day; ngày khác vẫn test thêm nếu ngày tốt như cũ. Áp cả 3 SP.
const FIXED_TEST_DOWS = [2, 4]
const isFixedTestDay = (d: string) => FIXED_TEST_DOWS.includes(new Date(`${d}T00:00:00Z`).getUTCDay())
const DATA_DAYS = 100 // mkt_ads_cost_ad có từ 20/7 — đủ gom bộ theo post

// ── Bảng ─────────────────────────────────────────────────────────────────────
let _ready: Promise<void> | null = null
export function ensureCvBoTables(): Promise<void> {
  if (_ready) return _ready
  _ready = (async () => {
    await getPool().query(`
      CREATE TABLE IF NOT EXISTS cv_bo_setting (
        id INT PRIMARY KEY DEFAULT 1,
        enabled BOOLEAN NOT NULL DEFAULT false,
        dry_run BOOLEAN NOT NULL DEFAULT true,
        max_camps INT NOT NULL DEFAULT 12,
        max_new_day INT NOT NULL DEFAULT 3,
        test_per_day INT NOT NULL DEFAULT 1,
        cap_total BIGINT NOT NULL DEFAULT 20000000,
        bad_day_pct NUMERIC(5,1) NOT NULL DEFAULT 35,
        week_stop_pct NUMERIC(5,1) NOT NULL DEFAULT 35,
        updated_by TEXT,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      INSERT INTO cv_bo_setting (id) VALUES (1) ON CONFLICT DO NOTHING;
      CREATE TABLE IF NOT EXISTS cv_bo (
        key TEXT PRIMARY KEY,
        name TEXT,
        page_id TEXT,
        posts JSONB,
        state TEXT NOT NULL,
        state_since DATE NOT NULL,
        extended BOOLEAN NOT NULL DEFAULT false,
        locked BOOLEAN NOT NULL DEFAULT false,
        note TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS cv_bo_camp (
        campaign_id TEXT PRIMARY KEY,
        bo_key TEXT,
        campaign_name TEXT,
        launched BOOLEAN NOT NULL DEFAULT false,
        retired BOOLEAN NOT NULL DEFAULT false,
        retired_reason TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS cv_bo_log (
        id BIGSERIAL PRIMARY KEY,
        date DATE NOT NULL,
        at TEXT,
        action TEXT NOT NULL,          -- run | tang | tat | bat | reset | len | plan_bat | state | retire | loi
        bo_key TEXT,
        campaign_id TEXT,
        campaign_name TEXT,
        old_budget BIGINT,
        new_budget BIGINT,
        reason TEXT,
        detail JSONB,
        dry BOOLEAN NOT NULL DEFAULT true,
        ok BOOLEAN NOT NULL DEFAULT true,
        error TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS idx_cv_bo_log_date ON cv_bo_log (date, action);
      -- Thứ tự ưu tiên trong hàng chờ test (bộ thêm tay từ đầu năm, 9/11): số lớn test trước
      ALTER TABLE cv_bo ADD COLUMN IF NOT EXISTS prio INT NOT NULL DEFAULT 0;
      -- 9/11: nhiều sản phẩm (CV chảo vàng, KGV kệ gia vị); cài đặt riêng theo SP: { "KGV": { "enabled": true, "max_new_day": 2, "test_per_day": 1 } }
      ALTER TABLE cv_bo ADD COLUMN IF NOT EXISTS product TEXT NOT NULL DEFAULT 'CV';
      ALTER TABLE cv_bo_setting ADD COLUMN IF NOT EXISTS products JSONB NOT NULL DEFAULT '{}'::jsonb;
      -- 10/11: camp cũ tốt xấu 3 ngày liền → nghỉ tới hết ngày rest_until rồi 5h hôm sau bật lại
      ALTER TABLE cv_bo_camp ADD COLUMN IF NOT EXISTS rest_until DATE;
    `)
  })().catch((e) => { _ready = null; throw e })
  return _ready
}

export type CvBoSetting = {
  enabled: boolean; dry_run: boolean; max_camps: number; max_new_day: number; test_per_day: number
  cap_total: number; bad_day_pct: number; week_stop_pct: number; updated_by?: string; updated_at?: string
  products?: Record<string, { enabled?: boolean; max_new_day?: number; test_per_day?: number }>
}
export async function getSetting(): Promise<CvBoSetting> {
  await ensureCvBoTables()
  const { rows } = await getPool().query(`SELECT * FROM cv_bo_setting WHERE id = 1`)
  const r = rows[0]
  return { ...r, max_camps: +r.max_camps, max_new_day: +r.max_new_day, test_per_day: +r.test_per_day, cap_total: +r.cap_total,
    bad_day_pct: +r.bad_day_pct, week_stop_pct: +r.week_stop_pct }
}

// ── Thời gian & FB ───────────────────────────────────────────────────────────
export function vnNow() {
  const d = new Date(Date.now() + 7 * 3600_000)
  return { date: d.toISOString().slice(0, 10), hour: d.getUTCHours(), minute: d.getUTCMinutes() }
}
const addD = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10)
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5)
const norm = (s: any) => String(s || "").replace(/[​-‏⁠﻿]/g, "").trim().toUpperCase()
const vnd = (n: number) => `${Math.round(n / 1000).toLocaleString("vi-VN")}k`
const pctOf = (s: number, ds: number) => (ds > 0 ? (s / ds) * 100 : s > 0 ? Infinity : 0)
const fmtPct = (s: number, ds: number) => (ds > 0 ? `${Math.round((s / ds) * 100)}%` : s > 0 ? "0 đơn" : "-")
const token = () => process.env.FB_SYSTEM_TOKEN || process.env.FB_ACCESS_TOKEN || ""

async function fb(method: "GET" | "POST", path: string, body?: any): Promise<any> {
  const sep = path.includes("?") ? "&" : "?"
  const r = await fetch(`${GRAPH}${path}${sep}access_token=${token()}`, method === "POST"
    ? { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) } : undefined)
  const d: any = await r.json().catch(() => ({}))
  if (d?.error) throw new Error(String(d.error.error_user_msg || d.error.message || "FB error").slice(0, 300))
  return d
}

// ── Số liệu ──────────────────────────────────────────────────────────────────
type Agg = { s: number; o: number; ds: number; days: number }
const zero = (): Agg => ({ s: 0, o: 0, ds: 0, days: 0 })
export type CampInfo = {
  id: string; name: string; acc: string; bo: string | null; first: string | null; last: string | null
  fb_status?: string; fb_effective?: string; budget?: number; created?: string; retired?: boolean; prod?: string | null; rest_until?: string | null
}
export type BoData = {
  today: string
  camps: Map<string, CampInfo>
  sets: Map<string, { key: string; posts: { post: string; vd: string }[]; page: string; name: string; camps: string[]; prod: string }>
  sum: (campId: string, from: string, to: string) => Agg
  sumSet: (key: string, from: string, to: string) => Agg
  ordersToday: Map<string, { o: number; ds: number }>
}

export async function loadData(withFb = true): Promise<BoData> {
  await ensureCvBoTables()
  const pool = getPool()
  const today = vnNow().date
  const from = addD(today, -DATA_DAYS)
  const { rows: cost } = await pool.query(
    `SELECT date::date::text d, campaign_id c, campaign_name n, ad_account_id acc, SUM(spend)::bigint s FROM mkt_ads_cost
      WHERE deleted_at IS NULL AND mkt_name = ANY($1) AND date >= $2::date GROUP BY 1,2,3,4`,
    [MKTS, from]).then((r) => ({ rows: r.rows.filter((x: any) => isBoScope(x.n)) }))
  const cvCamp = new Set(cost.map((x: any) => x.c))
  const { rows: ads } = await pool.query(
    `SELECT DISTINCT a.campaign_id c, COALESCE(a.vd_code, split_part(a.ad_name, ' ', 1)) vd, m.post_id
       FROM mkt_ads_cost_ad a JOIN ad_video_map m ON m.ad_id = a.ad_id
      WHERE a.deleted_at IS NULL AND a.mkt_name = ANY($1) AND a.date >= $2::date AND m.post_id IS NOT NULL`,
    [MKTS, from]).then((r) => ({ rows: r.rows.filter((x: any) => cvCamp.has(x.c)) }))
  const { rows: mine } = await pool.query(`SELECT *, rest_until::text rest_until_s FROM cv_bo_camp`)
  const { rows: ord } = await pool.query(
    `SELECT (pancake_created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text d, raw->>'p_utm_campaign' ca, raw->>'p_utm_source' so,
            ${ORDER_REVENUE_SQL} ds
       FROM pancake_order WHERE ${MKT_ORDER_FILTER_SQL} AND status NOT IN (-2, 7)
        AND pancake_created_at >= $1::timestamptz AND (raw->>'p_utm_campaign' IS NOT NULL OR raw->>'p_utm_source' IS NOT NULL)`,
    [`${from}T00:00:00+07:00`])

  const camps = new Map<string, CampInfo>()
  const byName = new Map<string, string>()
  const CD = new Map<string, Agg>()
  for (const r of cost) {
    const x = camps.get(r.c) || { id: r.c, name: r.n, acc: r.acc, bo: null, first: null, last: null, prod: prodOf(r.n)?.key ?? null }
    if (+r.s > 0) { if (!x.first || r.d < x.first) x.first = r.d; if (!x.last || r.d > x.last) x.last = r.d }
    camps.set(r.c, x); byName.set(norm(r.n), r.c)
    const k = `${r.c}|${r.d}`; const a = CD.get(k) || zero(); a.s += +r.s; if (+r.s > 0) a.days = 1; CD.set(k, a)
  }
  for (const m of mine) {
    if (!camps.has(m.campaign_id)) camps.set(m.campaign_id, { id: m.campaign_id, name: m.campaign_name || "", acc: "", bo: m.bo_key, first: null, last: null, prod: prodOf(m.campaign_name)?.key ?? null })
    camps.get(m.campaign_id)!.retired = !!m.retired
    camps.get(m.campaign_id)!.rest_until = m.rest_until_s || null
  }
  const ordersToday = new Map<string, { o: number; ds: number }>()
  for (const o of ord) {
    const c = camps.has(norm(o.ca)) ? norm(o.ca) : byName.get(norm(o.ca)) || byName.get(norm(o.so))
    if (!c) continue
    const k = `${c}|${o.d}`; const a = CD.get(k) || zero(); a.o++; a.ds += +o.ds; CD.set(k, a)
    if (o.d === today) { const t = ordersToday.get(c) || { o: 0, ds: 0 }; t.o++; t.ds += +o.ds; ordersToday.set(c, t) }
  }
  // Bộ theo tập post
  const postsOf = new Map<string, Map<string, string>>()
  for (const a of ads) { const m = postsOf.get(a.c) || new Map(); m.set(a.post_id, a.vd); postsOf.set(a.c, m) }
  const sets: BoData["sets"] = new Map()
  // 14/11: camp đã gắn bộ trong cv_bo_camp mà mới vài ad có chi → tập post thấy được là tập con của bộ → không tạo bộ con,
  // để bước dự phòng bên dưới gắn theo bo_key (không thì bộ báo thiếu camp, sinh bộ ma, camp bị tắt theo bộ con đã trượt)
  const pinned = new Map<string, string>(mine.filter((m: any) => m.bo_key).map((m: any) => [m.campaign_id, String(m.bo_key)]))
  for (const [cid, m] of postsOf) {
    if (!camps.has(cid)) continue
    const posts = [...m.keys()].sort(); const key = posts.join(",")
    const pin = pinned.get(cid)
    if (pin && pin !== key) { const pp = new Set(pin.split(",")); if (posts.every((p) => pp.has(p))) continue }
    const s = sets.get(key) || { key, posts: posts.map((p) => ({ post: p, vd: String(m.get(p) || "?") })), page: posts[0].split("_")[0], name: "", camps: [], prod: camps.get(cid)!.prod || "CV" }
    s.camps.push(cid); camps.get(cid)!.bo = key; sets.set(key, s)
  }
  // Bộ thêm tay chưa từng có số liệu ad (bộ test từ đầu năm, KGV VD5…) — vẫn phải có trong sets để camp gắn vào được tính,
  // không thì bộ báo "còn thiếu camp" và lên trùng (preview 9/11)
  const { rows: boRows } = await pool.query(`SELECT key, posts, page_id, product FROM cv_bo`)
  const boByKey = new Map(boRows.map((b: any) => [b.key, b]))
  for (const m of mine) { // camp hệ thống vừa lên / gắn tay, chưa có số liệu ad
    if (!m.bo_key) continue
    const c = camps.get(m.campaign_id)!; if (c.bo) continue
    c.bo = m.bo_key
    let s = sets.get(m.bo_key)
    const b: any = boByKey.get(m.bo_key)
    if (!s && b) {
      const posts = (Array.isArray(b.posts) ? b.posts : []).map((p: any) => ({ post: String(p.post), vd: String(p.vd || "?") }))
      s = { key: b.key, posts, page: b.page_id || (posts[0]?.post || "").split("_")[0], name: "", camps: [], prod: b.product || "CV" }
      sets.set(b.key, s)
    }
    if (s && !s.camps.includes(m.campaign_id)) s.camps.push(m.campaign_id)
  }
  for (const s of sets.values()) s.name = "VD" + s.posts.map((p) => p.vd.replace(/^VD/i, "")).join("+")

  const sum = (cid: string, a: string, b: string) => {
    const t = zero(); for (let d = a; d <= b; d = addD(d, 1)) { const x = CD.get(`${cid}|${d}`); if (x) { t.s += x.s; t.o += x.o; t.ds += x.ds; t.days += x.days } }
    return t
  }
  const sumSet = (key: string, a: string, b: string) => {
    const t = zero(); for (const c of sets.get(key)?.camps || []) { const x = sum(c, a, b); t.s += x.s; t.o += x.o; t.ds += x.ds; t.days = Math.max(t.days, x.days) }
    return t
  }
  if (withFb) {
    // Trạng thái thật trên FB cho camp có chi 30 ngày gần đây + camp hệ thống lên
    const ids = [...camps.values()].filter((c) => (c.last && c.last >= addD(today, -30)) || mine.some((m: any) => m.campaign_id === c.id)).map((c) => c.id)
    for (let i = 0; i < ids.length; i += 50) {
      const j = await fb("GET", `/?ids=${ids.slice(i, i + 50).join(",")}&fields=name,status,effective_status,daily_budget,created_time,account_id`).catch(() => ({}))
      for (const [id, v] of Object.entries<any>(j)) {
        const c = camps.get(id); if (!c) continue
        c.fb_status = v.status; c.fb_effective = v.effective_status; c.budget = +v.daily_budget || 0; c.created = String(v.created_time || "").slice(0, 10)
        if (v.name) { c.name = v.name; if (!c.prod) c.prod = prodOf(v.name)?.key ?? null }
        if (!c.acc && v.account_id) c.acc = `act_${v.account_id}`
      }
    }
  }
  return { today, camps, sets, sum, sumSet, ordersToday }
}

// ── Ghi nhật ký / thao tác FB ────────────────────────────────────────────────
// Xem trước (preview): không ghi gì vào DB, gom các dòng "lẽ ra" trả về cho người xem
let previewSink: any[] | null = null
async function logRow(o: { action: string; bo_key?: string | null; camp?: CampInfo | null; old_budget?: number | null; new_budget?: number | null
  reason: string; detail?: any; dry: boolean; ok?: boolean; error?: string | null; date?: string }) {
  const n = vnNow()
  if (previewSink) { previewSink.push({ at: `${n.hour}:${String(n.minute).padStart(2, "0")}`, action: o.action, camp: o.camp?.name ?? null, old_budget: o.old_budget ?? null, new_budget: o.new_budget ?? null, reason: o.reason, error: o.error ?? null }); return }
  await getPool().query(
    `INSERT INTO cv_bo_log (date, at, action, bo_key, campaign_id, campaign_name, old_budget, new_budget, reason, detail, dry, ok, error)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13)`,
    [o.date || n.date, `${n.hour}:${String(n.minute).padStart(2, "0")}`, o.action, o.bo_key ?? o.camp?.bo ?? null, o.camp?.id ?? null, o.camp?.name ?? null,
     o.old_budget ?? null, o.new_budget ?? null, o.reason, JSON.stringify(o.detail ?? null), o.dry, o.ok ?? true, o.error ?? null])
}

async function campAction(camp: CampInfo, action: "pause" | "activate" | "set_budget", oldV: any, newV: any, resp: any, ok: boolean) {
  await getPool().query(
    `INSERT INTO camp_action_log (campaign_id, campaign_name, action, old_value, new_value, source, user_email, fb_response, success)
     VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,'cv_bo','he-thong:bo-chao-vang',$6::jsonb,$7)`,
    [camp.id, camp.name, action, JSON.stringify(oldV), JSON.stringify(newV), JSON.stringify(resp ?? null), ok]).catch(() => {})
}

async function doBudget(camp: CampInfo, to: number, action: "tang" | "reset", reason: string, dry: boolean, detail?: any) {
  const from = camp.budget || 0
  let ok = true, error: string | null = null, resp: any = null
  if (!dry) {
    try { resp = await fb("POST", `/${camp.id}`, { daily_budget: Math.round(to) }) } catch (e: any) { ok = false; error = e.message }
    await campAction(camp, "set_budget", { daily_budget: from }, { daily_budget: to }, resp ?? { error }, ok)
    if (ok) camp.budget = to
  }
  await logRow({ action, camp, old_budget: from, new_budget: to, reason, detail, dry, ok, error })
  return ok
}

async function doStatus(camp: CampInfo, status: "ACTIVE" | "PAUSED", action: "tat" | "bat", reason: string, dry: boolean, detail?: any) {
  let ok = true, error: string | null = null, resp: any = null
  if (!dry) {
    try {
      if (status === "ACTIVE" && (camp.budget || 0) !== baseOf(camp)) await fb("POST", `/${camp.id}`, { daily_budget: baseOf(camp) })
      resp = await fb("POST", `/${camp.id}`, { status })
    } catch (e: any) { ok = false; error = e.message }
    await campAction(camp, status === "ACTIVE" ? "activate" : "pause", { status: camp.fb_status }, { status }, resp ?? { error }, ok)
    if (ok) { camp.fb_status = status; camp.fb_effective = status; if (status === "ACTIVE") camp.budget = baseOf(camp) }
  }
  await logRow({ action, camp, old_budget: camp.budget ?? null, new_budget: status === "ACTIVE" ? baseOf(camp) : camp.budget ?? null, reason, detail, dry, ok, error })
  return ok
}

async function loggedToday(action: string, date: string, dry: boolean, campaignId?: string, reasonLike?: string): Promise<any[]> {
  const params: any[] = [date, action, dry]
  let extra = ""
  if (campaignId) { params.push(campaignId); extra += ` AND campaign_id = $${params.length}` }
  if (reasonLike) { params.push(reasonLike); extra += ` AND reason LIKE $${params.length}` }
  const { rows } = await getPool().query(
    `SELECT * FROM cv_bo_log WHERE date = $1 AND action = $2 AND dry = $3 AND ok ${extra} ORDER BY created_at`, params)
  return rows
}

// User 10/11: bỏ chặn "người tắt tay 3 ngày thì không tự bật" — camp tắt tay mà theo luật vẫn được bật thì hệ thống cứ bật.

/** Camp chảo vàng (giữ cho chỗ cũ gọi) */
export const isCv = (name: string) => prodOf(name)?.key === "CV"
/** Camp hệ thống được đụng: thuộc SP đang bật */
const inScope = (c: CampInfo) => !!c.prod && ON.has(c.prod)

// ── Chấm bộ (23h, số liệu tới hết hôm nay) ───────────────────────────────────
type BoRow = { key: string; name: string; page_id: string; posts: any; state: string; state_since: string; extended: boolean; locked: boolean; note: string | null; prio?: number; product?: string }

export function evalBo(b: BoRow, D: BoData, asOf: string): { state: string; since: string; extended: boolean; why: string } | null {
  const keep = null
  if (b.locked || b.state === "HOAN" || b.state === "TRUOT" || b.state === "QUEUE") return keep
  if (b.state === "NGHI") {
    return daysBetween(b.state_since, asOf) >= 14 ? { state: "QUEUE", since: asOf, extended: false, why: "Nghỉ đủ 14 ngày → chờ test lại 1 camp" } : keep
  }
  if (b.state === "TEST") {
    const t = D.sumSet(b.key, b.state_since, asOf), days = daysBetween(b.state_since, asOf) + 1, p = pctOf(t.s, t.ds)
    const tag = `test ${days} ngày: chi ${vnd(t.s)}, ${t.o} đơn, ${fmtPct(t.s, t.ds)}`
    // User 10/11: mốc trượt sớm nhân theo số camp đang test của bộ (bộ VD5+15 nhân 3 không trượt sau 1 ngày)
    const nCamp = Math.max(1, (D.sets.get(b.key)?.camps || []).filter((id) => D.sum(id, b.state_since, asOf).s > 0).length)
    const tagN = nCamp > 1 ? `${tag}, ${nCamp} camp` : tag
    if (t.s >= 300_000 * nCamp && t.o === 0) return { state: "TRUOT", since: asOf, extended: false, why: `Trượt — ${tagN}` }
    if (t.s >= 800_000 * nCamp && t.o <= 1) return { state: "TRUOT", since: asOf, extended: false, why: `Trượt — ${tagN}` }
    // Camp test chưa tiêu được (FB chưa phân phối / bị tắt) → chưa đủ mẫu, đợi tối đa 7 ngày
    if (days >= 7 && t.s < 200_000 && t.o === 0) return { state: "TRUOT", since: asOf, extended: false, why: `Trượt — 7 ngày không tiêu được (${tag})` }
    // User 22/11 ("ok" P2 DANHGIA_BO_MOI_2111, backtest _bm2111_alt.mjs C): đếm ngày test theo NGÀY CÓ PHÂN PHỐI (bộ chi ≥100k/camp),
    // chấm ở ngày phân phối thứ 3 / 6 / 9: thắng; ngày 3 có đơn ≤50% → gia hạn; ngày 6 có đơn ≤45% → gia hạn lần 2 (cứu bài thắng chậm kiểu VD131–134);
    // còn lại trượt. Quá 14 ngày lịch thì chấm chốt. Backtest 3–10/2026: bộ thắng dài qua 21 → 23/26, giữ 91% đơn trọn đời (55%), +8,6tr chi test/8 tháng.
    let dd = 0, todayDeliv = false
    for (let i = 0; i < days; i++) { const d = addD(b.state_since, i); const x = D.sumSet(b.key, d, d); const ok = x.s >= 100_000 * nCamp; if (ok) dd++; if (d === asOf) todayDeliv = ok }
    const tagD = `${tag}, ${dd} ngày phân phối`
    const dueStage = todayDeliv ? [3, 6, 9].indexOf(dd) : -1
    if (dueStage < 0 && days < 14) return keep
    // User 12/11: test có thể rơi vào ngày xấu (thứ 3/5 cố định) → so thêm với % chung của SP cùng giai đoạn:
    // SP chung X% (chi ≥1tr) thì bộ test ≤ X−5% vẫn thắng, ngưỡng trong khoảng 35–40%
    const pk = b.product || "CV"
    const pt = [...D.camps.values()].filter((c) => c.prod === pk && !isXk(c.name)).reduce((a, c) => { const x = D.sum(c.id, b.state_since, asOf); a.s += x.s; a.ds += x.ds; return a }, { s: 0, ds: 0 })
    const winMax = pt.s >= 1_000_000 ? Math.min(40, Math.max(35, pctOf(pt.s, pt.ds) - 5)) : 35
    if (t.o >= 3 && p <= winMax) return { state: "WIN", since: asOf, extended: true, why: `Thắng — ${tagD}${winMax > 35 ? ` (SP chung ${fmtPct(pt.s, pt.ds)}, ngưỡng ${winMax}%)` : ""}` }
    if (dueStage === 0 && t.o > 0 && p <= 50) return { state: "TEST", since: b.state_since, extended: true, why: `Gia hạn test tới ngày phân phối 6 — ${tagD}` }
    if (dueStage === 1 && t.o > 0 && p <= 45) return { state: "TEST", since: b.state_since, extended: true, why: `Gia hạn lần 2 tới ngày phân phối 9 (bài thắng chậm) — ${tagD}` }
    return { state: "TRUOT", since: asOf, extended: false, why: `Trượt — ${tagD}` }
  }
  // WIN / SCALE / GIU1: theo 7 ngày gần nhất của cả bộ
  const w = D.sumSet(b.key, addD(asOf, -6), asOf), p = pctOf(w.s, w.ds)
  const tag = `7 ngày: chi ${vnd(w.s)}, ${w.o} đơn, ${fmtPct(w.s, w.ds)}`
  // WIN với extended=true = bộ vừa thắng test (đánh dấu ở nhánh TEST); hết 7 ngày thì thành WIN thường
  const fresh = b.state === "WIN" && b.extended && daysBetween(b.state_since, asOf) < FRESH_WIN_DAYS
  const scaleOk = (x: { o: number; s: number; ds: number }) => x.o >= 10 && pctOf(x.s, x.ds) <= 28
  const wPrev = D.sumSet(b.key, addD(asOf, -7), addD(asOf, -1))
  let next = "WIN"
  if (w.s >= 1_000_000 && (w.o === 0 || p > 50)) next = "NGHI"
  else if (w.s >= 1_000_000 && p > 35) next = "GIU1"
  // User 22/11: SCALE có độ trễ — ở lại SCALE tới khi 7 ngày >32%; lên SCALE phải đạt 2 đêm liền (7 ngày tới hôm nay và tới hôm qua), bộ vừa thắng chưa được lên
  else if (b.state === "SCALE") next = p > 32 ? "WIN" : "SCALE"
  else if (!fresh && scaleOk(w) && scaleOk(wPrev)) next = "SCALE"
  if (next === b.state) return fresh && next === "WIN" ? keep : (b.state === "WIN" && b.extended ? { state: "WIN", since: b.state_since, extended: false, why: `Hết 7 ngày đầu sau thắng test → Thắng 3 camp — ${tag}` } : keep)
  const why = next === "NGHI" ? `Nghỉ — ${tag}` : next === "SCALE" ? `Lên scale (2 đêm liền ≥10 đơn ≤28%) — ${tag}` : next === "GIU1" ? `Yếu, giữ 1 camp — ${tag}` : `Về thắng 3 camp — ${tag}`
  return { state: next, since: asOf, extended: false, why }
}

/** Bộ chưa có trong bảng → xếp lần đầu từ lịch sử. */
function initState(key: string, D: BoData, asOf: string): { state: string; since: string; why: string } | null {
  const s = D.sets.get(key)!; const camps = s.camps.map((c) => D.camps.get(c)!)
  const all = D.sumSet(key, addD(asOf, -DATA_DAYS), asOf)
  const running = camps.some((c) => c.fb_status === "ACTIVE" || (c.last && c.last >= addD(asOf, -1)))
  const first = camps.map((c) => c.first).filter(Boolean).sort()[0] as string | undefined
  if (running) {
    // Bộ mới / ít số liệu (<5 đơn cả kỳ) → chấm như test từ ngày chạy đầu, không xếp thẳng vào thắng
    if (first && (first >= addD(asOf, -6) || all.o < 5)) return { state: "TEST", since: first, why: "Bộ mới / ít số liệu đang chạy → chấm như test" }
    return { state: "WIN", since: asOf, why: "Bộ đang chạy → xếp theo 7 ngày" }
  }
  if (all.s < 300_000) return null
  if (all.o >= 10 && pctOf(all.s, all.ds) <= 33 && all.s >= 2_000_000)
    return { state: "QUEUE", since: asOf, why: `Bộ từng thắng (${DATA_DAYS} ngày: ${all.o} đơn ${fmtPct(all.s, all.ds)}) lâu chưa chạy → chờ test lại` }
  return { state: "TRUOT", since: asOf, why: `Bộ cũ không đủ thắng (${all.o} đơn ${fmtPct(all.s, all.ds)})` }
}

async function syncBoTable(D: BoData, asOf: string, dry: boolean): Promise<Map<string, BoRow>> {
  const pool = getPool()
  const { rows } = await pool.query(`SELECT key, name, page_id, posts, state, state_since::text, extended, locked, note, prio, product FROM cv_bo`)
  const M = new Map<string, BoRow>(rows.map((r: any) => [r.key, r]))
  for (const s of D.sets.values()) {
    if (M.has(s.key) || !ON.has(s.prod)) continue
    const st = initState(s.key, D, asOf); if (!st) continue
    const row: BoRow = { key: s.key, name: s.name, page_id: s.page, posts: s.posts, state: st.state, state_since: st.since, extended: false, locked: false, note: st.why, product: s.prod }
    // Bảng bộ là trạng thái (không phải thao tác FB) — ghi cả khi chạy thử để xem trước được (trừ preview)
    if (!previewSink) await pool.query(`INSERT INTO cv_bo (key, name, page_id, posts, state, state_since, note, product) VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8) ON CONFLICT (key) DO NOTHING`,
      [row.key, row.name, row.page_id, JSON.stringify(row.posts), row.state, row.state_since, row.note, row.product])
    await logRow({ action: "state", bo_key: s.key, reason: `${PROD.get(s.prod)?.label}: ${s.name}: xếp lần đầu ${STATE_LABEL[st.state]} — ${st.why}`, dry })
    M.set(s.key, row)
  }
  return M
}

// ── Lên camp mới bằng bài cũ ─────────────────────────────────────────────────
// User 21/11 (phân tích _cap3_*.mjs): 1 bộ tối đa PER_ACC_MAX camp đang chạy trên 1 tài khoản (tổng bộ vẫn theo TARGET, Scale 6).
// Bỏ luật cũ "bộ từng chạy ở TK nào chỉ lên ở TK đó" (khiến bộ chỉ từng chạy ADS344 không bao giờ sang TK khác).
// Chọn: TK đủ tệp loại trừ + không đỏ + bộ đang có <PER_ACC_MAX camp; ưu tiên TK bộ đang có <2 camp, rồi theo thứ tự P.accounts.
export const PER_ACC_MAX = 3
async function pickAccount(setKey: string, D: BoData, boAcc: (setKey: string, accId: string) => number, excl: any[], P: Prod, skip: string[] = []): Promise<{ code: string; id: string } | null> {
  const mine = P.accounts.filter((k) => !skip.includes(k)).map((k) => [k, ACCOUNTS[k]] as [string, string]).filter(([, id]) => !!id)
  const ok = mine.filter(([, id]) => exclusionsFor(excl, id, P.pixel))
  if (!ok.length) return null
  const { rows: health } = await getPool().query(
    `SELECT DISTINCT ON (account_id) account_id, muc, ma_van_de FROM fb_account_health WHERE checked_at > now() - interval '6 hours' ORDER BY account_id, checked_at DESC`)
    .catch(() => ({ rows: [] as any[] }))
  const red = new Set(health.filter((h: any) => h.muc === "do").map((h: any) => String(h.account_id).replace(/^act_/, "")))
  const cand = ok.filter(([, id]) => !red.has(id.replace(/^act_/, "")) && boAcc(setKey, id) < PER_ACC_MAX)
  if (!cand.length) return null
  cand.sort((a, b) => (boAcc(setKey, a[1]) >= 2 ? 1 : 0) - (boAcc(setKey, b[1]) >= 2 ? 1 : 0) || P.accounts.indexOf(a[0]) - P.accounts.indexOf(b[0]))
  return { code: cand[0][0], id: cand[0][1] }
}

function exclusionsFor(excl: any[], acc: string, pixel: string, posKind?: string) {
  const px = excl.find((a) => a.account_id === acc && a.kind === "pixel_cr180" && a.pixel_id === pixel)
  const blk = excl.find((a) => a.account_id === acc && a.kind === "chan_pos")
  if (!px || !blk) return null
  // User 9/11: loại thêm khách đã có đơn POS của SP (cv_pos / kgv_pos / tdh_pos) — chưa có tệp thì vẫn lên với 2 tệp bắt buộc
  const pos = posKind ? excl.find((a) => a.account_id === acc && a.kind === posKind && a.audience_id) : null
  return [{ id: px.audience_id }, { id: blk.audience_id }, ...(pos ? [{ id: pos.audience_id }] : [])]
}

async function launchCamp(o: { bo: BoRow; acc: { code: string; id: string }; start: string; suffix: string; kieu: "test" | "nhan"; reason: string
  excl: any[]; dry: boolean }): Promise<string | null> {
  const { bo, acc, start, dry } = o
  const P = PROD.get(bo.product || "CV")!
  const posts: { post: string; vd: string }[] = Array.isArray(bo.posts) ? bo.posts : []
  const [, m, d] = start.split("-"); const dm = `${+d}/${+m}`
  const setName = "VD" + posts.map((p) => String(p.vd).replace(/^VD/i, "")).join("")
  const name = `${P.sku}_${dm}_${MKT_NEW}_${P.product}_${acc.code}_${PAGE_CODE[bo.page_id] || "PAGE"}_${setName}_30ALL_${o.suffix}`
  const excluded = exclusionsFor(o.excl, acc.id, P.pixel, P.posKind)
  const detail = { account: acc.code, start, posts, kieu: o.kieu }
  if (!excluded) { await logRow({ action: "loi", bo_key: bo.key, reason: `Không lên được ${name}: tài khoản thiếu tệp loại trừ`, dry, ok: false }); return null }
  if (dry) { await logRow({ action: "len", bo_key: bo.key, camp: { id: "", name, acc: acc.id, bo: bo.key, first: null, last: null }, new_budget: BASE, reason: o.reason, detail, dry }); return "dry" }
  let campId: string | null = null
  try {
    const creatives: { vd: string; id: string; post: string }[] = []
    for (const p of posts) {
      const cr = await fb("POST", `/${acc.id}/adcreatives`, { name: `CR_${p.vd}_${dm}`, object_story_id: p.post, url_tags: UTM })
      creatives.push({ vd: p.vd, id: cr.id, post: p.post })
    }
    const camp = await fb("POST", `/${acc.id}/campaigns`, { name, objective: "OUTCOME_SALES", status: "PAUSED", special_ad_categories: [],
      daily_budget: BASE, bid_strategy: "LOWEST_COST_WITHOUT_CAP" })
    campId = camp.id
    const adset = await fb("POST", `/${acc.id}/adsets`, { name: setName, campaign_id: camp.id, billing_event: "IMPRESSIONS", optimization_goal: "OFFSITE_CONVERSIONS",
      promoted_object: { pixel_id: P.pixel, custom_event_type: "COMPLETE_REGISTRATION", smart_pse_enabled: false },
      // User 9/11: gợi ý đối tượng tuổi 30–65+ (Advantage+ giữ khung 25–65) + loại trừ khách hiện có ở "Chiến lược vòng đời khách hàng"
      targeting: { geo_locations: { countries: ["VN"], location_types: ["home", "recent"] }, age_min: 25, age_max: 65, age_range: [30, 65], targeting_automation: { advantage_audience: 1 },
        excluded_custom_audiences: excluded, brand_safety_content_filter_levels: ["FACEBOOK_RELAXED", "AN_RELAXED"] }, // user 21/11: chảo vàng/kệ/hộp GIỮ Audience Network (bỏ AN chỉ áp lịch toán)
      ad_set_goal: { type: 2, existing_customers_exclusions: excluded.map((x) => x.id) },
      attribution_spec: [{ event_type: "CLICK_THROUGH", window_days: 7 }, { event_type: "VIEW_THROUGH", window_days: 1 }, { event_type: "ENGAGED_VIDEO_VIEW", window_days: 1 }],
      start_time: `${start}T05:00:00+0700`, status: "ACTIVE" })
    for (const c of creatives) await fb("POST", `/${acc.id}/ads`, { name: `${c.vd} - ${c.post.split("_")[1]}`, adset_id: adset.id, creative: { creative_id: c.id }, status: "ACTIVE" })
    await fb("POST", `/${camp.id}`, { status: "ACTIVE" })
    await getPool().query(`INSERT INTO cv_bo_camp (campaign_id, bo_key, campaign_name, launched) VALUES ($1,$2,$3,true) ON CONFLICT (campaign_id) DO NOTHING`, [camp.id, bo.key, name])
    const seeding: string[] = []
    for (const p of posts) { const r = await seedPost({ post_id: p.post, product_code: P.sku, link: P.link, by: "cv-bo" }).catch((e: any) => ({ status: "lỗi " + e.message })); seeding.push(String((r as any).status)) }
    await registerLaunch({ campaign_id: camp.id, campaign_name: name, product_code: P.sku, mkt_name: MKT_NEW, account_id: acc.id, page_id: bo.page_id,
      mode: o.kieu, videos: posts.map((p) => p.vd), post_ids: posts.map((p) => p.post), start_at: `${start}T05:00:00+07:00`, exclusions: excluded, seeding, reason: o.reason }, "cv-bo").catch(() => {})
    await logRow({ action: "len", bo_key: bo.key, camp: { id: camp.id, name, acc: acc.id, bo: bo.key, first: null, last: null }, new_budget: BASE, reason: o.reason, detail: { ...detail, seeding }, dry })
    return camp.id
  } catch (e: any) {
    await logRow({ action: "loi", bo_key: bo.key, camp: campId ? { id: campId, name, acc: acc.id, bo: bo.key, first: null, last: null } : null,
      reason: `Lỗi lên camp ${name}${campId ? " (camp đã tạo, đang TẮT — xem lại tay)" : ""}`, error: e.message, dry, ok: false })
    return null
  }
}

// ── Trong ngày (6h–20h): tăng / tắt kiểu Xuân ───────────────────────────────
/** Campaign created on FB at most 2 days before `today` (VN date). Unknown → false (do not cut). */
async function isFreshCamp(id: string, today: string) {
  const j = await fb("GET", `/${id}?fields=created_time`).catch(() => ({}))
  const t = Date.parse(j?.created_time || "")
  if (!t) return false
  const born = new Date(t + 7 * 3600e3).toISOString().slice(0, 10)
  return born >= addD(today, -2)
}

export async function runCheck(st: CvBoSetting, D?: BoData) {
  const dry = st.dry_run
  D = D || await loadData()
  const { hour } = vnNow(), today = D.today
  if (hour < 6 || hour > 20) return { actions: 0, note: "ngoài 6h–20h" }
  const active = [...D.camps.values()].filter((c) => inScope(c) && c.fb_effective === "ACTIVE" && !c.retired)
  const pausedToday = new Set((await loggedToday("tat", today, dry)).map((r) => r.campaign_id))
  const raisedToday = new Map<string, number>()
  for (const r of await loggedToday("tang", today, dry)) raisedToday.set(r.campaign_id, Math.max(raisedToday.get(r.campaign_id) || 0, Date.parse(r.created_at)))
  const rows: any[] = []
  const totP = new Map<string, { s: number; ds: number }>() // lỗ ngày tính riêng từng SP
  for (const c of active) {
    const j = await fb("GET", `/${c.id}/insights?date_preset=today&fields=spend,impressions,inline_link_clicks,actions`).catch(() => ({}))
    const r = j?.data?.[0] || {}
    const s = +r.spend || 0, lc = +r.inline_link_clicks || 0, imp = +r.impressions || 0
    const reg = +((r.actions || []).find((a: any) => /complete_registration/.test(a.action_type))?.value || 0)
    const o = D.ordersToday.get(c.id) || { o: 0, ds: 0 }
    const tp = totP.get(c.prod!) || { s: 0, ds: 0 }; if (!isXk(c.name)) { tp.s += s; tp.ds += o.ds }; totP.set(c.prod!, tp)
    rows.push({ c, s, o: o.o, ds: o.ds, p: pctOf(s, o.ds), cpc: lc ? s / lc : 99_000, cpm: imp ? (s / imp) * 1000 : 0, reg })
  }
  const dmP = new Map([...totP].map(([k, t]) => [k, dayMode(hour, t.s, t.ds)]))
  const tot = [...totP.values()].reduce((a, t) => ({ s: a.s + t.s, ds: a.ds + t.ds }), { s: 0, ds: 0 })
  const budgetSum = active.reduce((a, c) => a + (c.budget || 0), 0)
  let actions = 0
  for (const r of rows) {
    const c: CampInfo = r.c
    if (pausedToday.has(c.id)) continue // đã tắt hôm nay mà người bật lại → tôn trọng tới hết ngày
    const d = `chi ${vnd(r.s)}, ${r.o} đơn${r.o ? " " + Math.round(r.p) + "%" : ""}, ĐK FB ${r.reg}, CPC ${vnd(r.cpc)}`
    if (isXk(c.name)) {
      if (xkBad(c.name, r.s, r.o)) { await doStatus(c, "PAUSED", "tat", `Tắt tới hết ngày (kệ xả kho): ${r.o ? `${vnd(r.s / r.o)} tiền ads/đơn >200k` : `0 đơn dù chi ≥${vnd(xkOf(c.name).zeroSpend)}`} — ${d}`, dry, r); actions++ }
      continue // không áp luật % và không tự tăng ngân sách
    }
    // User 13/11 "kệ và hộp cần tắt sớm hơn": backtest kệ 58 ngày — 5 mốc dưới cắt phần chi về sau ra 48% (mốc cũ 42%).
    // Hộp: user 14/11 chốt (VD2208 162k 0 đơn CPC 18k vẫn chạy) — 0 đơn & chưa ĐK & chi ≥150k & CPC ≥13k → tắt
    // (mốc chung là 200k; backtest 13/11 từng ra phần chi bị cắt sớm 17% nhưng user chọn cắt).
    if (c.prod === "TDH" && r.o === 0 && r.reg === 0 && r.s >= 150_000 && r.cpc >= 13_000) {
      await doStatus(c, "PAUSED", "tat", `Tắt tới hết ngày (hộp): CPC ≥13k & chưa ĐK từ 150k — ${d}`, dry, r); actions++; continue
    }
    if (c.prod === "KGV") {
      const why = r.o === 0 && r.s >= 200_000 ? "0 đơn dù chi ≥200k"
        : r.o === 0 && r.reg === 0 && r.s >= 150_000 && r.cpc >= 20_000 ? "CPC ≥20k & chưa ĐK từ 150k"
        : r.o === 1 && r.s >= 400_000 && r.p > 50 ? "1 đơn mà chi ≥400k >50%"
        : r.o > 0 && r.s >= 600_000 && r.p > 50 ? "chi ≥600k mà >50%"
        : hour >= 12 && r.o > 0 && r.s >= 300_000 && r.p > 45 ? ">45% từ 12h" : ""
      if (why) { await doStatus(c, "PAUSED", "tat", `Tắt tới hết ngày (kệ): ${why} — ${d}`, dry, r); actions++; continue }
    }
    // User 22/11 "thêm luật này chạy thật luôn": chảo vàng, camp MỚI ngày chạy đầu, lúc 12h chi ≥100k & CPM >400k & CPC >10k → tắt tới hết ngày.
    // Backtest BACKTEST_TAT_SANG_2211.md phụ lục B (1/10–21/11): 63 camp-ngày, tiết kiệm 5,8tr, mất 8 đơn, phần cắt 90%, ròng +3,7tr
    // (T10 156%, T11 51%). Camp cũ KHÔNG áp (34%, không ổn định). Mới = ngày đầu có chi VÀ tạo trên FB ≤2 ngày.
    if (c.prod === "CV" && hour === 12 && (!c.first || c.first === today) && r.s >= 100_000 && r.cpm > 400_000 && r.cpc > 10_000
      && (await isFreshCamp(c.id, today))) {
      await doStatus(c, "PAUSED", "tat", `Tắt tới hết ngày (camp mới 12h): CPM ${vnd(r.cpm)} >400k & CPC >10k — ${d}`, dry, r); actions++; continue
    }
    if (r.o === 0 && r.reg === 0 && r.s >= 200_000 && (r.cpc >= 13_000 || r.s >= 300_000)) {
      await doStatus(c, "PAUSED", "tat", `Tắt tới hết ngày: 0 đơn & chưa ĐK — ${d}`, dry, r); actions++; continue
    }
    // User 10/11 (S2 359k 1 ĐK 0 đơn, Q2 410k 2 ĐK): có ĐK mà vẫn 0 đơn tới 300k → tắt
    if (r.o === 0 && r.s >= 300_000) {
      await doStatus(c, "PAUSED", "tat", `Tắt tới hết ngày: 0 đơn dù chi ≥300k — ${d}`, dry, r); actions++; continue
    }
    // User 10/11 (hộp nhựa VD47 168k CPC 84k): CPC quá cao & chưa ĐK → tắt sớm từ 150k
    if (r.o === 0 && r.reg === 0 && r.s >= 150_000 && r.cpc >= 30_000) {
      await doStatus(c, "PAUSED", "tat", `Tắt tới hết ngày: CPC ≥30k & chưa ĐK — ${d}`, dry, r); actions++; continue
    }
    // User 10/11 (NH1 1,43tr 53% lúc 12h): chi lớn lỗ nặng → tắt không đợi 15h
    if (r.o > 0 && r.s >= 800_000 && r.p > 50) {
      await doStatus(c, "PAUSED", "tat", `Tắt tới hết ngày: chi ≥800k mà >50% — ${d}`, dry, r); actions++; continue
    }
    if (hour >= 15 && r.o > 0 && r.p > 45 && r.s >= 300_000) {
      await doStatus(c, "PAUSED", "tat", `Tắt tới hết ngày: >45% từ 15h — ${d}`, dry, r); actions++; continue
    }
    const b = c.budget || 0
    // User 10/11: 6h còn ngân sách >300k mà hôm nay chưa tăng → đêm qua không về nền (lỗi/chạy thử) → về 300k
    if (hour === 6 && b > BASE && !raisedToday.has(c.id)) {
      await doBudget(c, BASE, "reset", `6h về nền 300k (đang ${vnd(b)}, đêm qua chưa về nền)`, dry, r); actions++; continue
    }
    let nb = 0
    // User 13/11 "kệ và hộp tăng ít hơn": nấc nhỏ 300k→600k (≥3 đơn ≤20%) → 1tr (≥5 đơn ≤20%), trần 1tr.
    // Backtest: hộp mốc cũ ≥2 đơn ≤15% phần sau 44%, mốc ≥3 đơn ≤20% còn 32%; kệ 35%.
    // 14/12: chổi 3 giẻ cùng nấc nhỏ (backtest: sau khi đạt ≥3 đơn ≤20% phần chi còn lại trong ngày ra 30%)
    if (c.prod === "KGV" || c.prod === "TDH" || c.prod === "BCX") {
      if (b <= 400_000 && r.o >= 3 && r.p <= 20) nb = 600_000
      else if (b >= 550_000 && b < 900_000 && r.o >= 5 && r.p <= 20) nb = 1_000_000
    }
    else if (b <= 400_000 && r.o >= 2 && r.p <= 15) nb = 1_000_000
    else if (b >= 900_000 && b < 2_000_000 && r.o >= 4 && r.p <= 20) nb = 2_000_000
    else if (b >= 2_000_000 && b < 4_000_000 && r.o >= 6 && r.p <= 20) nb = 4_000_000
    if (!nb || nb <= b) continue
    // User 28/11 "1 ok": chỉ tăng khi CPC ≤20k. Backtest 10–27/11: tăng ở CPC ≤15k 67 lần ra 19%; >20k 4 lần 14–42%
    // (VIETMATE T2 27/11 tăng ở CPC 60k → 672k 2 đơn 42%).
    if (r.cpc > RAISE_CPC_MAX) continue
    if (dmP.get(c.prod!)?.stop_raise) continue // lỗ ngày ≥3tr (của SP): không tăng thêm
    if (budgetSum + (nb - b) > st.cap_total) continue
    const last = raisedToday.get(c.id)
    if (last && Date.now() - last < 120 * 60_000) continue
    // chạy thử: không ghi lặp cùng 1 nấc trong ngày
    if (dry && (await loggedToday("tang", today, true, c.id)).some((x) => +x.new_budget === nb)) continue
    await doBudget(c, nb, "tang", `Tăng ${vnd(b)} → ${vnd(nb)}: ${d}`, dry, r); actions++
  }
  return { actions, camps: rows.length, spend: tot.s, revenue: tot.ds }
}

// ── 23h: về nền, loại camp xấu 3 ngày, chấm bộ, lập kế hoạch 5h, lên camp mới ──
export async function runNight(st: CvBoSetting, userModule?: any) {
  const dry = st.dry_run
  const D = await loadData()
  const today = D.today, tomorrow = addD(today, 1)
  const pool = getPool()
  const scope = [...D.camps.values()].filter(inScope)
  const pausedToday = new Set((await loggedToday("tat", today, dry)).map((r) => r.campaign_id))
  // User 10/11: camp người tắt tay hôm nay (đã chạy hôm nay, giờ đang tắt) xét như camp hệ thống tắt — về nền, chấm 3 ngày xấu, đủ luật thì 5h bật lại
  for (const c of scope) if (!c.retired && c.fb_status === "PAUSED" && D.sum(c.id, today, today).s > 0) pausedToday.add(c.id)
  const out: string[] = []

  // 1. Về nền 300k
  for (const c of scope) {
    if (c.fb_status !== "ACTIVE" && !pausedToday.has(c.id)) continue
    if ((c.budget || 0) > baseOf(c)) { await doBudget(c, baseOf(c), "reset", `23h về nền ${vnd(baseOf(c))} (đang ${vnd(c.budget || 0)})`, dry) }
  }
  // User 10/11: camp CŨ TỐT không theo trạng thái bộ — ngày gần nhất tốt thì được chạy; chỉ khi xấu 3 ngày liền mới nghỉ 2 ngày rồi bật lại.
  // Camp cũ tốt = chạy ≥7 ngày, 100 ngày ≥10 đơn, chi ≥2tr, ≤33% (cùng mốc "bộ từng thắng").
  const dayBad = (id: string, d: string) => { const x = D.sum(id, d, d); const nm = D.camps.get(id)?.name || ""; if (isXk(nm)) return xkBad(nm, x.s, x.o); return x.s >= 200_000 && (x.o === 0 || pctOf(x.s, x.ds) > 45) }
  const oldGood = (c: CampInfo) => {
    if (!c.first || c.first > addD(today, -7)) return false
    const x = D.sum(c.id, addD(today, -DATA_DAYS), today); return x.o >= 10 && x.s >= 2_000_000 && pctOf(x.s, x.ds) <= 33
  }
  const resting = (c: CampInfo) => !!c.rest_until && c.rest_until > today // còn nghỉ ngày mai
  const restBack = new Set<string>() // hết nghỉ → 5h mai bật lại
  // 2. Camp xấu 3 ngày liền → loại (không bật lại nữa); camp cũ tốt → nghỉ 2 ngày rồi bật lại
  for (const c of scope) {
    if (c.retired || !(c.fb_status === "ACTIVE" || pausedToday.has(c.id))) continue
    const bad = [0, 1, 2].every((k) => dayBad(c.id, addD(today, -k)))
    if (!bad) continue
    // User 10/11 (cách 1): đã nghỉ 2 ngày trong 14 ngày qua mà lại xấu 3 ngày liền → dừng hẳn như camp thường
    const restedRecently = !!c.rest_until && c.rest_until >= addD(today, -14)
    if (oldGood(c) && !restedRecently) {
      const until = addD(today, 2)
      c.rest_until = until
      if (!dry) await pool.query(`INSERT INTO cv_bo_camp (campaign_id, bo_key, campaign_name, rest_until) VALUES ($1,$2,$3,$4)
        ON CONFLICT (campaign_id) DO UPDATE SET rest_until = EXCLUDED.rest_until`, [c.id, c.bo, c.name, until])
      const why = `Camp cũ tốt xấu 3 ngày liền → nghỉ ${addD(today, 1)} và ${until}, 5h ${addD(until, 1)} bật lại`
      if (c.fb_status === "ACTIVE") await doStatus(c, "PAUSED", "tat", why, dry)
      else await logRow({ action: "tat", camp: c, reason: why, dry })
      out.push(`nghỉ 2 ngày ${c.name}`)
      continue
    }
    c.retired = true
    const rWhy = restedRecently ? `Camp cũ tốt đã nghỉ 2 ngày (tới ${c.rest_until}) mà lại xấu 3 ngày liền trong 14 ngày → dừng hẳn` : "Xấu 3 ngày liền"
    if (!dry) await pool.query(`INSERT INTO cv_bo_camp (campaign_id, bo_key, campaign_name, retired, retired_reason) VALUES ($1,$2,$3,true,$4)
      ON CONFLICT (campaign_id) DO UPDATE SET retired = true, retired_reason = EXCLUDED.retired_reason`, [c.id, c.bo, c.name, rWhy])
    await logRow({ action: "retire", camp: c, reason: `Loại camp: ${rWhy} (mỗi ngày chi ≥200k mà 0 đơn hoặc >45%)`, dry })
    if (c.fb_status === "ACTIVE") await doStatus(c, "PAUSED", "tat", "Loại camp xấu 3 ngày liền", dry)
    out.push(`loại ${c.name}`)
  }
  // 3. Chấm bộ
  const B = await syncBoTable(D, today, dry)
  for (const b of B.values()) {
    if (!ON.has(b.product || "CV")) continue
    const e = evalBo(b, D, today); if (!e) continue
    // Chạy thử: chỉ ghi "lẽ ra", không đổi trạng thái thật của bộ (camp không thật sự chạy theo kế hoạch)
    if (!dry) await pool.query(`UPDATE cv_bo SET state=$2, state_since=$3, extended=$4, note=$5, updated_at=now() WHERE key=$1`, [b.key, e.state, e.since, e.extended, e.why])
    await logRow({ action: "state", bo_key: b.key, reason: `${b.name}: ${STATE_LABEL[b.state]} → ${STATE_LABEL[e.state]} — ${e.why}`, dry })
    Object.assign(b, { state: e.state, state_since: e.since, extended: e.extended, note: e.why })
  }
  // 4–6. Theo từng SP đang bật (chảo vàng, kệ gia vị): ngày tốt/xấu, giới hạn camp mới & test tính riêng từng SP
  const excl = await listExclusions().catch(() => [])
  const aliveByAcc = new Map<string, number>()
  const isAlive = (c: CampInfo) => !c.retired && (c.fb_status === "ACTIVE" || resumeScheduled.has(c.id))
  const planBat: CampInfo[] = []
  // Camp hệ thống tắt hôm nay → mặc định bật lại 5h (trừ camp mới ≤2 ngày chưa từng có đơn)
  const resumeDefault = new Set<string>()
  const resumeScheduled = new Set<string>()
  // Camp người đã hẹn bật (Lịch hẹn camp, trước 6h sáng mai) → coi như sẽ chạy, không lên camp mới trùng (preview 9/11: 4VID S1 hẹn 5h vẫn bị lên mới)
  const { rows: sched } = await pool.query(
    `SELECT DISTINCT campaign_id FROM camp_schedule WHERE status = 'pending' AND deleted_at IS NULL AND action = 'activate' AND scheduled_at < $1::timestamptz`,
    [`${tomorrow}T06:00:00+07:00`]).catch(() => ({ rows: [] as any[] }))
  for (const r of sched) { const c = D.camps.get(String(r.campaign_id)); if (c && !c.retired && c.fb_status === "PAUSED" && inScope(c)) resumeScheduled.add(c.id) }
  for (const id of pausedToday) {
    const c = D.camps.get(id); if (!c || c.retired || c.fb_status !== "PAUSED" || !inScope(c)) continue
    const life = D.sum(id, addD(today, -DATA_DAYS), today)
    const age = c.created ? daysBetween(c.created, today) : 99
    if (age <= 2 && life.o === 0) {
      // User 11/11 (cách B): camp của bộ đang TEST được thêm 1 ngày — ngày 0 đơn đầu tiên vẫn bật lại 5h;
      // đã có 1 ngày chi ≥200k mà 0 đơn trước hôm nay → không bật (bộ tự trượt khi chi ≥300k/camp mà 0 đơn)
      const prev = D.sum(id, addD(today, -DATA_DAYS), addD(today, -1))
      const testSet = c.bo ? B.get(c.bo)?.state === "TEST" : false
      if (!testSet || prev.s >= 200_000) { out.push(`không bật lại (mới ${age} ngày, chưa có đơn${testSet ? ", đã hết lượt thêm 1 ngày" : ""}) ${c.name}`); continue }
      out.push(`camp test 0 đơn ngày đầu → cho thêm 1 ngày, 5h bật lại ${c.name}`)
    }
    if (resting(c)) continue
    resumeDefault.add(id)
  }
  for (const c of scope) {
    if (c.rest_until !== today || c.retired || c.fb_status !== "PAUSED" || resumeDefault.has(c.id)) continue
    restBack.add(c.id); resumeDefault.add(c.id); out.push(`hết nghỉ 2 ngày → 5h bật lại ${c.name}`)
  }
  // Camp được giữ chạy dù bộ nghỉ / thừa camp: camp cũ tốt (không đang nghỉ) hoặc vừa hết nghỉ
  const protect = (c: CampInfo) => !c.retired && !resting(c) && (oldGood(c) || restBack.has(c.id))
  const order = ["SCALE", "WIN", "GIU1", "TEST"]
  const pOf = (b: BoRow) => b.product || "CV"
  const w7pct = (k: string) => { const x = D.sumSet(k, addD(today, -6), today); return pctOf(x.s, x.ds) }
  const boAll = [...B.values()].filter((b) => order.includes(b.state) && !b.locked && ON.has(pOf(b)))
  // Camp không thuộc bộ nào trong danh sách vẫn tính vào trần max_camps
  const boCamps = new Set(boAll.flatMap((b) => D.sets.get(b.key)?.camps || []))
  let total = scope.filter((c) => !boCamps.has(c.id) && (isAlive(c) || resumeDefault.has(c.id))).length
  for (const id of resumeDefault) if (!boCamps.has(id)) planBat.push(D.camps.get(id)!)
  for (const c of scope) if (isAlive(c) || resumeDefault.has(c.id)) aliveByAcc.set(c.acc, (aliveByAcc.get(c.acc) || 0) + 1)
  // User 21/11: số camp của 1 bộ đang chạy (ACTIVE / sẽ bật 5h / có chi hôm qua–hôm nay) trên 1 tài khoản + camp lên mới đêm nay
  const boAccNew = new Map<string, number>()
  const boAcc = (setKey: string, accId: string) => {
    let n = boAccNew.get(setKey + "|" + accId) || 0
    for (const id of D.sets.get(setKey)?.camps || []) {
      const c = D.camps.get(id)
      if (!c || c.retired || c.acc !== accId) continue
      if (isAlive(c) || resumeDefault.has(c.id) || planBat.includes(c) || D.sum(c.id, addD(today, -1), today).s > 0) n++
    }
    return n
  }

  // Bộ không còn mục tiêu (NGHI/TRUOT/QUEUE) mà còn camp chạy → tắt; camp tắt hôm nay thì không bật lại
  for (const b of B.values()) {
    if (order.includes(b.state) || b.locked || b.state === "HOAN" || !ON.has(pOf(b))) continue
    for (const id of D.sets.get(b.key)?.camps || []) {
      const c = D.camps.get(id)!
      if (inScope(c) && protect(c)) { if (isAlive(c) || resumeDefault.has(c.id)) out.push(`giữ camp cũ tốt ${c.name} (bộ ${STATE_LABEL[b.state]})`); continue }
      resumeDefault.delete(id)
      const i = planBat.indexOf(c); if (i >= 0) planBat.splice(i, 1) // camp tắt trong ngày của bộ nghỉ: không bật lại 5h
      if (isAlive(c) && inScope(c)) { await doStatus(c, "PAUSED", "tat", `Bộ ${b.name} ${STATE_LABEL[b.state]} — tắt camp`, dry); out.push(`tắt ${c.name} (bộ ${STATE_LABEL[b.state]})`) }
    }
  }
  // User 9/11: không lên trùng bài MKT khác đang chạy (Kiên chạy hộp nhựa 0303.1…, VID24.6 kệ) — 3 ngày gần nhất có chi
  const { rows: busyRows } = await pool.query(
    `SELECT DISTINCT m.post_id, a.ad_account_id FROM mkt_ads_cost_ad a JOIN ad_video_map m ON m.ad_id = a.ad_id
      WHERE a.deleted_at IS NULL AND a.date >= $1::date AND a.spend > 0 AND NOT (a.mkt_name = ANY($2)) AND m.post_id IS NOT NULL`,
    [addD(today, -2), MKTS]).catch(() => ({ rows: [] as any[] }))
  const busyPosts = new Set<string>(busyRows.map((r: any) => String(r.post_id)))
  const busyAccByPost = new Map<string, Set<string>>()
  for (const r of busyRows as any[]) { const acc = "act_" + String(r.ad_account_id || "").replace(/^act_/, ""); const x = busyAccByPost.get(String(r.post_id)) || new Set<string>(); x.add(acc); busyAccByPost.set(String(r.post_id), x) }
  const postsOf = (b: BoRow): any[] => D.sets.get(b.key)?.posts || (Array.isArray((b as any).posts) ? (b as any).posts : [])
  const busyOf = (b: BoRow) => postsOf(b).map((p) => String(p.post)).filter((p) => busyPosts.has(p))
  // Tài khoản (act_…) mà MKT khác đang chạy bài của bộ — dùng cho SP trong BUSY_BY_ACC
  const busyAccOf = (b: BoRow) => { const s = new Set<string>(); for (const p of postsOf(b)) for (const a of busyAccByPost.get(String(p.post)) || []) s.add(a); return s }
  const accCodes = (s: Set<string>) => Object.entries(ACCOUNTS).filter(([, id]) => s.has(id)).map(([k]) => k)
  const accLabel = (s: Set<string>) => [...s].map((id) => Object.entries(ACCOUNTS).find(([, v]) => v === id)?.[0] || id).join(", ")
  const lenLogs = await loggedToday("len", today, dry)
  const testLogs = await loggedToday("state", today, dry, undefined, "%Chờ test → Đang test%")
  for (const P of PRODUCTS.filter((x) => ON.has(x.key))) {
    const ps = scope.filter((c) => c.prod === P.key && !isXk(c.name))
    const maxNew = prodNum(st, P.key, "max_new_day"), testMax = prodNum(st, P.key, "test_per_day")
    const tot = ps.reduce((a, c) => { const x = D.sum(c.id, today, today); a.s += x.s; a.ds += x.ds; return a }, { s: 0, ds: 0 })
    const wk = ps.reduce((a, c) => { const x = D.sum(c.id, addD(today, -6), today); a.s += x.s; a.ds += x.ds; return a }, { s: 0, ds: 0 })
    // Chi hôm nay <1tr (SP mới bật / đang ít camp) → chưa đủ mẫu để gọi là ngày xấu (preview 9/11: KGV 142k 0 đơn bị chặn lên mới)
    const goodDay = tot.s < 1_000_000 || pctOf(tot.s, tot.ds) <= st.bad_day_pct
    const weekStop = wk.s >= 3_000_000 && pctOf(wk.s, wk.ds) > st.week_stop_pct
    const allowNew = goodDay && !weekStop
    // User 12/11 (hướng 2, backtest _bt_huong2.mjs 1/8–9/11): sau ngày xấu, camp mới của bộ 7 ngày ≤30% ra 32% (18 camp)
    // ≈ sau ngày tốt 29%; bộ >30% ra 50% → ngày xấu chỉ cho bộ Scale/Thắng mạnh lên 1 camp/bộ, tổng BAD_NEW_MAX (chỉ chảo vàng)
    const badNew = !goodDay && !weekStop && P.key === "CV"
    out.push(`${P.label}: hôm nay chi ${vnd(tot.s)} ${fmtPct(tot.s, tot.ds)} → ${goodDay ? "ngày tốt" : badNew ? `ngày xấu: bật lại camp cũ; chỉ bộ Scale/Thắng 7 ngày ≤${BAD_STRONG_PCT}% được lên 1 camp mới (tối đa ${BAD_NEW_MAX})` : "ngày xấu: chỉ bật lại camp cũ, không lên mới"}${weekStop ? `; 7 ngày ${fmtPct(wk.s, wk.ds)} > ${st.week_stop_pct}% → dừng lên mới` : ""}`)

    // 5. Kế hoạch theo bộ
    const newToday = lenLogs.filter((r) => prodOf(r.campaign_name)?.key === P.key).length
    // User 9/11 (lần 2): bù camp cho bộ SCALE → WIN trước (chắc ăn hơn test), test dùng phần còn lại;
    // chỉ giữ chỗ 1 camp mới cho test để hàng chờ không đứng. Test tối đa test_per_day bộ/ngày.
    const testsDone = testLogs.filter((r) => pOf(B.get(r.bo_key) || ({} as BoRow)) === P.key).length
    const queued = [...B.values()].filter((b) => b.state === "QUEUE" && !b.locked && pOf(b) === P.key).length
    const fixedTest = isFixedTestDay(tomorrow)
    const reserveTest = allowNew && !fixedTest ? Math.min(queued, Math.max(0, 1 - testsDone)) : 0
    let newCount = newToday
    const boList = boAll.filter((b) => pOf(b) === P.key).sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state) || w7pct(a.key) - w7pct(b.key))
    for (const b of boList) {
      const target = targetOf(b, D, today)
      const sc = (D.sets.get(b.key)?.camps || []).map((id) => D.camps.get(id)!).filter(inScope)
      const alive = sc.filter((c) => isAlive(c) || resumeDefault.has(c.id))
      // Thừa → tắt camp kém nhất (7 ngày)
      const score = (c: CampInfo) => { const x = D.sum(c.id, addD(today, -6), today); return pctOf(x.s, x.ds) }
      alive.sort((a, c) => score(a) - score(c))
      // Trần max_camps chỉ chặn bật thêm / lên mới — KHÔNG tắt camp đang chạy của bộ khác (preview 9/11 định tắt VD131+133+134 S1)
      // Bộ đang test: không tắt bớt camp người lên tay để test (user 9/11 VD5+15 nhân 3) — chấm sau 3 ngày mới quyết
      const bonus = bonusThird(b, D, today)
      const camp7ok = (c: CampInfo) => { const x = D.sum(c.id, addD(today, -6), today); if (x.s > 0) return pctOf(x.s, x.ds) <= 30; const y = c.last ? D.sum(c.id, addD(c.last, -2), c.last) : x; return pctOf(y.s, y.ds) <= 30 }
      const keepN = b.state === "TEST" ? Math.max(target, alive.length) : target + (bonus && alive[target] && camp7ok(alive[target]) ? 1 : 0)
      const keep = alive.slice(0, keepN), extra = alive.slice(keepN)
      for (const c of extra) {
        if (protect(c)) { if (resumeDefault.has(c.id)) planBat.push(c); total++; out.push(`giữ camp cũ tốt ${c.name} (bộ ${b.name} thừa camp)`); continue }
        if (resumeDefault.has(c.id)) { resumeDefault.delete(c.id); continue }
        await doStatus(c, "PAUSED", "tat", `Bộ ${b.name} ${STATE_LABEL[b.state]}: thừa camp (giữ ${keepN}) — tắt camp kém nhất`, dry); out.push(`tắt thừa ${c.name}`)
      }
      for (const c of keep) if (resumeDefault.has(c.id)) planBat.push(c)
      total += keep.length
      // Suất camp thứ 3 (bonus) chỉ lấp bằng camp cũ bật lại có 7 ngày ≤30%, không lên mới
      const capOld = target + (bonus ? 1 : 0)
      let needOld = Math.min(capOld - keep.length, Math.max(0, st.max_camps - total))
      let need = Math.min(target - keep.length, Math.max(0, st.max_camps - total))
      if (needOld <= 0) continue
      const bz = busyOf(b)
      const byAcc = BUSY_BY_ACC.has(P.key)
      const bzAcc = bz.length && byAcc ? busyAccOf(b) : new Set<string>()
      if (bz.length && !byAcc) { out.push(`${b.name} không bù camp: bài ${bz.join(", ")} MKT khác đang chạy`); continue }
      if (bz.length) out.push(`${b.name}: MKT khác đang chạy bài ở ${accLabel(bzAcc)} → chỉ bù ở tài khoản khác`)
      // Thiếu → bật lại camp cũ của bộ trước (tắt ≤14 ngày, lần chạy gần nhất không quá 40%, không phải người vừa tắt)
      const R = ruleOf(P.key)
      const reviveMax = (b.state === "WIN" || b.state === "SCALE") ? R.reviveMaxPct : DEFAULT_RULE.reviveMaxPct
      const cands: CampInfo[] = []
      for (const c of sc) {
        if (keep.includes(c) || c.retired || c.fb_status !== "PAUSED" || !c.last || c.last < addD(today, -14)) continue
        if (bzAcc.has(c.acc)) continue
        const x = D.sum(c.id, addD(c.last, -2), c.last)
        if (reviveMax !== null && x.s > 0 && pctOf(x.s, x.ds) > reviveMax) continue
        cands.push(c)
      }
      cands.sort((a, c) => { const x = D.sum(a.id, addD(today, -DATA_DAYS), today), y = D.sum(c.id, addD(today, -DATA_DAYS), today); return pctOf(x.s, x.ds) - pctOf(y.s, y.ds) })
      let got = keep.length
      for (const c of cands) {
        if (needOld <= 0) break
        if (got >= target && !camp7ok(c)) continue // suất thứ 3: camp cũ phải ≤30%
        planBat.push(c); total++; got++; needOld--; aliveByAcc.set(c.acc, (aliveByAcc.get(c.acc) || 0) + 1)
        if (got >= target + 1) out.push(`bật camp thứ 3 (camp cũ ≤30%) cho ${b.name}: ${c.name}`)
      }
      need = Math.max(0, target - got)
      if (need <= 0) continue
      // Bộ đang TEST đã có camp chạy rồi (camp đó bị tắt, hết lượt bật lại) → không lên camp mới bằng chính bài vừa hỏng (11/11)
      if (b.state === "TEST" && sc.length > 0) { out.push(`${b.name} đang test, camp test không được bật lại → không lên mới, chờ chấm`); continue }
      // User 21/11 (backtest _nc2111_bt.mjs): camp lên mới của bộ trong 3 ngày gần nhất (đã chi ≥200k) đều 0 đơn hoặc >45% → ngừng bù, chỉ bật lại camp cũ
      const recentNew = sc.filter((c) => c.first && c.first >= addD(today, -3)).map((c) => D.sum(c.id, c.first!, today)).filter((x) => x.s >= 200_000)
      if (recentNew.length && recentNew.every((x) => x.o === 0 || pctOf(x.s, x.ds) > 45)) { out.push(`${b.name} ngừng bù camp mới: ${recentNew.length} camp mới 3 ngày qua đều 0 đơn hoặc >45%`); continue }
      // Vẫn thiếu → lên camp mới bằng bài cũ (ngày tốt: ≤ max_new_day/ngày của SP, ≤ PER_SET_NEW/bộ để không dồn hết suất vào 1 bộ — user 12/11)
      const w7s = D.sumSet(b.key, addD(today, -6), today)
      const strong = (b.state === "SCALE" || b.state === "WIN") && w7s.s >= BAD_STRONG_MIN && pctOf(w7s.s, w7s.ds) <= BAD_STRONG_PCT
      // User 22/11 (DANHGIA_9010_2211 mục e): bộ không phải test chỉ lên camp MỚI khi bộ 7 ngày ≥10 đơn & ≤28% và SP 7 ngày ≤30%
      // (bộ vừa thắng test miễn điều kiện của bộ, vẫn cần SP ≤30%); thiếu thì chỉ bật lại camp cũ
      const freshWin = b.state === "WIN" && b.extended && daysBetween(b.state_since, today) < FRESH_WIN_DAYS
      const spOk = R.newSpPct === null || pctOf(wk.s, wk.ds) <= R.newSpPct
      const boNewOk = b.state === "TEST" || ((freshWin || (w7s.o >= R.newBoMinOrders && pctOf(w7s.s, w7s.ds) <= R.newBoPct)) && spOk)
      if (!boNewOk) { out.push(`${b.name} không lên camp mới: bộ 7 ngày ${w7s.o} đơn ${fmtPct(w7s.s, w7s.ds)}, SP 7 ngày ${fmtPct(wk.s, wk.ds)} (cần bộ ≥${R.newBoMinOrders} đơn ≤${R.newBoPct}%${R.newSpPct === null ? "" : ` & SP ≤${R.newSpPct}%`})`); continue }
      const setMax = allowNew ? PER_SET_NEW : badNew && strong ? 1 : 0
      const cap = allowNew ? maxNew - reserveTest : Math.min(maxNew, BAD_NEW_MAX)
      let setNew = 0
      while (need > 0 && setNew < setMax && newCount < cap && total < st.max_camps) {
        const acc = await pickAccount(b.key, D, boAcc, excl, P, accCodes(bzAcc))
        if (!acc) { out.push(`không có tài khoản hợp lệ cho ${b.name}${bzAcc.size ? ` (trừ ${accLabel(bzAcc)} MKT khác đang chạy)` : ""}`); break }
        const id = await launchCamp({ bo: b, acc, start: tomorrow, suffix: `B${sc.length + 1 + (newCount - newToday)}`, kieu: b.state === "TEST" ? "test" : "nhan",
          reason: `Bộ ${b.name} ${STATE_LABEL[b.state]}: cần ${target} camp, đang có ${target - need}`, excl, dry })
        if (!id) break
        newCount++; setNew++; total++; need--; aliveByAcc.set(acc.id, (aliveByAcc.get(acc.id) || 0) + 1); boAccNew.set(b.key + "|" + acc.id, (boAccNew.get(b.key + "|" + acc.id) || 0) + 1)
        out.push(`lên mới ${b.name} ở ${acc.code}${allowNew ? "" : ` (ngày xấu, bộ 7 ngày ${fmtPct(w7s.s, w7s.ds)})`}`)
      }
      if (need > 0) out.push(`${b.name} còn thiếu ${need} camp (${setMax === 0 ? (badNew ? `ngày xấu, bộ 7 ngày ${fmtPct(w7s.s, w7s.ds)} chưa đủ mạnh` : "ngày xấu/dừng tuần")
        : newCount >= cap ? (allowNew ? "đủ " + maxNew + " camp mới/ngày" : "đủ " + BAD_NEW_MAX + " camp mới ngày xấu") : setNew >= setMax ? `đủ ${setMax} camp mới/bộ/đêm` : "chạm trần " + st.max_camps + " camp"})`)
    }
    // 6. Slot test bộ chờ (ngày tốt, hoặc đêm trước thứ 3/thứ 5 bất kể ngày; tối đa test_per_day bộ/ngày) — ưu tiên prio, rồi % lịch sử thấp
    let testsToday = testsDone
    const queue = [...B.values()].filter((b) => b.state === "QUEUE" && !b.locked && pOf(b) === P.key)
      .sort((a, b) => (Number(b.prio || 0) - Number(a.prio || 0)) || (() => { const x = D.sumSet(a.key, addD(today, -DATA_DAYS), today), y = D.sumSet(b.key, addD(today, -DATA_DAYS), today); return pctOf(x.s, x.ds) - pctOf(y.s, y.ds) })())
    for (const b of queue) {
      if (!(testsToday < testMax && total < st.max_camps && (fixedTest || (allowNew && newCount < maxNew)))) break
      const tByAcc = BUSY_BY_ACC.has(P.key)
      if (busyOf(b).length && !tByAcc) { out.push(`bỏ qua test ${b.name}: bài MKT khác đang chạy`); continue }
      const tBusy = tByAcc ? busyAccOf(b) : new Set<string>()
      const sc = (D.sets.get(b.key)?.camps || []).map((id) => D.camps.get(id)!)
      // User 28/11 "2 ok": tạm dừng test lại bộ từng thắng trên ADS342 (27/11 2/2 trượt, CPM 490k–1,1tr) — nhường chỗ test video mới
      const old = sc.filter((c) => !c.retired && c.fb_status === "PAUSED" && c.last && c.last >= addD(today, -14) && c.acc !== ACCOUNTS[RETEST_SKIP_ACC] && !tBusy.has(c.acc))
      let ok = false
      if (old.length) { planBat.push(old[0]); ok = true }
      else {
        const acc = await pickAccount(b.key, D, boAcc, excl, P, [RETEST_SKIP_ACC, ...accCodes(tBusy)])
        if (!acc) out.push(`không test lại ${b.name}: không có tài khoản hợp lệ ngoài ${RETEST_SKIP_ACC}`)
        if (acc) { ok = !!(await launchCamp({ bo: b, acc, start: tomorrow, suffix: `T${sc.length + 1}`, kieu: "test", reason: `Test lại bộ ${b.name} (từng thắng, lâu chưa chạy)`, excl, dry })); if (ok) { newCount++; aliveByAcc.set(acc.id, (aliveByAcc.get(acc.id) || 0) + 1); boAccNew.set(b.key + "|" + acc.id, (boAccNew.get(b.key + "|" + acc.id) || 0) + 1) } }
      }
      if (!ok) continue
      total++; testsToday++
      if (!dry) await pool.query(`UPDATE cv_bo SET state='TEST', state_since=$2, extended=false, note=$3, updated_at=now() WHERE key=$1`, [b.key, tomorrow, "Test lại 1 camp từ 5h"])
      await logRow({ action: "state", bo_key: b.key, reason: `${b.name}: Chờ test → Đang test (1 camp từ 5h ${tomorrow})`, dry })
      out.push(`test lại ${b.name}${fixedTest ? " (lịch test cố định thứ 3/thứ 5)" : ""}`)
    }
  }
  // 7. Danh sách bật lại 5h
  for (const c of planBat) await logRow({ action: "plan_bat", camp: c, date: tomorrow, reason: `5h bật lại ở 300k`, dry })
  out.push(`5h sẽ bật lại ${planBat.length} camp; tổng camp ngày mai ~${total}`)
  return { lines: out }
}

// ── 5h: bật lại theo kế hoạch ────────────────────────────────────────────────
export async function runMorning(st: CvBoSetting) {
  const dry = st.dry_run
  const D = await loadData()
  const plan = await loggedToday("plan_bat", D.today, dry)
  let n = 0
  for (const p of plan) {
    const c = D.camps.get(p.campaign_id); if (!c || c.retired) continue
    if (c.fb_status === "ACTIVE") continue
    await doStatus(c, "ACTIVE", "bat", `5h bật lại ở ${vnd(baseOf(c))} (theo kế hoạch 23h)`, dry); n++
  }
  return { resumed: n, planned: plan.length }
}

// ── 21h: báo Telegram ────────────────────────────────────────────────────────
export async function runSummary(st: CvBoSetting, userModule?: any) {
  const D = await loadData(false)
  const today = D.today
  const { rows: acts } = await getPool().query(
    `SELECT action, count(*)::int n FROM cv_bo_log WHERE date = $1 AND dry = $2 AND ok AND action IN ('tang','tat','bat','len','retire') GROUP BY 1`, [today, st.dry_run])
  const { rows: bos } = await getPool().query(`SELECT state, count(*)::int n FROM cv_bo WHERE product = ANY($1) GROUP BY 1`, [[...ON]])
  const scope = [...D.camps.values()].filter(inScope)
  const perP = PRODUCTS.filter((P) => ON.has(P.key)).map((P) => {
    const t = scope.filter((c) => c.prod === P.key).reduce((a, c) => { const x = D.sum(c.id, today, today); a.s += x.s; a.o += x.o; a.ds += x.ds; return a }, { s: 0, o: 0, ds: 0 })
    return `${P.label}: chi ${vnd(t.s)}, ${t.o} đơn, ${fmtPct(t.s, t.ds)}`
  })
  const A = Object.fromEntries(acts.map((r: any) => [r.action, r.n]))
  const text = `🍳 Bộ tự động (${PRODUCTS.filter((P) => ON.has(P.key)).map((P) => P.label).join(", ")}) ${today} tới 21h${st.dry_run ? " (CHẠY THỬ — chỉ ghi, chưa làm thật)" : ""}\n` +
    `${perP.join("\n")}\n` +
    `Thao tác: tăng ${A.tang || 0}, tắt ${A.tat || 0}, bật ${A.bat || 0}, lên mới ${A.len || 0}, loại ${A.retire || 0}\n` +
    `Bộ: ${bos.map((b: any) => `${STATE_LABEL[b.state] || b.state} ${b.n}`).join(", ")}\n` +
    `Chi tiết: /app/tu-scale?tab=bo`
  if (userModule) await notifyTelegramByEmail(userModule, await emailsForMkt(userModule, MKT_NEW), text, "auto_scale").catch(() => {})
  return { text }
}

// ── Điều phối theo giờ (cron 30 phút) ────────────────────────────────────────
export async function runCvBo(userModule?: any, force?: "check" | "night" | "morning" | "summary" | "preview") {
  const st = await getSetting()
  ON = new Set(PRODUCTS.filter((P) => prodOn(st, P.key)).map((P) => P.key))
  if (force === "preview") {
    // Xem trước lượt 23h với số liệu hiện tại: luôn chạy thử, không ghi DB, không gọi FB ghi
    previewSink = []
    try { const r = await runNight({ ...st, dry_run: true }); return { ...r, would: previewSink } } finally { previewSink = null }
  }
  if (!st.enabled && !force) return { skipped: "tắt" }
  const { date, hour } = vnNow()
  const once = async (mode: string, fn: () => Promise<any>) => {
    if (!force && (await loggedToday("run", date, st.dry_run, undefined, mode)).length) return null
    const r = await fn()
    // Chạy tay (force) không đánh dấu "đã chạy hôm nay" → lượt theo giờ của cron vẫn chạy bình thường
    if (!force) await logRow({ action: "run", reason: mode, detail: r, dry: st.dry_run })
    return r
  }
  if (force === "night" || (!force && hour === 23)) return once("night", () => runNight(st, userModule))
  if (force === "morning" || (!force && hour === 5)) return once("morning", () => runMorning(st))
  if (force === "summary" || (!force && hour === 21)) return once("summary", () => runSummary(st, userModule))
  if (force === "check" || (hour >= 6 && hour <= 20)) return runCheck(st)
  return { skipped: `giờ ${hour}` }
}

/** Danh sách bộ + số liệu cho trang /app/tu-scale?tab=bo */
export async function boOverview() {
  const D = await loadData()
  const today = D.today
  const { rows } = await getPool().query(`SELECT key, name, page_id, posts, state, state_since::text, extended, locked, note, prio, product, updated_at FROM cv_bo`)
  const sets = rows.map((b: any) => {
    const camps = (D.sets.get(b.key)?.camps || []).map((id) => D.camps.get(id)!).filter(Boolean)
    const w7 = D.sumSet(b.key, addD(today, -7), addD(today, -1)), all = D.sumSet(b.key, addD(today, -DATA_DAYS), addD(today, -1)), t = D.sumSet(b.key, today, today)
    return { ...b, product_label: PROD.get(b.product || "CV")?.label || b.product, page: PAGE_CODE[b.page_id] || b.page_id, target: targetOf(b, D, today), label: STATE_LABEL[b.state] || b.state,
      alive: camps.filter((c) => c.fb_status === "ACTIVE" && !c.retired).length, camps: camps.length,
      last: camps.map((c) => c.last).filter(Boolean).sort().pop() || null, today: t, w7, all }
  }).sort((a: any, b: any) => (TARGET[b.state] ?? 0) - (TARGET[a.state] ?? 0) || b.all.ds - a.all.ds)
  const { rows: logs0 } = await getPool().query(`SELECT * FROM cv_bo_log WHERE action <> 'run' ORDER BY created_at DESC LIMIT 500`)
  const boProd = new Map(rows.map((b: any) => [b.key, b.product || "CV"]))
  const logs = logs0.map((l: any) => ({ ...l, product: boProd.get(l.bo_key) || prodOf(l.campaign_name || "")?.key || null })) // tab con theo sản phẩm
  const setting = await getSetting()
  return { setting, sets, logs, today, products: PRODUCTS.map((P) => ({ key: P.key, label: P.label, on: prodOn(setting, P.key), accounts: P.accounts })) }
}
