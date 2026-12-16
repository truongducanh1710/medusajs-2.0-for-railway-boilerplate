/** Safety net for AI confirmation calls; the calls themselves are driven by webhooks (lib/voice-calls.ts). */
import { MedusaContainer } from "@medusajs/framework"
import { refreshWith, sweep } from "../lib/voice-calls"

export default async function voiceConfirmCalls(container: MedusaContainer) {
  await sweep(refreshWith(container)).catch((e: any) => console.error("[voice] sweep:", e.message))
}

export const config = { name: "voice-confirm-calls", schedule: "*/15 * * * *" }
