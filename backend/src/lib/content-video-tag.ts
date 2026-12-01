import { getPool } from "./db"
import { askGeminiAboutVideo, saveTranscript } from "./content-video"
import { loadProducts, resolveProduct } from "./ad-content"

/**
 * Nhãn creative cho từng video FB (tab /app/content-ads?tab=video, mục "Phân tích nhãn").
 * Mục tiêu: biết yếu tố nào (câu mở, góc bán, giọng, nguồn hình, câu chốt) làm video thắng, để làm video thắng tiếp.
 * - content_video_tag: 1 dòng / video / chiều. source = ai | human; người sửa thì AI chạy lại không ghi đè.
 * - content_video.tag_ai: câu mở nguyên văn + lý do AI chọn nhãn; tagged_at / tag_error để không gọi lại vô ích.
 * - "nhom": chữ tự do do người gõ, gom các video cùng thân khác câu mở để so cặp. Độ dài tính từ length_s, không lưu.
 * AI = Gemini flash xem cả video (askGeminiAboutVideo), cùng lúc chép lời thoại nếu video chưa có.
 */

export type TagDim = { key: string; label: string; values: [string, string][] }

export const TAG_DIMS: TagDim[] = [
  { key: "mo", label: "Câu mở (3 giây đầu)", values: [
    ["noi_dau", "Nỗi đau / vấn đề"], ["demo", "Demo kết quả"], ["gia", "Giá / ưu đãi"],
    ["to_mo", "Tò mò / so sánh"], ["nguoi_noi", "Người nói vào camera"], ["khac", "Khác"],
  ] },
  { key: "goc", label: "Góc bán", values: [
    ["noi_dau", "Giải quyết nỗi đau"], ["re", "Rẻ / hời"], ["dep", "Đẹp / sang / tiện"],
    ["khach_dung", "Khách khác đã dùng"], ["huong_dan", "Hướng dẫn / so sánh"], ["khac", "Khác"],
  ] },
  { key: "giong", label: "Giọng", values: [
    ["nguoi_hinh", "Người thật, có mặt trong hình"], ["nguoi_doc", "Người thật đọc thuyết minh"],
    ["ai", "Giọng AI / đọc máy"], ["khong", "Không lời thoại"],
  ] },
  { key: "hinh", label: "Nguồn hình", values: [
    ["quay_that", "Quay thật ở Việt Nam"], ["footage_tq", "Footage Trung Quốc"], ["ai", "Hình AI dựng"], ["tron", "Trộn nhiều nguồn"],
  ] },
  { key: "chot", label: "Câu chốt", values: [
    ["giam_gia", "Giảm giá / giá sốc"], ["tang", "Mua kèm tặng quà"], ["freeship", "Freeship"],
    ["nhieu", "Nhiều ưu đãi cùng lúc"], ["khong", "Không nêu ưu đãi"],
  ] },
]
export const FREE_DIMS = ["nhom"]
const AI_DIMS = TAG_DIMS.map((d) => d.key)
const valid = (dim: string, v: string) => TAG_DIMS.find((d) => d.key === dim)?.values.some(([k]) => k === v) ?? false

export const TAG_MIN_SPEND = 300_000 // ngưỡng TEST của vòng đời video: dưới mức này chưa nói được gì
const RETRY_ERROR_DAYS = 3
const CONCURRENCY = 2

let ready = false
async function ensureTagTables() {
  if (ready) return
  const pool = getPool()
  await pool.query(`
    CREATE TABLE IF NOT EXISTS content_video_tag (
      video_id TEXT NOT NULL,
      dim TEXT NOT NULL,
      value TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'ai',
      set_by TEXT,
      set_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (video_id, dim)
    );
    CREATE INDEX IF NOT EXISTS idx_content_video_tag_dim ON content_video_tag (dim, value);
  `)
  // content_video do lib/content-video.ts tạo; thêm cột nhãn AI (idempotent)
  await pool.query(`ALTER TABLE IF EXISTS content_video ADD COLUMN IF NOT EXISTS tag_ai JSONB`)
  await pool.query(`ALTER TABLE IF EXISTS content_video ADD COLUMN IF NOT EXISTS tagged_at TIMESTAMPTZ`)
  await pool.query(`ALTER TABLE IF EXISTS content_video ADD COLUMN IF NOT EXISTS tag_error TEXT`)
  ready = true
}

export type VideoTags = {
  tags: Record<string, { v: string; src: string }>
  hook: string | null
  reason: string | null
  tagged_at: string | null
  tag_error: string | null
}

