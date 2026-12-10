import { timingSafeEqual } from "crypto"
import { Pool } from "pg"
import { escapeHtml, mdToHtml } from "./_md"

// Shared loader + renderers for /api/test-san-pham (list) and
// /api/test-san-pham/<slug> (one report). Content is written through the backend
// /admin/product-test-reports API; this file only reads.

let _pool: Pool | null = null
export function getPool(): Pool {
  if (!_pool) _pool = new Pool({ connectionString: process.env.DATABASE_URL })
  return _pool
}

export const INDEX_SLUG = "_index"

export function keyMatches(given: string | null, expected: string): boolean {
  if (!given || !expected) return false
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

export const NO_INDEX_HEADERS = {
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "no-referrer",
}

const STATUS_VI: Record<string, string> = {
  draft: "Chuẩn bị test",
  testing: "Đang test",
  import_approved: "Kết luận: DUYỆT NHẬP",
  import_rejected: "Kết luận: KHÔNG NHẬP",
  not_viable: "Dừng trước khi test (giá vốn không ra giá bán)",
}

const num = (v: any): number | null => {
  if (v === null || v === undefined || v === "") return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
const money = (v: any) => (num(v) === null ? "—" : Math.round(num(v)!).toLocaleString("vi-VN") + "đ")
const int = (v: any) => (num(v) === null ? "—" : Math.round(num(v)!).toLocaleString("vi-VN"))
const pct = (v: number | null) => (v === null ? "—" : (v * 100).toFixed(1) + "%")
const ratio = (a: number, b: number) => (b > 0 ? a / b : null)
const dateVN = (v: any) => {
  if (!v) return ""
  const d = new Date(v)
  return isNaN(d.getTime()) ? String(v) : new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10)
}
const dateTimeVN = (v: any) => {
  if (!v) return ""
  const d = new Date(v)
  return isNaN(d.getTime()) ? String(v) : new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 16).replace("T", " ")
}

export async function loadReport(slug: string) {
  const pool = getPool()
  const { rows } = await pool.query(
    `SELECT * FROM product_test_report WHERE slug = $1 AND deleted_at IS NULL`,
    [slug],
  )
  const report = rows[0]
  if (!report) return null
  let bundle: any = null
  if (report.case_id) {
    const id = report.case_id
    const [c, p, pr, d, e] = await Promise.all([
      pool.query(`SELECT * FROM product_test_case WHERE id = $1 AND deleted_at IS NULL`, [id]),
      pool.query(`SELECT * FROM product_purchase_check WHERE case_id = $1 AND deleted_at IS NULL LIMIT 1`, [id]),
      pool.query(`SELECT * FROM product_test_proposal WHERE case_id = $1 AND deleted_at IS NULL LIMIT 1`, [id]),
      pool.query(`SELECT * FROM product_test_daily_result WHERE case_id = $1 AND deleted_at IS NULL ORDER BY test_date ASC, created_at ASC`, [id]),
      pool.query(`SELECT * FROM product_test_event WHERE case_id = $1 AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 50`, [id]),
    ])
    if (c.rows[0]) {
      bundle = { case: c.rows[0], purchase: p.rows[0] ?? null, proposal: pr.rows[0] ?? null, daily: d.rows, events: e.rows }
    }
  }
  return { report, bundle }
}

function totals(daily: any[]) {
  const t = { spend: 0, impressions: 0, clicks: 0, leads: 0, orders: 0, cancelled: 0, revenue: 0 }
  for (const r of daily) {
    t.spend += num(r.ad_spend) ?? 0
    t.impressions += num(r.impressions) ?? 0
    t.clicks += num(r.clicks) ?? 0
    t.leads += num(r.leads) ?? 0
    t.orders += num(r.orders) ?? 0
    t.cancelled += num(r.cancelled_orders) ?? 0
    t.revenue += num(r.revenue) ?? 0
  }
  return t
}

