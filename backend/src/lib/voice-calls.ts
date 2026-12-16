// AI confirmation calls for phanviet.vn orders: the web decides who/when, Firetell only dials.
//
// Event driven, no polling:
//   POS webhook (new order)        → a row in voice_schedule, due now → runDue()
//   Firetell webhook (call.ended)  → closeCall(): AI reads the transcript (voice-read.ts) → POS note,
//                                    address, next step in voice_schedule → runDue()
//   later calls (+2h, +4h, hẹn)    → ONE timer, set for the earliest due row
// The 15-minute job only covers a lost webhook or a restart. Medusa runs its jobs one after
// another, so a per-minute job was 88s late at the median (16/12/2026).
//
// voice_schedule = one row per order, what happens next. voice_call = one row per dial.
import { timingSafeEqual } from "crypto"
import { getPool } from "./db"
import { pos, phoneKey, SALE_ROSTER } from "./sale-queue"
import { addressFromText } from "./voice-address"
import { readCall } from "./voice-read"
import { buildNote, finalOutcome, fmtVnTime, greeting, missingAddress, notForAi, nextStep, orderBlock, orderContext, LATE, NOTE_PREFIX, TOO_LATE, type PastCall } from "./voice-rules"

const MIN = 60_000
const FIRETELL = process.env.FIRETELL_API_BASE || "https://phanviet2.firetell.vn/api/v1"
const AGENT = process.env.VOICE_AGENT_ID || "va_4d8eb7bde033eedfbaf1d9"
const FROM = process.env.VOICE_FROM_NUMBER || "6901110000"
// Firetell cannot pass data with a call, and fetching the order by a tool after pick-up cost 8s of
// "chờ em một chút". So the order is written into the instructions just before dialing:
// version TEMPLATE (edited by people, has {{DON_HANG}}) + this order → version CALL (never edit).
const TEMPLATE = Number(process.env.VOICE_TEMPLATE_VERSION) || 5
const CALL = Number(process.env.VOICE_CALL_VERSION) || 6
/** One call at a time: calls share version CALL. More lines need one version per line. */
const MAX_LINES = 1
/** Longer than any real call (3 min talk + ringing): still open means its end was lost. */
const STUCK = 5 * MIN
const MAX_SECONDS = 240

type Refresh = (orderId: string) => Promise<unknown>
/** Re-reads an order from POS into our DB, so the sale queue shows the AI's note at once. */
export const refreshWith = (scope: any): Refresh => (id) => scope.resolve("pancakeSyncModule").refreshOrderFromPos(id)