export async function loadTags(ids: string[]): Promise<Map<string, VideoTags>> {
  await ensureTagTables()
  const out = new Map<string, VideoTags>()
  if (!ids.length) return out
  const pool = getPool()
  const get = (id: string) => out.get(id) || (out.set(id, { tags: {}, hook: null, reason: null, tagged_at: null, tag_error: null }), out.get(id)!)
  const { rows: t } = await pool.query(`SELECT video_id, dim, value, source FROM content_video_tag WHERE video_id = ANY($1::text[])`, [ids])
  for (const r of t) get(r.video_id).tags[r.dim] = { v: r.value, src: r.source }
  const { rows: a } = await pool.query(
    `SELECT video_id, tag_ai, tagged_at, tag_error FROM content_video WHERE video_id = ANY($1::text[]) AND (tagged_at IS NOT NULL OR tag_ai IS NOT NULL)`,
    [ids]
  )
  for (const r of a) {
    const x = get(r.video_id)
    x.hook = r.tag_ai?.cau_mo || null
    x.reason = r.tag_ai?.ly_do || null
    x.tagged_at = r.tagged_at
    x.tag_error = r.tag_error
  }
  return out
}

/** Người gắn/sửa nhãn. value rỗng = xoá nhãn chiều đó. */
export async function setTag(videoId: string, dim: string, value: string | null, by: string): Promise<void> {
  await ensureTagTables()
  if (!/^\d+$/.test(videoId)) throw new Error("video_id không hợp lệ")
  const isFree = FREE_DIMS.includes(dim)
  if (!isFree && !AI_DIMS.includes(dim)) throw new Error("Chiều nhãn không hợp lệ")
  const v = (value || "").trim()
  const pool = getPool()
  if (!v) {
    await pool.query(`DELETE FROM content_video_tag WHERE video_id = $1 AND dim = $2`, [videoId, dim])
    return
  }
  if (isFree ? v.length > 60 : !valid(dim, v)) throw new Error("Giá trị nhãn không hợp lệ")
  await pool.query(
    `INSERT INTO content_video_tag (video_id, dim, value, source, set_by, set_at) VALUES ($1, $2, $3, 'human', $4, now())
     ON CONFLICT (video_id, dim) DO UPDATE SET value = EXCLUDED.value, source = 'human', set_by = EXCLUDED.set_by, set_at = now()`,
    [videoId, dim, v, by]
  )
}

function buildPrompt(product: string | null): string {
  const lines = TAG_DIMS.map((d) => `- "${d.key}" (${d.label}): ${d.values.map(([k, l]) => `"${k}" = ${l}`).join("; ")}`)
  return `Đây là video quảng cáo Facebook bán ${product ? `sản phẩm "${product}"` : "đồ gia dụng"} cho khách Việt Nam. Xem toàn bộ video, nghe kỹ tiếng.
Gắn nhãn video theo đúng danh sách dưới. Mỗi chiều chọn ĐÚNG MỘT mã trong ngoặc kép, không tự đặt mã mới:
${lines.join("\n")}

Cách chọn:
- "mo": chỉ xét 3 giây đầu (hình + câu nói đầu tiên). Mở bằng câu hỏi/khó chịu của người dùng = noi_dau; mở bằng cảnh sản phẩm đang làm được việc = demo; mở bằng con số giá/giảm giá = gia; mở bằng điều lạ, so sánh, "bạn có biết" = to_mo; mở bằng một người nhìn vào camera nói = nguoi_noi.
- "goc": lý do mua chính cả video dựa vào.
- "giong": giọng đều, ngắt nghỉ máy móc, phát âm lạ = ai. Người thật đọc lồng tiếng mà không thấy mặt = nguoi_doc.
- "hinh": có chữ Trung, bếp/nhà kiểu Trung Quốc, người Trung Quốc = footage_tq. Hình sinh bằng AI (chuyển động lạ, chi tiết méo) = ai.
- "chot": ưu đãi nêu ở cuối video (lời nói hoặc chữ trên màn hình). Không nêu gì = khong.

Trả về JSON đúng dạng, không thêm chữ nào khác:
{"loi_thoai": "chép nguyên văn toàn bộ lời thoại tiếng Việt; không có thì ghi (không có lời thoại)",
 "cau_mo": "nguyên văn câu nói đầu tiên; nếu mở không lời thì tả ngắn cảnh 3 giây đầu trong ngoặc vuông",
 "mo": "...", "goc": "...", "giong": "...", "hinh": "...", "chot": "...",
 "ly_do": "1-2 câu giải thích ngắn vì sao chọn các nhãn trên"}`
}

async function productOf(videoId: string): Promise<string | null> {
  const { rows } = await getPool().query(
    `SELECT a.campaign_name c, sum(a.spend) s FROM mkt_ads_cost_ad a JOIN ad_video_map m ON m.ad_id = a.ad_id
      WHERE m.video_id = $1 AND a.deleted_at IS NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 1`,
    [videoId]
  )
  if (!rows[0]) return null
  const p = resolveProduct(rows[0].c || "", "", "", await loadProducts())
  return p.name || null
}

