import type { MedusaRequest } from "@medusajs/framework/http"
import { Modules } from "@medusajs/framework/utils"

export async function actorName(req: MedusaRequest): Promise<string> {
  const id = (req as any).auth_context?.actor_id
  const u: any = id ? await req.scope.resolve(Modules.USER).retrieveUser(id, { select: ["email", "first_name", "last_name"] }).catch(() => null) : null
  return [u?.first_name, u?.last_name].filter(Boolean).join(" ") || u?.email || "Web"
}
