import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { onFiretellEvent, refreshWith, secretOk } from "../../../lib/voice-calls"

/**
 * POST /hooks/firetell — call.ended and call.transcription.completed.
 * Answers only after the work is done: on an error Firetell retries (4 times), and a repeated
 * event is harmless because the call row is claimed once.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  if (!secretOk(req.headers["x-voice-secret"])) return res.status(403).json({ error: "Forbidden" })
  const b = (req.body ?? {}) as any
  try {
    await onFiretellEvent(String(b.event ?? ""), b.data, refreshWith(req.scope))
    res.json({ ok: true })
  } catch (err: any) {
    console.error("[voice] webhook Firetell:", err.message)
    res.status(500).json({ error: err.message })
  }
}