/** The live-data part (from the linked test case) as markdown, so HTML and AI views share one source. */
function caseMarkdown(bundle: any): string {
  if (!bundle) return ""
  const c = bundle.case
  const out: string[] = []
  out.push(`## Dữ liệu hồ sơ test (tự cập nhật từ hệ thống)`)
  out.push(`- Mã hồ sơ: **${c.code}** · Sản phẩm: **${c.product_name}**`)
  out.push(`- Trạng thái: **${STATUS_VI[c.status] ?? c.status}**`)
  out.push(`- MKT phụ trách: ${c.assignee_name || c.marketer_name}${c.purchaser_name ? ` · Mua hàng: ${c.purchaser_name}` : ""}`)
  if (c.final_decision || c.final_note) out.push(`- Kết luận cuối: ${c.final_decision ?? ""} ${c.final_note ? "— " + c.final_note : ""}`)

  const pr = bundle.proposal
  if (pr) {
    out.push(`\n### Đề xuất bán`)
    if (num(pr.sale_price) !== null) out.push(`- Giá bán: **${money(pr.sale_price)}**`)
    if (pr.usp) out.push(`- USP: ${pr.usp.replace(/\n+/g, " / ")}`)
    if (pr.promo_title) out.push(`- Tiêu đề khuyến mãi: ${pr.promo_title}`)
    if (pr.gift_name) out.push(`- Quà tặng: ${pr.gift_name}`)
    if (pr.landing_url) out.push(`- Landing: ${pr.landing_url}`)
    if (pr.reference_link) out.push(`- Link tham khảo: ${pr.reference_link}`)
    const tiers = Array.isArray(pr.combo_detail?.tiers) ? pr.combo_detail.tiers : null
    if (tiers?.length) {
      out.push(`\n| Combo | Số lượng | Giá bán | Quà kèm |\n|---|---|---|---|`)
      tiers.forEach((t: any, i: number) =>
        out.push(`| Gói ${i + 1} | ${int(t.qty)} | ${money(t.sale)} | ${(Array.isArray(t.gifts) ? t.gifts.map((g: any) => g?.name).filter(Boolean) : []).join(", ") || "—"} |`),
      )
    } else if (pr.combo_json) {
      out.push(`- Combo: ${String(pr.combo_json).replace(/\n+/g, " / ").slice(0, 600)}`)
    }
    if (pr.ad_content) out.push(`\n**Nội dung quảng cáo đề xuất:**\n> ${pr.ad_content.split("\n").join("\n> ")}`)
  }

  const p = bundle.purchase
  if (p) {
    out.push(`\n### Nguồn hàng & giá vốn`)
    if (p.supplier_name || p.supplier_link) out.push(`- Nhà cung cấp: ${p.supplier_name ?? ""} ${p.supplier_link ?? ""}`)
    if (num(p.source_price) !== null) out.push(`- Giá nguồn: ${num(p.source_price)!.toLocaleString("vi-VN")} ${p.currency ?? ""}${p.moq ? ` · MOQ ${int(p.moq)}` : ""}`)
    if (num(p.landed_price_per_unit) !== null) out.push(`- Giá vốn về kho / sản phẩm: **${money(p.landed_price_per_unit)}**`)
    if (p.conclusion) out.push(`- Kết luận mua hàng: ${p.conclusion}`)
  }

  const daily = bundle.daily
  out.push(`\n### Kết quả chạy test theo ngày`)
  if (!daily.length) {
    out.push(`_Chưa có số liệu chạy test._`)
  } else {
    const t = totals(daily)
    out.push(
      `**Tổng:** chi ${money(t.spend)} · ${int(t.leads)} tin nhắn/lead (giá ${money(ratio(t.spend, t.leads))}) · ${int(t.orders)} đơn (chi phí/đơn ${money(ratio(t.spend, t.orders))}) · doanh thu ${money(t.revenue)} · %CP ${pct(ratio(t.spend, t.revenue))} · huỷ ${pct(ratio(t.cancelled, t.orders))}`,
    )
    out.push(`\n| Ngày | Camp | Chi phí | Lead | Giá lead | Đơn | Chi phí/đơn | Doanh thu | %CP | MKT nhận định | Leader chấm |\n|---|---|---|---|---|---|---|---|---|---|---|`)
    for (const r of daily) {
      const s = num(r.ad_spend) ?? 0
      out.push(
        `| ${dateVN(r.test_date)} | ${r.campaign_name ?? ""} | ${money(r.ad_spend)} | ${int(r.leads)} | ${money(ratio(s, num(r.leads) ?? 0))} | ${int(r.orders)} | ${money(ratio(s, num(r.orders) ?? 0))} | ${money(r.revenue)} | ${pct(ratio(s, num(r.revenue) ?? 0))} | ${[r.mkt_decision, r.mkt_note].filter(Boolean).join(": ")} | ${[r.evaluation, r.leader_note].filter(Boolean).join(": ")} |`,
      )
    }
  }

  if (bundle.events.length) {
    out.push(`\n### Lịch sử hồ sơ (mới nhất trước)`)
    for (const e of bundle.events.slice(0, 20)) {
      out.push(`- ${dateTimeVN(e.created_at)} · ${e.action}${e.to_status ? ` → ${STATUS_VI[e.to_status] ?? e.to_status}` : ""}${e.comment ? ` — ${e.comment}` : ""}`)
    }
  }
  return out.join("\n")
}

