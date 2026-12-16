// AI confirmation calls for phanviet.vn orders: the web decides who/when, Firetell only dials.
//   tick (every minute) → finalize ended calls → dial due orders
// Off unless VOICE_CALL_MODE=live. One row in voice_call per dial; one POS note per call.
import { timingSafeEqual } from "crypto"
import { getPool } from "./db"
import { pos, phoneKey, SALE_ROSTER } from "./sale-queue"
import { aiState, buildNote, finalOutcome, handsOff, notForAi, orderContext, NOTE_PREFIX, LATE, type AiState, type PastCall } from "./voice-rules"

const MIN = 60_000
const FIRETELL = process.env.FIRETELL_API_BASE || "https://phanviet2.firetell.vn/api/v1"
const AGENT = process.env.VOICE_AGENT_ID || "va_4d8eb7bde033eedfbaf1d9"
const FROM = process.env.VOICE_FROM_NUMBER || "6901110000"
const MAX_LINES = Number(process.env.VOICE_MAX_LINES) || 1
const MAX_SECONDS = 240

export const voiceLive = () => process.env.VOICE_CALL_MODE === "live" && !!process.env.FIRETELL_API_KEY && !!process.env.VOICE_TOOL_SECRET

export function secretOk(given: unknown): boolean {
  const want = process.env.VOICE_TOOL_SECRET
  if (!want) return false
  const a = Buffer.from(String(given ?? "")), b = Buffer.from(want)
  return a.length === b.length && timingSafeEqual(a, b)
}

let ready: Promise<unknown> | null = null
export function ensureTable() {
  ready ??= getPool().query(`
    CREATE TABLE IF NOT EXISTS voice_call (
      id SERIAL PRIMARY KEY,
      order_id TEXT NOT NULL,
      test BOOLEAN NOT NULL DEFAULT false,
      phone_key TEXT NOT NULL,
      call_id TEXT,
      attempt INT NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'dang_goi',
      context JSONB,
      address JSONB,
      address_saved BOOLEAN NOT NULL DEFAULT false,
      outcome TEXT,
      detail TEXT,
      callback_at TIMESTAMPTZ,
      talk_sec INT,
      transcript TEXT,
      note TEXT,
      error TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      ended_at TIMESTAMPTZ
    );
    CREATE UNIQUE INDEX IF NOT EXISTS voice_call_open_phone ON voice_call (phone_key) WHERE status IN ('dang_goi', 'ghi');
    CREATE INDEX IF NOT EXISTS voice_call_order ON voice_call (order_id);
    CREATE INDEX IF NOT EXISTS voice_call_call_id ON voice_call (call_id);
  `).catch((e) => { ready = null; throw e })
  return ready
}

