import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { editSchedule, type ScheduleAction } from "../../../lib/voice-calls"
import { actorName } from "./_lib"

/** POST /admin/voice-schedule { order_id, action: goi_ngay|doi_gio|huy|chuyen_sale, due_at? } */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const b = (req.body ?? {}) as any
  if (!["goi_ngay", "doi_gio", "huy", "chuyen_sale"].includes(b.action)) return res.status(400).json({ error: "Thao tác không hợp lệ" })
  try {
    const error = await editSchedule(String(b.order_id ?? ""), b.action as ScheduleAction, b.due_at ? Date.parse(b.due_at) : null, await actorName(req))
    if (error) return res.status(400).json({ error })
    res.json({ ok: true })
  } catch (err: any) {
    res.status(500).json({ error: err.message })
  }
}
