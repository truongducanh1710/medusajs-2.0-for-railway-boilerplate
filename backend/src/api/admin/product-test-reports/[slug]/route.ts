import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { getPool } from "../../../../lib/db";
import { apiError, getProductTestActor } from "../../product-tests/_lib";
import { applyPatch, assertCaseExists, findReport, mapReport } from "../_lib";

/** GET /admin/product-test-reports/:slug */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  try {
    const row = await findReport(getPool(), req.params.slug);
    if (!row) return res.status(404).json({ error: "Không tìm thấy báo cáo" });
    res.json({ report: mapReport(row) });
  } catch (error) {
    return apiError(res, error);
  }
}

/** PATCH /admin/product-test-reports/:slug — see applyPatch() for the body. */
export async function PATCH(req: MedusaRequest, res: MedusaResponse) {
  try {
    const actor = await getProductTestActor(req);
    if (!actor) return res.status(401).json({ error: "Unauthenticated" });
    const pool = getPool();
    const current = await findReport(pool, req.params.slug);
    if (!current) return res.status(404).json({ error: "Không tìm thấy báo cáo" });

    const next = applyPatch(current, req.body || {});
    await assertCaseExists(pool, next.case_id);
    const { rows } = await pool.query(
      `UPDATE product_test_report
          SET title=$2, stage=$3, summary=$4, case_id=$5, view_key=$6,
              sections=$7::jsonb, log=$8::jsonb, updated_by=$9, updated_at=now()
        WHERE id=$1 RETURNING *`,
      [
        current.id, next.title, next.stage, next.summary, next.case_id, next.view_key,
        JSON.stringify(next.sections), JSON.stringify(next.log), actor.email,
      ],
    );
    res.json({ report: mapReport(rows[0]) });
  } catch (error) {
    return apiError(res, error);
  }
}

/** DELETE /admin/product-test-reports/:slug — soft delete, the link stops working. */
export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  try {
    const { rowCount } = await getPool().query(
      `UPDATE product_test_report SET deleted_at = now() WHERE slug = $1 AND deleted_at IS NULL`,
      [req.params.slug],
    );
    if (!rowCount) return res.status(404).json({ error: "Không tìm thấy báo cáo" });
    res.json({ deleted: true });
  } catch (error) {
    return apiError(res, error);
  }
}
