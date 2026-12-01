import { startAiTagging } from "../lib/content-video-tag"

/**
 * Mỗi đêm 03:40 giờ VN: AI gắn nhãn creative cho video mới chi ≥ 300k (tab /app/content-ads?tab=video, Phân tích nhãn).
 * Tối đa 80 video/đêm, Gemini flash. Tắt bằng env CONTENT_TAG_AI=off.
 */
export default async function contentVideoTagJob() {
  if (process.env.CONTENT_TAG_AI === "off") return
  try {
    const r = await startAiTagging(80)
    console.log(`[ContentVideoTag] started total=${r.total} pending=${r.pending}`)
  } catch (e: any) {
    console.error("[ContentVideoTag] error:", e.message)
  }
}

export const config = {
  name: "content-video-tag",
  schedule: "40 20 * * *",
}
