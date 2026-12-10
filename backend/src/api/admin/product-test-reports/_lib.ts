import { randomBytes } from "crypto";
import type { Pool } from "pg";

// A report is a free-form document (ordered markdown sections + a dated
// decision log) that can optionally be tied to a product_test_case. Writes are
// meant to be incremental so an AI or a staff member can add one finding at a
// time without resending the whole document.

export type ReportSection = { key: string; title: string; body: string };
export type ReportLogEntry = { date: string; text: string };

export const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,79}$/;
export const INDEX_SLUG = "_index";

export function newViewKey(): string {
  return randomBytes(12).toString("base64url");
}

export function httpError(status: number, message: string) {
  const error: any = new Error(message);
  error.status = status;
  return error;
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export function cleanSection(value: any): ReportSection {
  const key = text(value?.key, 60).toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]*$/.test(key)) {
    throw httpError(400, "section.key chỉ gồm chữ thường, số, - hoặc _");
  }
  return {
    key,
    title: text(value?.title, 200) || key,
    body: text(value?.body, 60_000),
  };
}

export function cleanLog(value: any): ReportLogEntry {
  const date = text(value?.date, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw httpError(400, "log.date phải dạng YYYY-MM-DD");
  }
  const entry = text(value?.text, 4_000);
  if (!entry) throw httpError(400, "log.text trống");
  return { date, text: entry };
}

export function mapReport(row: any) {
  if (!row) return null;
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    case_id: row.case_id,
    view_key: row.view_key,
    stage: row.stage,
    summary: row.summary,
    sections: Array.isArray(row.sections) ? row.sections : [],
    log: Array.isArray(row.log) ? row.log : [],
    updated_by: row.updated_by,
    created_at: row.created_at,
    updated_at: row.updated_at,
    public_path: `/api/test-san-pham${row.slug === INDEX_SLUG ? "" : "/" + row.slug}?key=${row.view_key}`,
  };
}

export async function findReport(pool: Pool, slug: string) {
  const { rows } = await pool.query(
    `SELECT * FROM product_test_report WHERE slug = $1 AND deleted_at IS NULL`,
    [slug],
  );
  return rows[0] ?? null;
}

export async function assertCaseExists(pool: Pool, caseId: string | null) {
  if (!caseId) return;
  const { rowCount } = await pool.query(
    `SELECT 1 FROM product_test_case WHERE id = $1 AND deleted_at IS NULL`,
    [caseId],
  );
  if (!rowCount) throw httpError(400, "case_id không tồn tại");
}

/**
 * Applies a PATCH body to a stored report. Supported fields:
 *   title, stage, summary, case_id (null to unlink)
 *   sections            replace the whole list
 *   upsert_sections     [{key,title,body}] replace by key, append new keys at the end
 *   remove_sections     [key]
 *   log                 replace the whole log
 *   append_log          [{date,text}]
 *   rotate_key          true → new view_key (old links stop working)
 */
export function applyPatch(current: any, body: any) {
  const next = {
    title: current.title as string,
    stage: current.stage as string | null,
    summary: current.summary as string | null,
    case_id: current.case_id as string | null,
    view_key: current.view_key as string,
    sections: (Array.isArray(current.sections) ? current.sections : []) as ReportSection[],
    log: (Array.isArray(current.log) ? current.log : []) as ReportLogEntry[],
  };

  if (body.title !== undefined) {
    next.title = text(body.title, 200);
    if (!next.title) throw httpError(400, "title trống");
  }
  if (body.stage !== undefined) next.stage = text(body.stage, 200) || null;
  if (body.summary !== undefined) next.summary = text(body.summary, 20_000) || null;
  if (body.case_id !== undefined) next.case_id = text(body.case_id, 60) || null;

  if (body.sections !== undefined) {
    if (!Array.isArray(body.sections)) throw httpError(400, "sections phải là mảng");
    next.sections = body.sections.map(cleanSection);
  }
  if (body.upsert_sections !== undefined) {
    if (!Array.isArray(body.upsert_sections)) throw httpError(400, "upsert_sections phải là mảng");
    for (const raw of body.upsert_sections) {
      const section = cleanSection(raw);
      const i = next.sections.findIndex((s) => s.key === section.key);
      if (i >= 0) next.sections[i] = section;
      else next.sections.push(section);
    }
  }
  if (body.remove_sections !== undefined) {
    const keys = new Set((Array.isArray(body.remove_sections) ? body.remove_sections : []).map(String));
    next.sections = next.sections.filter((s) => !keys.has(s.key));
  }
  const seen = new Set<string>();
  for (const s of next.sections) {
    if (seen.has(s.key)) throw httpError(400, `section.key trùng: ${s.key}`);
    seen.add(s.key);
  }

  if (body.log !== undefined) {
    if (!Array.isArray(body.log)) throw httpError(400, "log phải là mảng");
    next.log = body.log.map(cleanLog);
  }
  if (body.append_log !== undefined) {
    if (!Array.isArray(body.append_log)) throw httpError(400, "append_log phải là mảng");
    next.log = [...next.log, ...body.append_log.map(cleanLog)];
  }
  next.log.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  if (body.rotate_key === true) next.view_key = newViewKey();
  return next;
}
