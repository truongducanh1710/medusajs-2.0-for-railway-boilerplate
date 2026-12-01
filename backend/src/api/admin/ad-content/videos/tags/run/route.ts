import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { startAiTagging, tagRunStatus } from "../../../../../../lib/content-video-tag"

/** GET trạng thái lô gắn nhãn AI. POST { limit? } chạy nền cho video chi ≥ 300k chưa có nhãn AI (tốn phí Gemini). */
export async function GET(_req: MedusaRequest, res: MedusaResponse) {
  return res.json(await tagRunStatus())
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  try {
    const limit = Number((req.body as any)?.limit) || 400
    return res.json(await startAiTagging(limit))
  } catch (err: any) {
    return res.status(500).json({ error: err.message })
  }
}