function logMarkdown(log: any[]): string {
  if (!Array.isArray(log) || !log.length) return ""
  const rows = [...log].reverse().map((l) => `| ${l.date} | ${String(l.text).replace(/\|/g, "/").replace(/\n+/g, " ")} |`)
  return `## Nhật ký quyết định\n\n| Ngày | Quyết định / sự kiện |\n|---|---|\n${rows.join("\n")}`
}

/** Plain markdown for ?ai=1 — the whole report, top to bottom. */
export function reportMarkdown(data: { report: any; bundle: any }): string {
  const r = data.report
  const parts = [
    `# ${r.title}`,
    `Cập nhật: ${dateTimeVN(r.updated_at)} (giờ VN)${r.stage ? ` · Giai đoạn: ${r.stage}` : ""}`,
    r.summary ? `## Tóm tắt cho sếp\n\n${r.summary}` : "",
    caseMarkdown(data.bundle),
    ...(Array.isArray(r.sections) ? r.sections.map((s: any) => `## ${s.title}\n\n${s.body}`) : []),
    logMarkdown(r.log),
  ]
  return parts.filter(Boolean).join("\n\n") + "\n"
}

const CSS = `
*{box-sizing:border-box}body{margin:0;background:#f4f5f7;color:#1f2328;font:15px/1.6 -apple-system,Segoe UI,Roboto,Arial,sans-serif}
.wrap{max-width:1040px;margin:0 auto;padding:20px 16px 60px}
header h1{font-size:24px;margin:0 0 4px}.meta{color:#656d76;font-size:13px}
.badge{display:inline-block;background:#dafbe1;color:#116329;border-radius:999px;padding:2px 10px;font-size:12px;font-weight:600;margin-left:6px}
nav{background:#fff;border:1px solid #d0d7de;border-radius:10px;padding:10px 14px;margin:14px 0;font-size:14px}
nav a{color:#0969da;text-decoration:none;margin-right:14px;white-space:nowrap;display:inline-block}
section{background:#fff;border:1px solid #d0d7de;border-radius:10px;padding:6px 20px 14px;margin:14px 0}
section.summary{border-left:5px solid #1a7f37}
h2{font-size:19px;margin:14px 0 8px;padding-bottom:6px;border-bottom:1px solid #eaeef2}
h3{font-size:16px;margin:16px 0 6px}h4,h5,h6{font-size:15px;margin:12px 0 4px}
.tbl{overflow-x:auto;margin:8px 0}table{border-collapse:collapse;width:100%;font-size:13.5px}
th,td{border:1px solid #d0d7de;padding:6px 8px;text-align:left;vertical-align:top}th{background:#f6f8fa}
tr:nth-child(even) td{background:#fbfcfd}
blockquote{margin:8px 0;padding:6px 12px;border-left:4px solid #d0d7de;color:#424a53;background:#f6f8fa}
code{background:#eff1f3;padding:1px 5px;border-radius:4px;font-size:13px}
a{color:#0969da}ul,ol{padding-left:22px;margin:6px 0}li{margin:2px 0}
.ad{display:inline-block;vertical-align:top;width:340px;max-width:100%;margin:8px 12px 8px 0;background:#fff;border:1px solid #dadde1;border-radius:10px;overflow:hidden;box-shadow:0 1px 2px rgba(0,0,0,.08);font:14px/1.4 -apple-system,Segoe UI,Roboto,Arial,sans-serif}
.ad-meta{background:#f0f2f5;color:#65676b;font-size:12px;padding:6px 12px;border-bottom:1px solid #e4e6eb}
.ad-head{display:flex;gap:8px;align-items:center;padding:10px 12px 4px}.ad-head b{display:block;font-size:14px;color:#050505}.ad-head small{color:#65676b;font-size:12px}
.ad-av{flex:none;width:36px;height:36px;border-radius:50%;background:#1b5e20;color:#ffe27a;display:flex;align-items:center;justify-content:center;font-weight:700}
.ad-text{padding:4px 12px 10px;color:#050505;font-size:14px}
.ad-media{position:relative;background:#000}.ad-media img{display:block;width:100%;height:auto}
.ad-video:after{content:"▶";position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:56px;height:56px;border-radius:50%;background:rgba(0,0,0,.55);color:#fff;font-size:24px;display:flex;align-items:center;justify-content:center}
.ad-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;background:#f0f2f5;padding:10px 12px}.ad-foot small{display:block;color:#65676b;font-size:11px}.ad-foot b{font-size:14px;color:#050505}
.ad-cta{flex:none;background:#e4e6eb;color:#050505;font-weight:600;border-radius:6px;padding:7px 12px;font-size:13px}
.ad-link{display:block;padding:8px 12px;font-size:12.5px;border-top:1px solid #e4e6eb}
footer{color:#8c959f;font-size:12px;text-align:center;margin-top:24px}
`