export const keysReady = () => !!process.env.FIRETELL_API_KEY && !!process.env.VOICE_TOOL_SECRET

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
    CREATE TABLE IF NOT EXISTS voice_schedule (
      order_id TEXT PRIMARY KEY,
      order_created_at TIMESTAMPTZ NOT NULL,
      status TEXT NOT NULL DEFAULT 'cho',
      due_at TIMESTAMPTZ NOT NULL,
      attempt INT NOT NULL DEFAULT 1,
      reason TEXT NOT NULL DEFAULT 'Đơn mới',
      why TEXT,
      manual BOOLEAN NOT NULL DEFAULT false,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS voice_schedule_due ON voice_schedule (due_at) WHERE status = 'cho';
    CREATE TABLE IF NOT EXISTS voice_setting (
      id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
      live BOOLEAN NOT NULL DEFAULT false,
      live_since TIMESTAMPTZ,
      updated_by TEXT
    );
    INSERT INTO voice_setting (id) VALUES (1) ON CONFLICT DO NOTHING;
  `).catch((e) => { ready = null; throw e })
  return ready
}

/** The on/off switch lives in the DB so the shop can flip it from the page. Null = off. */
export async function liveSince(): Promise<Date | null> {
  if (!keysReady()) return null
  await ensureTable()
  const { rows } = await getPool().query(`SELECT live, live_since FROM voice_setting WHERE id = 1`)
  return rows[0]?.live ? new Date(rows[0].live_since) : null
}

/** Only orders created after switching on are called: turning it on never dials a backlog. */
export async function setLive(live: boolean, by: string): Promise<void> {
  await ensureTable()
  await getPool().query(
    `UPDATE voice_setting SET live_since = CASE WHEN $1 AND NOT live THEN now() ELSE live_since END, live = $1, updated_by = $2 WHERE id = 1`, [live, by])
  console.log(`[voice] ${live ? "BẬT" : "TẮT"} bởi ${by}`)
  await runDue()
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

// ---- Planning ----

/** Put new phanviet.vn orders on the schedule (source 'medusa' = placed on our site). */
async function planNew(since: Date, orderId: string | null): Promise<number> {
  const { rowCount } = await getPool().query(
    `INSERT INTO voice_schedule (order_id, order_created_at, due_at)
     SELECT id, pancake_created_at, pancake_created_at FROM pancake_order
      WHERE market = 'VN' AND deleted_at IS NULL AND status = 0 AND source = 'medusa'
        AND pancake_created_at >= $1 AND ($2::text IS NULL OR id = $2)
     ON CONFLICT (order_id) DO NOTHING`, [since, orderId])
  return rowCount ?? 0
}

/** Called by the POS webhook after the order is stored. Never throws. */
export async function onPosOrder(orderId: string, status: number): Promise<void> {
  try {
    const since = await liveSince()
    if (!since) return
    if (status === 0) {
      if (await planNew(since, orderId)) return await runDue()
    } else {
      await getPool().query(`UPDATE voice_schedule SET status = 'xong', why = 'Đơn đã rời trạng thái Mới', updated_at = now() WHERE order_id = $1 AND status = 'cho'`, [orderId])
    }
    if (!timer) await arm() // the first webhook after a restart puts the alarm back
  } catch (e: any) {
    console.error(`[voice] onPosOrder #${orderId}:`, e.message)
  }
}

async function setStep(orderId: string, s: { status: string; why?: string | null; dueAt?: number; attempt?: number; reason?: string }): Promise<void> {
  await getPool().query(
    `UPDATE voice_schedule SET status = $2, why = $3, due_at = COALESCE($4, due_at), attempt = COALESCE($5, attempt), reason = COALESCE($6, reason), manual = false, updated_at = now() WHERE order_id = $1`,
    [orderId, s.status, s.why ?? null, s.dueAt ? new Date(s.dueAt) : null, s.attempt ?? null, s.reason ?? null])
}

/** After a call: work out the next step from all calls so far. Returns true when the sale takes over. */
async function planNext(orderId: string): Promise<boolean> {
  const { rows: [plan] } = await getPool().query(`SELECT order_created_at FROM voice_schedule WHERE order_id = $1`, [orderId])
  const { rows } = await getPool().query(
    `SELECT status, outcome, callback_at, COALESCE(ended_at, created_at) AS ended_at FROM voice_call WHERE NOT test AND order_id = $1`, [orderId])
  const calls: PastCall[] = rows.map((r: any) => ({
    // 'ghi' = this very call, being closed; it already has its outcome.
    status: r.status === "ghi" ? (r.outcome ? "xong" : "loi") : r.status,
    outcome: r.outcome, endedAt: +new Date(r.ended_at), callbackAt: r.callback_at ? +new Date(r.callback_at) : null,
  }))
  const s = nextStep({ createdAt: plan ? +new Date(plan.order_created_at) : Date.now(), calls, now: Date.now() })
  if (s.state === "handoff") await setStep(orderId, { status: "chuyen_sale", why: s.label })
  else await setStep(orderId, { status: "cho", dueAt: s.dueAt, attempt: s.attempt, reason: s.reason })
  return s.state === "handoff"
}

// ---- The alarm ----

let timer: NodeJS.Timeout | null = null

/** Set the single timer for the earliest waiting call. With all lines busy, call.ended wakes us instead. */
async function arm(): Promise<void> {
  if (timer) clearTimeout(timer)
  timer = null
  if (!(await liveSince())) return
  const { rows: [r] } = await getPool().query(
    `SELECT (SELECT min(due_at) FROM voice_schedule WHERE status = 'cho') AS due, (SELECT min(created_at) FROM voice_call WHERE status = 'dang_goi') AS busy`)
  if (!r.due && !r.busy) return
  // While a call is open the alarm only guards it: Firetell can lose the hang-up (#102644, 16/12).
  const at = r.busy ? +new Date(r.busy) + STUCK + 5000 : Math.max(+new Date(r.due), await pausedUntil())
  const ring = r.busy ? () => sweep() : runDue
  if (timer) clearTimeout(timer) // two arm() calls can overlap across the awaits above
  timer = setTimeout(() => { timer = null; ring().catch((e) => console.error("[voice] báo thức:", e.message)) }, Math.min(Math.max(at - Date.now(), 1000), 12 * 60 * MIN))
}

