import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { onFiretellEvent, refreshWith, secretOk } from "../../../lib/voice-calls"

/**
 * POST /hooks/firetell — call.ended and call.transcription.completed.
 * Answers at once: reading the transcript can outlast Firetell's 30s limit. A repeated event is
 * harmless (the call row is claimed once) and the 15-minute sweep redoes work a crash cut short.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  if (!secretOk(req.headers["x-voice-secret"])) return res.status(403).json({ error: "Forbidden" })
  const b = (req.body ?? {}) as any
  void onFiretellEvent(String(b.event ?? ""), b.data, refreshWith(req.scope))
    .catch((err: any) => console.error("[voice] webhook Firetell:", err.message))
  res.json({ ok: true })
}