export function htmlPage(title: string, body: string): string {
  return `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${escapeHtml(title)} — Phan Việt</title><style>${CSS}</style></head><body><div class="wrap">${body}<footer>Phan Việt · báo cáo nội bộ, không chia sẻ công khai</footer></div></body></html>`
}

export function reportHtml(data: { report: any; bundle: any }, aiHref: string): string {
  const r = data.report
  const blocks: { id: string; title: string; html: string; cls?: string }[] = []
  if (r.summary) blocks.push({ id: "tom-tat", title: "Tóm tắt cho sếp", html: mdToHtml(r.summary), cls: "summary" })
  const caseMd = caseMarkdown(data.bundle)
  if (caseMd) blocks.push({ id: "ho-so", title: "Dữ liệu hồ sơ test", html: mdToHtml(caseMd.replace(/^## .*\n/, "")) })
  for (const s of Array.isArray(r.sections) ? r.sections : []) {
    blocks.push({ id: `s-${s.key}`, title: s.title, html: mdToHtml(s.body) })
  }
  const logMd = logMarkdown(r.log)
  if (logMd) blocks.push({ id: "nhat-ky", title: "Nhật ký quyết định", html: mdToHtml(logMd.replace(/^## .*\n/, "")) })

  const status = data.bundle ? STATUS_VI[data.bundle.case.status] ?? data.bundle.case.status : r.stage
  const body =
    `<header><h1>${escapeHtml(r.title)}${status ? `<span class="badge">${escapeHtml(status)}</span>` : ""}</h1>` +
    `<div class="meta">Cập nhật ${escapeHtml(dateTimeVN(r.updated_at))} (giờ VN)${r.stage && data.bundle ? ` · Giai đoạn: ${escapeHtml(r.stage)}` : ""} · <a href="${escapeHtml(aiHref)}">Bản văn bản cho AI</a></div></header>` +
    `<nav>${blocks.map((b) => `<a href="#${b.id}">${escapeHtml(b.title)}</a>`).join("")}</nav>` +
    blocks.map((b) => `<section id="${b.id}" class="${b.cls ?? ""}"><h2>${escapeHtml(b.title)}</h2>${b.html}</section>`).join("")
  return htmlPage(r.title, body)
}