/** 3 failed dials in a row (no credit, trunk down…) → wait 30 minutes. */
async function pausedUntil(): Promise<number> {
  const { rows } = await getPool().query(`SELECT status, ended_at FROM voice_call WHERE status IN ('xong', 'loi') ORDER BY id DESC LIMIT 3`)
  return rows.length === 3 && rows.every((r: any) => r.status === "loi") ? +new Date(rows[0].ended_at) + 30 * MIN : 0
}

/** A note on THIS order that the AI did not write means a person is already on it. */
function hasHumanNote(o: any): boolean {
  let uuid: string | null = null
  try { uuid = new URL(o.order_link).searchParams.get("order_id") } catch {}
  return (o.customer?.notes ?? []).some((n: any) => uuid && String(n.order_id) === uuid && !String(n.message ?? "").startsWith(NOTE_PREFIX))
}

async function saleCalled(phone: string, since: Date): Promise<boolean> {
  const { rows } = await getPool().query(
    `SELECT 1 FROM ity_cdr_call WHERE deleted_at IS NULL AND direction = 'outgoing' AND extension = ANY($1) AND calldate >= $2
        AND RIGHT(regexp_replace(customer_phone, '[^0-9]', '', 'g'), 9) = $3 LIMIT 1`,
    [SALE_ROSTER.map((s) => s.extension), since, phoneKey(phone)])
  return rows.length > 0
}

/**
 * POS flags an order as duplicate when the customer's own abandoned-checkout draft came in a minute
 * before it (8 of 15 flagged web orders, Sep–Dec 2026). Only another real, live order counts.
 */
async function onlyDraftTwins(orderId: string, phone: string): Promise<boolean> {
  const { rows } = await getPool().query(
    `SELECT status, COALESCE(raw->>'note', '') LIKE '%[ĐƠN NHÁP%' AS draft FROM pancake_order
      WHERE id <> $1 AND deleted_at IS NULL AND market = 'VN' AND pancake_created_at > now() - interval '7 days'
        AND RIGHT(regexp_replace(customer_phone, '[^0-9]', '', 'g'), 9) = $2`, [orderId, phoneKey(phone)])
  return rows.length > 0 && rows.every((r: any) => r.draft || r.status === 6 || r.status === 7)
}

/** Dial one claimed row. Every check uses the live POS order, not our copy. */
async function dialPlanned(plan: any): Promise<void> {
  const id = plan.order_id
  if (!plan.manual && Date.now() - +new Date(plan.due_at) > TOO_LATE) return setStep(id, { status: "chuyen_sale", why: "Quá giờ gọi" })
  let o: any
  try {
    o = (await pos("GET", `/orders/${id}`))?.data
  } catch (e: any) {
    console.warn(`[voice] #${id} chưa đọc được POS: ${e.message}`)
    return setStep(id, { status: "cho", dueAt: Date.now() + 5 * MIN })
  }
  if (o?.duplicated_phone && (await onlyDraftTwins(id, o.bill_phone_number))) o.duplicated_phone = false
  const why = notForAi(o)
    ?? (!plan.manual && (hasHumanNote(o) || (await saleCalled(o.bill_phone_number, plan.order_created_at))) ? "sale đã xử lý" : null)
  if (why) return setStep(id, { status: "bo_qua", why })
  try {
    const address = missingAddress(o).length
      ? await addressFromText(o.shipping_address?.address, o.shipping_address?.province_name).catch(() => null)
      : null
    const r = await dial({ order_id: id, phone: String(o.bill_phone_number), attempt: plan.attempt, context: orderContext(o, plan.attempt, address), address: address?.detail ? address : null })
    if (!r) await setStep(id, { status: "cho", dueAt: Date.now() + 5 * MIN }) // the line is busy
  } catch (e: any) {
    console.error(`[voice] #${id}:`, e.message)
    await planNext(id)
  }
}

