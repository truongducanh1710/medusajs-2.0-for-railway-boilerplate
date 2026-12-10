import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ulid } from "ulid";
import { getPool } from "../../../lib/db";
import { apiError, getProductTestActor } from "../product-tests/_lib";
import {
  applyPatch,
  assertCaseExists,
  findReport,
  httpError,
  INDEX_SLUG,
  mapReport,
  newViewKey,
  SLUG_RE,
} from "./_lib";

/** GET /admin/product-test-reports — every report with its shareable link. */
export async function GET(_req: MedusaRequest, res: MedusaResponse) {
  try {
    const { rows } = await getPool().query(
      `SELECT * FROM product_test_report WHERE deleted_at IS NULL ORDER BY updated_at DESC`,
    );
    res.json({ reports: rows.map(mapReport) });
  } catch (error) {
    return apiError(res, error);
  }
}

/**
 * POST /admin/product-test-reports
 * { slug, title, case_id?, stage?, summary?, sections?, log? }
 * slug "_index" creates the key for the list page /api/test-san-pham.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  try {
    const actor = await getProductTestActor(req);
    if (!actor) return res.status(401).json({ error: "Unauthenticated" });
    const body: any = req.body || {};
    const slug = String(body.slug || "").trim().toLowerCase();
    if (slug !== INDEX_SLUG && !SLUG_RE.test(slug)) {
      throw httpError(400, "slug chỉ gồm chữ thường không dấu, số và dấu -");
    }
    const pool = getPool();
    if (await findReport(pool, slug)) throw httpError(409, "slug đã tồn tại");

    const base = { title: "", stage: null, summary: null, case_id: null, view_key: newViewKey(), sections: [], log: [] };
    const next = applyPatch(base, { title: body.title || slug, ...body, rotate_key: false });
    await assertCaseExists(pool, next.case_id);

    const { rows } = await pool.query(
      `INSERT INTO product_test_report (id, slug, title, case_id, view_key, stage, summary, sections, log, updated_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10) RETURNING *`,
      [
        `ptr_${ulid()}`, slug, next.title, next.case_id, next.view_key, next.stage, next.summary,
        JSON.stringify(next.sections), JSON.stringify(next.log), actor.email,
      ],
    );
    res.status(201).json({ report: mapReport(rows[0]) });
  } catch (error) {
    return apiError(res, error);
  }
}