/** AI gắn nhãn 1 video. Không ghi đè nhãn người đã sửa. Lưu lời thoại nếu video chưa có. */
export async function aiTagVideo(videoId: string): Promise<VideoTags> {
  await ensureTagTables()
  if (!/^\d+$/.test(videoId)) throw new Error("video_id không hợp lệ")
  const pool = getPool()
  try {
    const raw = await askGeminiAboutVideo(videoId, buildPrompt(await productOf(videoId)), "content_video_tag", true)
    let j: any
    try {
      j = JSON.parse(raw.replace(/^```(json)?\s*|\s*```$/g, ""))
    } catch {
      throw new Error("AI trả kết quả không đúng dạng")
    }
    for (const dim of AI_DIMS) {
      const v = String(j?.[dim] || "").trim()
      if (!valid(dim, v)) continue
      await pool.query(
        `INSERT INTO content_video_tag (video_id, dim, value, source, set_at) VALUES ($1, $2, $3, 'ai', now())
         ON CONFLICT (video_id, dim) DO UPDATE SET value = EXCLUDED.value, set_at = now() WHERE content_video_tag.source = 'ai'`,
        [videoId, dim, v]
      )
    }
    const transcript = String(j?.loi_thoai || "").trim()
    if (transcript) {
      const { rows } = await pool.query(`SELECT transcript FROM content_video WHERE video_id = $1`, [videoId])
      if (!rows[0]?.transcript) await saveTranscript(videoId, transcript)
    }
    const meta = { cau_mo: String(j?.cau_mo || "").slice(0, 500) || null, ly_do: String(j?.ly_do || "").slice(0, 800) || null, ai: Object.fromEntries(AI_DIMS.map((d) => [d, j?.[d] ?? null])) }
    await pool.query(
      `INSERT INTO content_video (video_id, tag_ai, tagged_at, tag_error) VALUES ($1, $2, now(), NULL)
       ON CONFLICT (video_id) DO UPDATE SET tag_ai = EXCLUDED.tag_ai, tagged_at = now(), tag_error = NULL`,
      [videoId, JSON.stringify(meta)]
    )
  } catch (e: any) {
    const msg = String(e.message || e).slice(0, 300)
    // Hết tiền/hạn mức Gemini là lỗi tài khoản, không phải lỗi video: không đánh dấu để nạp xong là gắn lại được ngay
    if (/hết tiền|402|quota|RESOURCE_EXHAUSTED/i.test(msg)) throw e
    await pool.query(
      `INSERT INTO content_video (video_id, tagged_at, tag_error) VALUES ($1, now(), $2)
       ON CONFLICT (video_id) DO UPDATE SET tagged_at = now(), tag_error = EXCLUDED.tag_error`,
      [videoId, msg]
    ).catch(() => {})
    throw e
  }
  return (await loadTags([videoId])).get(videoId)!
}

/** Video đã chi ≥ TAG_MIN_SPEND mà AI chưa gắn (lỗi thì thử lại sau RETRY_ERROR_DAYS ngày), chi nhiều trước. */
async function pendingVideos(limit: number): Promise<string[]> {
  await ensureTagTables()
  const { rows } = await getPool().query(
    `SELECT m.video_id FROM mkt_ads_cost_ad a JOIN ad_video_map m ON m.ad_id = a.ad_id
       LEFT JOIN content_video cv ON cv.video_id = m.video_id
      WHERE a.deleted_at IS NULL AND a.spend > 0 AND m.video_id IS NOT NULL
        AND (cv.tagged_at IS NULL OR cv.tag_error ILIKE '%hết tiền%'
             OR (cv.tag_error IS NOT NULL AND cv.tagged_at < now() - make_interval(days => $2)))
      GROUP BY 1 HAVING sum(a.spend) >= $1 ORDER BY sum(a.spend) DESC LIMIT $3`,
    [TAG_MIN_SPEND, RETRY_ERROR_DAYS, limit]
  )
  return rows.map((r: any) => r.video_id)
}

export type TagRun = { running: boolean; total: number; done: number; errors: number; last_error: string | null; started_at: string | null; finished_at: string | null; pending: number }
const run: Omit<TagRun, "pending"> = { running: false, total: 0, done: 0, errors: 0, last_error: null, started_at: null, finished_at: null }

export async function tagRunStatus(): Promise<TagRun> {
  const pending = (await pendingVideos(5000)).length
  return { ...run, pending }
}

/** Gắn nhãn hàng loạt chạy nền; gọi lúc đang chạy thì trả trạng thái hiện tại. */
export async function startAiTagging(limit = 400): Promise<TagRun> {
  if (!run.running) {
    const ids = await pendingVideos(Math.max(1, Math.min(limit, 1000)))
    Object.assign(run, { running: true, total: ids.length, done: 0, errors: 0, last_error: null, started_at: new Date().toISOString(), finished_at: null })
    ;(async () => {
      let next = 0
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, ids.length) }, async () => {
        while (next < ids.length) {
          const id = ids[next++]
          try {
            await aiTagVideo(id)
          } catch (e: any) {
            run.errors++
            run.last_error = String(e.message || e).slice(0, 200)
            // Hết tiền Gemini: dừng cả lô, không đốt lỗi trên từng video
            if (/hết tiền|402|quota|RESOURCE_EXHAUSTED/i.test(run.last_error)) next = ids.length
          }
          run.done++
        }
      }))
    })()
      .catch((e) => { run.last_error = String(e.message || e) })
      .finally(() => { run.running = false; run.finished_at = new Date().toISOString() })
  }
  return tagRunStatus()
}
