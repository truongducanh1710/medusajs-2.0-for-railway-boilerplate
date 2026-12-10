import { NextRequest, NextResponse } from "next/server"
import { escapeHtml } from "./_md"
import { getPool, htmlPage, INDEX_SLUG, keyMatches, NO_INDEX_HEADERS } from "./_report"

export const dynamic = "force-dynamic"

const STATUS_VI: Record<string, string> = {
  draft: "Chuẩn bị test",
  testing: "Đang test",
  import_approved: "Duyệt nhập",
  import_rejected: "Không nhập",
  not_viable: "Dừng trước test",
}

/**
 * GET /api/test-san-pham?key=<key of the '_index' report row>
 * List of every product-test report with its own link. ?ai=1 for markdown.
 */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url)
  const key = searchParams.get("key")
  const headers = { ...NO_INDEX_HEADERS }
  try {
    const pool = getPool()
    const idx = await pool.query(
      `SELECT view_key FROM product_test_report WHERE slug = $1 AND deleted_at IS NULL`,
      [INDEX_SLUG],
    )
    if (!idx.rows[0] || !keyMatches(key, idx.rows[0].view_key)) {
      return new NextResponse(htmlPage("Không tìm thấy", "<h1>Không tìm thấy trang</h1>"), {
        status: 404,
        headers: { "Content-Type": "text/html; charset=utf-8", ...headers },
      })
    }

    const { rows } = await pool.query(
      `SELECT r.slug, r.title, r.stage, r.summary, r.view_key, r.updated_at, c.status AS case_status, c.code AS case_code
         FROM product_test_report r
         LEFT JOIN product_test_case c ON c.id = r.case_id AND c.deleted_at IS NULL
        WHERE r.deleted_at IS NULL AND r.slug <> $1
        ORDER BY r.updated_at DESC`,
      [INDEX_SLUG],
    )
    const items = rows.map((r: any) => ({
      ...r,
      href: `/api/test-san-pham/${r.slug}?key=${r.view_key}`,
      status: r.case_status ? STATUS_VI[r.case_status] ?? r.case_status : r.stage || "",
      updated: new Date(new Date(r.updated_at).getTime() + 7 * 3600_000).toISOString().slice(0, 16).replace("T", " "),
      teaser: String(r.summary || "").replace(/[#*>|`]/g, "").replace(/\s+/g, " ").trim().slice(0, 220),
    }))

    if (searchParams.get("ai") === "1") {
      const origin = new URL(req.url).origin
      const md =
        `# Danh sách báo cáo test sản phẩm — Phan Việt\n\n| Sản phẩm | Trạng thái | Cập nhật | Link (thêm &ai=1 để đọc dạng văn bản) |\n|---|---|---|---|\n` +
        items.map((i) => `| ${i.title} | ${i.status} | ${i.updated} | ${origin}${i.href} |`).join("\n") + "\n"
      return new NextResponse(md, { headers: { "Content-Type": "text/markdown; charset=utf-8", ...headers } })
    }

    const body =
      `<header><h1>Báo cáo test sản phẩm</h1><div class="meta">${items.length} sản phẩm · giờ VN</div></header>` +
      `<section><div class="tbl"><table><thead><tr><th>Sản phẩm</th><th>Trạng thái</th><th>Tóm tắt</th><th>Cập nhật</th></tr></thead><tbody>` +
      (items.length
        ? items.map((i) => `<tr><td><a href="${escapeHtml(i.href)}"><strong>${escapeHtml(i.title)}</strong></a>${i.case_code ? `<br><code>${escapeHtml(i.case_code)}</code>` : ""}</td><td>${escapeHtml(i.status)}</td><td>${escapeHtml(i.teaser)}</td><td>${escapeHtml(i.updated)}</td></tr>`).join("")
        : `<tr><td colspan="4">Chưa có báo cáo nào.</td></tr>`) +
      `</tbody></table></div></section>`
    return new NextResponse(htmlPage("Báo cáo test sản phẩm", body), {
      headers: { "Content-Type": "text/html; charset=utf-8", ...headers },
    })
  } catch (error: any) {
    console.error("[test-san-pham] list failed", error)
    return new NextResponse(htmlPage("Lỗi", `<h1>Lỗi</h1><p>${escapeHtml(error?.message || "")}</p>`), {
      status: 500,
      headers: { "Content-Type": "text/html; charset=utf-8", ...headers },
    })
  }
}
