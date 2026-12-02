import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import {
  apiError,
  getProductTestActor,
  PRODUCT_TEST_PERMS,
  requireActorPermission,
} from "../_lib";
import { getPool } from "../../../../lib/db";
import {
  computeAvgCost,
  lookupCost,
} from "../../gia-von/avg-cost/route";

// Feeds the gift picker in Tạm tính combo: active products from mkt_product
// with the same average unit cost the LNG report uses for gifts. Lives under
// product-tests (view perm) because MKT/Purchasing often lack page.gia-von.view.
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  try {
    const actor = await getProductTestActor(req);
    if (!actor) return res.status(401).json({ error: "Unauthenticated" });
    requireActorPermission(actor, PRODUCT_TEST_PERMS.view);
    const pool = getPool();
    const [{ rows }, avg] = await Promise.all([
      pool.query(
        `SELECT name, code FROM mkt_product WHERE active = true ORDER BY name ASC`,
      ),
      computeAvgCost(pool),
    ]);
    const items = rows.map((r: any) => ({
      code: r.code || null,
      name: String(r.name || ""),
      unit_cost: lookupCost(avg, r.code, r.name),
    }));
    return res.json({ items });
  } catch (error) {
    return apiError(res, error);
  }
}
