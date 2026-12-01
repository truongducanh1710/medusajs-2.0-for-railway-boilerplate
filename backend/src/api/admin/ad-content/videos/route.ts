import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { readContentVideos } from "../../../../lib/content-video"
import { loadTags, TAG_DIMS, tagRunStatus, TAG_MIN_SPEND } from "../../../../lib/content-video-tag"

/** GET /admin/ad-content/videos?from=YYYY-MM-DD&to=YYYY-MM-DD — chi, đơn, % chi phí + chỉ số bài + nhãn creative theo từng video. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  try {
    const q = req.query as Record<string, string | undefined>
    const data = await readContentVideos(q.from, q.to)
    const tags = await loadTags(data.rows.map((r) => r.video_id))
    const empty = { tags: {}, hook: null, reason: null, tagged_at: null, tag_error: null }
    return res.json({
      ...data,
      rows: data.rows.map((r) => ({ ...r, ...(tags.get(r.video_id) || empty) })),
      tag_dims: TAG_DIMS,
      tag_min_spend: TAG_MIN_SPEND,
      tag_run: await tagRunStatus(),
    })
  } catch (err: any) {
    console.error("[ad-content/videos]", err.message)
    return res.status(500).json({ error: err.message })
  }
}