async function firetell(method: string, path: string, body?: any): Promise<any> {
  const r = await fetch(FIRETELL + path, {
    method,
    headers: { Authorization: `ApiKey ${process.env.FIRETELL_API_KEY}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15_000),
  })
  const t = await r.text()
  if (!r.ok) throw new Error(`Firetell ${method} ${path.split("?")[0]} → ${r.status}: ${t.slice(0, 200)}`)
  return JSON.parse(t)
}

/** phanviet.vn orders = Medusa orders that carry the id POS gave them. */
async function webOrderIds(ids: string[]): Promise<Set<string>> {
  const { rows } = await getPool().query(
    `SELECT metadata->>'pancake_order_id' AS id FROM "order"
      WHERE deleted_at IS NULL AND created_at > now() - interval '15 days'
        AND metadata->>'pancake_order_id' IS NOT NULL
        AND metadata->>'pancake_order_id' = ANY($1)`, [ids])
  return new Set(rows.map((r: any) => r.id))
}

async function pastCalls(ids: string[]): Promise<Map<string, PastCall[]>> {
  const { rows } = await getPool().query(
    `SELECT order_id, status, outcome, callback_at, COALESCE(ended_at, created_at) AS ended_at
       FROM voice_call WHERE NOT test AND order_id = ANY($1)`, [ids])
  const out = new Map<string, PastCall[]>()
  for (const r of rows) {
    const list = out.get(r.order_id) ?? []
    list.push({ status: r.status, outcome: r.outcome, endedAt: +new Date(r.ended_at), callbackAt: r.callback_at ? +new Date(r.callback_at) : null })
    out.set(r.order_id, list)
  }
  return out
}

const isAiNote = (m: unknown) => String(m ?? "").startsWith(NOTE_PREFIX)

/**
 * For the sale queue: which open orders the AI is handling or has just handed over.
 * Empty while the switch is off or when anything fails, so the sale queue is then unchanged.
 */
export async function aiStatesForQueue(orders: { id: string; createdAt: number; humanTouchedAt: number | null }[], now: number): Promise<Map<string, AiState>> {
  const out = new Map<string, AiState>()
  if (!voiceLive() || !orders.length) return out
  try {
    await ensureTable()
    const web = await webOrderIds(orders.map((o) => o.id))
    const calls = await pastCalls([...web])
    const { rows } = await getPool().query(`SELECT id, raw FROM pancake_order WHERE id = ANY($1)`, [[...web]])
    const refused = new Set(rows.filter((r: any) => notForAi(r.raw)).map((r: any) => r.id))
    for (const o of orders) {
      if (!web.has(o.id)) continue
      const s = aiState({ ...o, calls: calls.get(o.id) ?? [], now })
      // Not callable by the AI, or so late that the dispatcher must be down: the sale keeps it.
      if (s.state === "none" || (s.state === "scheduled" && (refused.has(o.id) || s.dueAt < now - LATE))) continue
      out.set(o.id, s)
    }
  } catch (e: any) {
    console.error("[voice] aiStatesForQueue:", e.message)
  }
  return out
}

/** A note on THIS order that the AI did not write means a person is already on it. */
function hasHumanNote(o: any): boolean {
  let uuid: string | null = null
  try { uuid = new URL(o.order_link).searchParams.get("order_id") } catch {}
  return (o.customer?.notes ?? []).some((n: any) => uuid && String(n.order_id) === uuid && !isAiNote(n.message))
}

async function saleCalled(phone: string, since: number): Promise<boolean> {
  const { rows } = await getPool().query(
    `SELECT 1 FROM ity_cdr_call WHERE deleted_at IS NULL AND direction = 'outgoing' AND extension = ANY($1) AND calldate >= $2
        AND RIGHT(regexp_replace(customer_phone, '[^0-9]', '', 'g'), 9) = $3 LIMIT 1`,
    [SALE_ROSTER.map((s) => s.extension), new Date(since), phoneKey(phone)])
  return rows.length > 0
}

export type Candidate = { order_id: string; phone: string; attempt: number; dueAt: number; context: any }

/** Orders the AI should dial now, plus why each other open web order is skipped (shown by the dry run). */
export async function findDue(now = Date.now()): Promise<{ due: Candidate[]; skipped: { order_id: string; why: string }[] }> {
  await ensureTable()
  const { rows } = await getPool().query(
    // From the web order itself: the POS copy in our DB can be 2 minutes late, and the first
    // call should go out as soon as POS has given the order an id.
    `SELECT o.metadata->>'pancake_order_id' AS id, o.created_at
       FROM "order" o LEFT JOIN pancake_order po ON po.id = o.metadata->>'pancake_order_id'
      WHERE o.deleted_at IS NULL AND o.created_at > now() - interval '4 days'
        AND o.metadata->>'pancake_order_id' IS NOT NULL
        AND (po.id IS NULL OR (po.status = 0 AND po.deleted_at IS NULL))`)
  const calls = await pastCalls(rows.map((r: any) => r.id))
  const due: Candidate[] = [], skipped: { order_id: string; why: string }[] = []
  for (const r of rows) {
    const createdAt = +new Date(r.created_at)
    const past = calls.get(r.id) ?? []
    const first = aiState({ createdAt, humanTouchedAt: null, calls: past, now })
    if (first.state !== "scheduled") { skipped.push({ order_id: r.id, why: first.state === "none" ? first.why : first.state === "calling" ? "đang gọi" : `đã chuyển sale: ${first.label}` }); continue }
    if (first.dueAt > now) { skipped.push({ order_id: r.id, why: `chưa tới giờ (${new Date(first.dueAt).toISOString()})` }); continue }
    try {
      // The DB can be minutes behind: decide on the live order.
      const o = (await pos("GET", `/orders/${r.id}`))?.data
      const why = notForAi(o)
        ?? (hasHumanNote(o) || (await saleCalled(o.bill_phone_number, createdAt)) ? "sale đã xử lý" : null)
      if (why) skipped.push({ order_id: r.id, why })
      else due.push({ order_id: r.id, phone: String(o.bill_phone_number), attempt: first.attempt, dueAt: first.dueAt, context: orderContext(o, first.attempt) })
    } catch (e: any) {
      skipped.push({ order_id: r.id, why: `lỗi đọc POS: ${e.message}` })
    }
  }
  due.sort((a, b) => a.dueAt - b.dueAt)
  return { due, skipped }
}

/** Insert first (the unique index is the lock across instances), dial second. */
export async function dial(c: { order_id: string; phone: string; attempt: number; context: any; test?: boolean }): Promise<{ id: number; call_id: string } | null> {
  await ensureTable()
  const pool = getPool()
  const key = phoneKey(c.phone)
  const { rows } = await pool.query(
    `INSERT INTO voice_call (order_id, test, phone_key, attempt, context) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (phone_key) WHERE status IN ('dang_goi', 'ghi') DO NOTHING RETURNING id`,
    [c.order_id, !!c.test, key, c.attempt, JSON.stringify(c.context)])
  if (!rows[0]) return null
  const version = Number(process.env.VOICE_AGENT_VERSION) || undefined
  try {
    const r = await firetell("POST", "/calls/make", {
      from: { number: FROM, name: "Gia Dung Phan Viet" },
      to: { number: `+84${key}` },
      max_duration: MAX_SECONDS + 30,
      actions: [{ action: "connect_voice_agent", params: { voice_agent_id: AGENT, ...(version ? { version } : {}), timeout: 30, max_duration_seconds: MAX_SECONDS } }],
    })
    const callId = r.call_id ?? r.data?.call_id
    if (!callId) throw new Error("Firetell không trả về call_id")
    await pool.query(`UPDATE voice_call SET call_id = $2 WHERE id = $1`, [rows[0].id, callId])
    console.log(`[voice] gọi #${c.order_id} lần ${c.attempt}${c.test ? " (thử)" : ""} ${callId}`)
    return { id: rows[0].id, call_id: callId }
  } catch (e: any) {
    await pool.query(`UPDATE voice_call SET status = 'loi', error = $2, ended_at = now() WHERE id = $1`, [rows[0].id, e.message.slice(0, 300)])
    throw e
  }
}

/** The open call a tool request belongs to. The customer's number is the fallback for a call_id not stored yet. */
export async function openCall(callId: string, ...numbers: unknown[]): Promise<any | null> {
  await ensureTable()
  const keys = numbers.map((n) => phoneKey(String(n ?? ""))).filter((k) => k.length === 9)
  const { rows } = await getPool().query(
    `SELECT * FROM voice_call WHERE status = 'dang_goi' AND created_at > now() - interval '15 minutes'
        AND (call_id = $1 OR (call_id IS NULL AND phone_key = ANY($2))) ORDER BY (call_id = $1) DESC NULLS LAST, id DESC LIMIT 1`, [callId, keys])
  return rows[0] ?? null
}

async function writeNote(orderId: string, message: string) {
  const o = (await pos("GET", `/orders/${orderId}`))?.data
  const customerId = o?.customer?.customer_id
  if (!customerId) throw new Error("đơn chưa có khách hàng")
  await pos("POST", `/customers/${customerId}/create_note`, { message, order_id: Number(o.system_id ?? o.id) })
}

/** Close calls that ended on Firetell: settle the outcome and write the one POS note. */
export async function finalizeEnded(refresh?: (orderId: string) => Promise<unknown>): Promise<number> {
  await ensureTable()
  const pool = getPool()
  // A crash between claim and note: free the order and say so, never write the note twice.
  await pool.query(`UPDATE voice_call SET status = 'xong', error = 'Không rõ đã ghi note chưa' WHERE status = 'ghi' AND ended_at < now() - interval '10 minutes'`)
  const { rows: open } = await pool.query(`SELECT * FROM voice_call WHERE status = 'dang_goi'`)
  if (!open.length) return 0
  const list: any[] = (await firetell("GET", "/calls?limit=50")).data ?? []
  let n = 0
  for (const row of open) {
    const call = row.call_id ? list.find((c) => c.id === row.call_id) : null
    const stale = Date.now() - +new Date(row.created_at) > 15 * MIN
    if (!call?.end_time && !stale) continue
    const f = call?.end_time ? finalOutcome(row.outcome, call) : { status: row.outcome ? "xong" : "loi", outcome: row.outcome }
    const { rowCount } = await pool.query(
      `UPDATE voice_call SET status = 'ghi', outcome = $2, talk_sec = $3, ended_at = now() WHERE id = $1 AND status = 'dang_goi'`,
      [row.id, f.outcome, Number(call?.billsec) || 0])
    if (!rowCount) continue // another instance took it
    n++
    const callbackAt = row.callback_at ? +new Date(row.callback_at) : null
    const past = (await pastCalls([row.order_id])).get(row.order_id) ?? []
    const s = aiState({ createdAt: Date.now(), humanTouchedAt: null, now: Date.now(), calls: past.map((c) => (c.status === "ghi" ? { ...c, status: f.status } : c)) })
    const note = f.outcome
      ? buildNote({ outcome: f.outcome, callbackAt, detail: row.detail, addressText: row.address_saved ? row.address?.text : null, handoff: handsOff(f.outcome) || s.state === "handoff" })
      : null
    let error: string | null = f.status === "loi" ? `Cuộc gọi lỗi: ${call?.status ?? "không thấy trong nhật ký"} ${call?.hangup_cause ?? ""}`.trim() : null
    if (note && !row.test) {
      try { await writeNote(row.order_id, note) } catch (e: any) { error = `Chưa ghi được note POS: ${e.message}`.slice(0, 300) }
      await refresh?.(row.order_id).catch(() => {})
    }
    const transcript = call?.billsec > 0
      ? await firetell("GET", `/transcriptions?call_id=${row.call_id}&limit=1`).then((r) => r.data?.[0]?.full_text ?? null).catch(() => null)
      : null
    await pool.query(`UPDATE voice_call SET status = $2, note = $3, error = $4, transcript = $5 WHERE id = $1`, [row.id, f.status, note, error, transcript])
    console.log(`[voice] xong #${row.order_id} ${f.outcome ?? "lỗi"}${error ? ` — ${error}` : ""}`)
  }
  return n
}

/** Dial what is due. Stops for 30 minutes after 3 failed dials in a row (no credit, trunk down…). */
export async function dialDue(): Promise<void> {
  if (!voiceLive()) return
  await ensureTable()
  const pool = getPool()
  const { rows: recent } = await pool.query(`SELECT status, ended_at FROM voice_call WHERE status IN ('xong', 'loi') ORDER BY id DESC LIMIT 3`)
  if (recent.length === 3 && recent.every((r: any) => r.status === "loi") && Date.now() - +new Date(recent[0].ended_at) < 30 * MIN) return
  const { rows: [{ n }] } = await pool.query(`SELECT count(*)::int AS n FROM voice_call WHERE status = 'dang_goi'`)
  let free = MAX_LINES - n
  if (free <= 0) return
  for (const c of (await findDue()).due) {
    if (free-- <= 0) return
    await dial(c)
  }
}