let running = false
let again = false
/** Dial everything that is due, then set the alarm for the next one. Safe to call from anywhere. */
export async function runDue(): Promise<void> {
  if (running) { again = true; return }
  running = true
  try {
    do {
      again = false
      while ((await liveSince()) && Date.now() >= (await pausedUntil())) {
        // Claiming inside one UPDATE keeps two instances from taking the same row.
        const { rows: [plan] } = await getPool().query(
          `UPDATE voice_schedule SET status = 'dang_goi', updated_at = now() WHERE order_id = (
             SELECT order_id FROM voice_schedule WHERE status = 'cho' AND due_at <= now()
                AND (SELECT count(*) FROM voice_call WHERE status = 'dang_goi') < $1
              ORDER BY due_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`, [MAX_LINES])
        if (!plan) break
        await dialPlanned(plan)
      }
    } while (again)
  } catch (e: any) {
    console.error("[voice] runDue:", e.message)
  } finally {
    running = false
    await arm().catch((e) => console.error("[voice] arm:", e.message))
  }
}

/** Writes this order into version CALL of the agent. Throws when Firetell did not take it: never call with the previous order. */
async function loadOrderIntoAgent(context: any): Promise<void> {
  const t = (await firetell("GET", `/voice-agents/${AGENT}?version=${TEMPLATE}`)).settings
  if (t?.version !== TEMPLATE || !String(t.instructions).includes("{{DON_HANG}}")) throw new Error(`Kịch bản mẫu (bản ${TEMPLATE}) thiếu {{DON_HANG}}`)
  // Template greeting left empty = the agent opens the call itself, from the order block (shop decision 16/12).
  const hello = String(t.greeting_message ?? "").trim() ? greeting(context) : null
  const instructions = t.instructions.replace("{{DON_HANG}}", () => orderBlock(context, !!hello))
  const copy = ["provider", "model_id", "voice_id", "language", "temperature", "speed", "enable_noise_reduction", "enable_conversation_memory",
    "enable_recording", "max_call_duration_seconds", "builtin_tools", "tools_id", "knowledge_base_ids"]
  await firetell("PATCH", `/voice-agents/${AGENT}/settings`, {
    // Not welcome_message in calls/make: the one call made with it stayed silent (#102644, 16/12).
    version: CALL, instructions, greeting_message: hello, ...Object.fromEntries(copy.map((k) => [k, t[k]])),
  })
  const got = (await firetell("GET", `/voice-agents/${AGENT}?version=${CALL}`)).settings
  if (got?.version !== CALL || got.instructions !== instructions || (got.greeting_message || null) !== hello) throw new Error("Firetell chưa nhận kịch bản của đơn này")
}

