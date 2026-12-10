import { NextRequest, NextResponse } from "next/server"
import { escapeHtml } from "../_md"
import {
  htmlPage,
  INDEX_SLUG,
  keyMatches,
  loadReport,
  NO_INDEX_HEADERS,
  reportHtml,
  reportMarkdown,
} from "../_report"

export const dynamic = "force-dynamic"

/**
 * GET /api/test-san-pham/<slug>?key=<view_key>
 * Public product-test report, no login — the key in the link is the only gate.
 *   ?ai=1  plain markdown of the whole report (for handing to another AI)
 * Wrong/missing key answers 404 so the slug's existence is not revealed.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const { searchParams } = new URL(req.url)
  const key = searchParams.get("key")
  const notFound = () =>
    new NextResponse(htmlPage("Không tìm thấy", "<h1>Không tìm thấy báo cáo</h1><p>Link sai hoặc đã hết hiệu lực.</p>"), {
      status: 404,
      headers: { "Content-Type": "text/html; charset=utf-8", ...NO_INDEX_HEADERS },
    })

  try {
    if (!slug || slug === INDEX_SLUG) return notFound()
    const data = await loadReport(slug)
    if (!data || !keyMatches(key, data.report.view_key)) return notFound()

    if (searchParams.get("ai") === "1" || searchParams.get("format") === "md") {
      return new NextResponse(reportMarkdown(data), {
        headers: { "Content-Type": "text/markdown; charset=utf-8", ...NO_INDEX_HEADERS },
      })
    }
    const aiHref = `/api/test-san-pham/${encodeURIComponent(slug)}?key=${encodeURIComponent(key!)}&ai=1`
    return new NextResponse(reportHtml(data, aiHref), {
      headers: { "Content-Type": "text/html; charset=utf-8", ...NO_INDEX_HEADERS },
    })
  } catch (error: any) {
    console.error("[test-san-pham] report failed", error)
    return new NextResponse(htmlPage("Lỗi", `<h1>Lỗi tải báo cáo</h1><p>${escapeHtml(error?.message || "")}</p>`), {
      status: 500,
      headers: { "Content-Type": "text/html; charset=utf-8", ...NO_INDEX_HEADERS },
    })
  }
}
