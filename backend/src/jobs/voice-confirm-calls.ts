/**
 * AI confirmation calls for phanviet.vn orders, every minute (rules: lib/voice-rules.ts).
 * Dials only when VOICE_CALL_MODE=live; ended calls (test calls included) are always closed.
 */
import { MedusaContainer } from "@medusajs/framework"
import { dialDue, finalizeEnded } from "../lib/voice-calls"

let running = false

export default async function voiceConfirmCalls(container: MedusaContainer) {
  if (running || !process.env.FIRETELL_API_KEY) return
  running = true
  const logger = container.resolve("logger") as any
  try {
    const sync = container.resolve("pancakeSyncModule") as any
    await finalizeEnded((id) => sync.refreshOrderFromPos(id))
    await dialDue()
  } catch (err: any) {
    logger?.error?.(`[voice] ${err.message}`)
  } finally {
    running = false
  }
}

export const config = { name: "voice-confirm-calls", schedule: "* * * * *" }