/** Insert first (the row is the lock), dial second. Null = another call is open. */
export async function dial(c: { order_id: string; phone: string; attempt: number; context: any; address?: any; test?: boolean }): Promise<{ id: number; call_id: string } | null> {
  await ensureTable()
  const pool = getPool()
  const key = phoneKey(c.phone)
  const { rows } = await pool.query(
    `INSERT INTO voice_call (order_id, test, phone_key, attempt, context, address)
     SELECT $1, $2, $3, $4::int, $5::jsonb, $6::jsonb WHERE (SELECT count(*) FROM voice_call WHERE status = 'dang_goi') < $7
     ON CONFLICT (phone_key) WHERE status IN ('dang_goi', 'ghi') DO NOTHING RETURNING id`,
    [c.order_id, !!c.test, key, c.attempt, JSON.stringify(c.context), c.address ? JSON.stringify({ ...c.address, typed: true }) : null, MAX_LINES])
  if (!rows[0]) return null
  try {
    await loadOrderIntoAgent(c.context)
    const r = await firetell("POST", "/calls/make", {
      from: { number: FROM, name: "Gia Dung Phan Viet" },
      to: { number: `+84${key}` },
      max_duration: MAX_SECONDS + 30,
      actions: [{ action: "connect_voice_agent", params: { voice_agent_id: AGENT, version: CALL, timeout: 30, max_duration_seconds: MAX_SECONDS } }],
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

// ---- After the call ----

async function writeNote(orderId: string, message: string) {
  const o = (await pos("GET", `/orders/${orderId}`))?.data
  const customerId = o?.customer?.customer_id
  if (!customerId) throw new Error("đơn chưa có khách hàng")
  await pos("POST", `/customers/${customerId}/create_note`, { message, order_id: Number(o.system_id ?? o.id) })
}

/**
 * After the call, so the customer never waits for POS. POS zeroes the shipping fee and assigns a
 * sale again when an address changes (order #102640, 16/12): send the fee along and put both back.
 */
async function saveAddress(orderId: string, a: any): Promise<void> {
  const o = (await pos("GET", `/orders/${orderId}`))?.data
  if (o?.status !== 0) throw new Error("đơn không còn ở trạng thái Mới")
  const keep = { shipping_fee: Number(o.shipping_fee) || 0, is_free_shipping: !!o.is_free_shipping }
  const r = await pos("PUT", `/orders/${orderId}`, {
    ...keep,
    shipping_address: {
      full_name: o.shipping_address?.full_name || o.bill_full_name,
      phone_number: o.shipping_address?.phone_number || o.bill_phone_number,
      address: a.detail,
      country_code: "84",
      ...a.codes,
    },
  })
  // POS can answer 200 and keep the old address — only the returned commune proves the write.
  const got = r?.data?.shipping_address ?? {}
  if (![got.commune_id, got.new_commune_id].includes(a.codes.commune_id)) throw new Error("POS giữ địa chỉ cũ")
  await new Promise((done) => setTimeout(done, 2000))
  const after = (await pos("PUT", `/orders/${orderId}`, { ...keep, assigning_seller_id: o.assigning_seller_id ?? null }))?.data
  if (Number(after?.cod) !== Number(o.cod)) throw new Error(`POS đổi tiền thu từ ${Number(o.cod)} thành ${Number(after?.cod)}, cần sửa lại`)
}

/** The transcript is ready within seconds of hanging up, sometimes just after call.ended. */
async function waitTranscript(callId: string): Promise<string | null> {
  for (let i = 0; i < 6; i++) {
    const t = await saveTranscript(callId).catch(() => null)
    if (t) return t
    await new Promise((done) => setTimeout(done, 4000))
  }
  return null
}

/**
 * Settle one ended call: what the customer wanted, the next step, the address, the one POS note.
 * A repeated webhook finds it claimed and does nothing. The note column is filled just before POS
 * is written, so after a crash sweep() knows whether the work still has to be done.
 */
async function closeCall(id: number, call: { status?: string; billsec?: number; hangup_cause?: string } | null, refresh?: Refresh): Promise<boolean> {
  const pool = getPool()
  const { rows: [c] } = await pool.query(
    `UPDATE voice_call SET status = 'ghi', talk_sec = $2, ended_at = now() WHERE id = $1 AND status = 'dang_goi' RETURNING *`, [id, Number(call?.billsec) || 0])
  if (!c) return false

  let outcome = call ? finalOutcome(call).outcome : null
  let detail: string | null = null
  let callbackAt: number | null = null
  // What the customer typed, unless they gave another place on the phone.
  let address = c.address
  if (outcome === "khong_ro") {
    const text = await waitTranscript(c.call_id)
    const said = text ? await readCall(c.context, text, Date.now()).catch((e) => { console.error(`[voice] đọc lời thoại #${c.order_id}:`, e.message); return null }) : null
    if (said) {
      ({ outcome, detail, callbackAt } = said)
      if (said.address || said.addressUnclear) address = said.address
    } else detail = text ? "AI chưa đọc được lời thoại, sale xem lại" : "Không có lời thoại"
  }
  const agreed = outcome === "dong_y"
  if (agreed && !address && c.context?.don_hang?.dia_chi_con_thieu !== "không thiếu") detail = [detail, `Còn thiếu địa chỉ: ${c.context?.don_hang?.dia_chi_con_thieu}`].filter(Boolean).join(". ")

  await pool.query(`UPDATE voice_call SET outcome = $2, detail = $3, callback_at = $4, address = $5, address_saved = false WHERE id = $1`,
    [c.id, outcome, detail, callbackAt ? new Date(callbackAt) : null, address ? JSON.stringify(address) : null])
  const handoff = c.test ? false : await planNext(c.order_id)
  let error: string | null = outcome ? null : `Cuộc gọi lỗi: ${call?.status ?? "không thấy trong nhật ký"} ${call?.hangup_cause ?? ""}`.trim()
  let saved = false
  if (agreed && address && !c.test) {
    try { await saveAddress(c.order_id, address); saved = true } catch (e: any) {
      error = `Địa chỉ: ${e.message}`.slice(0, 200)
      detail = [detail, `CẦN KIỂM TRA địa chỉ và tiền thu: ${e.message}`].filter(Boolean).join(". ").slice(0, 400)
    }
  }
  const note = outcome ? buildNote({ outcome, callbackAt, detail, addressText: saved ? address.text : null, handoff }) : null
  await pool.query(`UPDATE voice_call SET note = $2, address_saved = $3 WHERE id = $1`, [c.id, note, saved])
  if (note && !c.test) {
    try { await writeNote(c.order_id, note) } catch (e: any) { error = `Chưa ghi được note POS: ${e.message}`.slice(0, 300) }
  }
  await pool.query(`UPDATE voice_call SET status = $2, error = $3 WHERE id = $1`, [c.id, outcome ? "xong" : "loi", error])
  console.log(`[voice] xong #${c.order_id} ${outcome ?? "lỗi"}${error ? ` — ${error}` : ""}`)
  if (!c.test) await refresh?.(c.order_id).catch(() => {})
  return true
}

async function saveTranscript(callId: string): Promise<string | null> {
  const t = (await firetell("GET", `/transcriptions?call_id=${encodeURIComponent(callId)}&limit=1`)).data?.[0]
  if (t?.call_id !== callId || !t.full_text) return null
  await getPool().query(`UPDATE voice_call SET transcript = $2 WHERE call_id = $1`, [callId, t.full_text])
  return t.full_text
}

/** Firetell webhook. Calls we did not start (Console test calls) are ignored. */
export async function onFiretellEvent(event: string, data: any, refresh?: Refresh): Promise<void> {
  const callId = String(data?.call_id ?? "")
  if (!callId) return
  await ensureTable()
  const { rows: [row] } = await getPool().query(`SELECT id FROM voice_call WHERE call_id = $1`, [callId])
  if (!row) return
  if (event === "call.transcription.completed") return void (await saveTranscript(callId))
  if (event !== "call.ended") return
  if (await closeCall(row.id, data, refresh)) await runDue()
}

/** Every 15 minutes: pick up whatever a lost webhook or a restart left behind. */
export async function sweep(refresh?: Refresh): Promise<void> {
  if (!keysReady()) return
  await ensureTable()
  const pool = getPool()
  // Crashed while closing a call: with the note already prepared never write it twice, else close it again.
  await pool.query(
    `UPDATE voice_call SET status = CASE WHEN note IS NULL THEN 'dang_goi' ELSE 'xong' END, error = CASE WHEN note IS NULL THEN error ELSE 'Không rõ đã ghi note chưa' END
      WHERE status = 'ghi' AND ended_at < now() - interval '10 minutes'`)
  const { rows: open } = await pool.query(`SELECT id, call_id, created_at FROM voice_call WHERE status = 'dang_goi'`)
  if (open.length) {
    const list: any[] = (await firetell("GET", "/calls?limit=50")).data ?? []
    for (const row of open) {
      const call = list.find((c) => row.call_id && c.id === row.call_id && c.end_time)
      if (call || Date.now() - +new Date(row.created_at) > STUCK) await closeCall(row.id, call ?? null, refresh)
    }
  }
  // Claimed, but the server died before dialing or before planning the next step.
  await pool.query(
    `UPDATE voice_schedule s SET status = 'cho', updated_at = now() WHERE status = 'dang_goi' AND updated_at < now() - interval '15 minutes'
        AND NOT EXISTS (SELECT 1 FROM voice_call c WHERE c.order_id = s.order_id AND c.status IN ('dang_goi', 'ghi'))`)
  const since = await liveSince()
  if (since) await planNew(since, null)
  await runDue()
}

// ---- For the sale queue and the schedule page ----

/** Labels for the sale queue. Empty while the AI is off or on any failure: the queue is then unchanged. */
export async function aiLabels(orderIds: string[], now: number): Promise<Map<string, { label: string; dueAt: number }>> {
  const out = new Map<string, { label: string; dueAt: number }>()
  try {
    if (!orderIds.length || !(await liveSince())) return out
    const { rows } = await getPool().query(`SELECT * FROM voice_schedule WHERE order_id = ANY($1) AND status IN ('cho', 'dang_goi', 'chuyen_sale')`, [orderIds])
    for (const r of rows) {
      const due = +new Date(r.due_at)
      if (r.status === "dang_goi") out.set(r.order_id, { label: "AI đang gọi", dueAt: now + 5 * MIN })
      else if (r.status === "chuyen_sale") out.set(r.order_id, { label: `AI: ${r.why}`, dueAt: +new Date(r.updated_at) })
      else if (due >= now - LATE) out.set(r.order_id, { label: `AI gọi lần ${r.attempt} lúc ${fmtVnTime(due)}`, dueAt: Math.max(due, now + MIN) })
    }
  } catch (e: any) {
    console.error("[voice] aiLabels:", e.message)
  }
  return out
}

export type ScheduleAction = "goi_ngay" | "doi_gio" | "huy" | "chuyen_sale"
/** A person changes the plan of one order. Returns an error message, or null when done. */
export async function editSchedule(orderId: string, action: ScheduleAction, dueAt: number | null, by: string): Promise<string | null> {
  await ensureTable()
  const call = action === "goi_ngay" || action === "doi_gio"
  if (call && !(await liveSince())) return "AI gọi đang tắt"
  if (action === "doi_gio" && !(dueAt && dueAt > Date.now() && dueAt < Date.now() + 7 * 24 * 60 * MIN)) return "Giờ gọi phải ở tương lai, trong 7 ngày tới"
  const { rowCount } = await getPool().query(
    `UPDATE voice_schedule SET status = $2, why = $3, manual = $4, due_at = COALESCE($5, due_at), reason = CASE WHEN $4 THEN $6 ELSE reason END, updated_at = now()
      WHERE order_id = $1 AND status <> 'dang_goi'`,
    [orderId, call ? "cho" : action === "huy" ? "huy" : "chuyen_sale", call ? null : `${action === "huy" ? "Hủy" : "Chuyển sale"} bởi ${by}`, call,
      action === "goi_ngay" ? new Date() : action === "doi_gio" ? new Date(dueAt!) : null, `${by} ${action === "goi_ngay" ? "bấm gọi ngay" : "dời giờ"}`])
  if (!rowCount) return "Đơn không có trong lịch hoặc AI đang gọi"
  await runDue()
  return null
}

export async function listSchedule(): Promise<any[]> {
  await ensureTable()
  const { rows } = await getPool().query(
    `SELECT s.order_id, s.status, s.due_at, s.attempt, s.reason, s.why, s.updated_at,
            po.customer_name, po.customer_phone, (po.raw->>'cod')::numeric AS cod,
            (SELECT string_agg((i->>'name') || ' x' || (i->>'qty'), ', ') FROM jsonb_array_elements(CASE WHEN jsonb_typeof(po.items) = 'array' THEN po.items ELSE '[]'::jsonb END) i) AS products,
            (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', c.id, 'at', c.created_at, 'status', c.status, 'talk_sec', c.talk_sec,
                      'note', c.note, 'error', c.error, 'transcript', c.transcript) ORDER BY c.id DESC), '[]'::jsonb) FROM voice_call c WHERE c.order_id = s.order_id AND NOT c.test) AS calls
       FROM voice_schedule s LEFT JOIN pancake_order po ON po.id = s.order_id
      WHERE s.status IN ('cho', 'dang_goi') OR s.updated_at > now() - interval '7 days'
      ORDER BY CASE s.status WHEN 'dang_goi' THEN 0 WHEN 'cho' THEN 1 ELSE 2 END, CASE WHEN s.status = 'cho' THEN s.due_at END, s.updated_at DESC
      LIMIT 200`)
  return rows
}
