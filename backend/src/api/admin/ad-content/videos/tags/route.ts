import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { aiTagVideo, setTag } from "../../../../../lib/content-video-tag"
import { getAuthInfo } from "../../../marketing-video/_lib"

/** POST /admin/ad-content/videos/tags { video_id } — AI (Gemini) xem video và gắn nhãn; không ghi đè nhãn người đã sửa. */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const videoId = String((req.body as any)?.video_id || "")
  if (!/^\d+$/.test(videoId)) return res.status(400).json({ error: "video_id không hợp lệ" })
  try {
    return res.json({ video_id: videoId, ...(await aiTagVideo(videoId)) })
  } catch (err: any) {
    console.error("[ad-content/videos/tags]", err.message)
    return res.status(500).json({ error: err.message })
  }
}

/** PATCH /admin/ad-content/videos/tags { video_id, dim, value } — người gắn/sửa nhãn (value rỗng = xoá). */
export async function PATCH(req: MedusaRequest, res: MedusaResponse) {
  const b = (req.body as any) || {}
  try {
    const me = await getAuthInfo(req)
    await setTag(String(b.video_id || ""), String(b.dim || ""), b.value === null || b.value === undefined ? null : String(b.value), me?.email || "unknown")
    return res.json({ ok: true })
  } catch (err: any) {
    return res.status(400).json({ error: err.message })
  }
}
