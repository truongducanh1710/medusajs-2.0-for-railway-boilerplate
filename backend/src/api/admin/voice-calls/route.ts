import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { getPool } from "../../../lib/db"
import { dial, ensureTable, findDue, voiceLive } from "../../../lib/voice-calls"

const SAMPLE = {
  loai_cuoc_goi: "Xác nhận đơn",
  muc_tieu: "Xác nhận khách có nhận đơn không, kiểm tra sản phẩm, số tiền, và có đủ địa chỉ giao hàng.",
  lan_goi_thu: 1,
  don_hang: {
    ten_nguoi_nhan: "Nguyễn Văn Thử",
    san_pham: "1 bộ lau nhà tách nước",
    tong_tien_thu: "399.000 đồng, đã gồm phí giao",
    dia_chi_hien_co: "Chưa có",
    dia_chi_con_thieu: "tỉnh thành, phường xã, số nhà hoặc thôn xóm",
  },
  duoc_noi: "Được mở hàng kiểm tra trước khi trả tiền.",
  khong_duoc: "Không báo giá khác, không hứa quà tặng ngoài đơn, không hứa ngày giao chính xác.",
}

/** GET /admin/voice-calls — switch state, what the AI would dial now (dials nothing), last 50 calls. */
export async function GET(_req: MedusaRequest, res: MedusaResponse) {
  try {
    await ensureTable()
    const { due, skipped } = await findDue()
    const { rows } = await getPool().query(
      `SELECT id, order_id, test, attempt, status, outcome, detail, callback_at, talk_sec, note, error, transcript, address->>'text' AS address, address_saved, created_at, ended_at
         FROM voice_call ORDER BY id DESC LIMIT 50`)
    res.json({ live: voiceLive(), due: due.map(({ phone: _p, ...d }) => d), skipped, calls: rows })
  } catch (err: any) {
    res.status(500).json({ error: err.message })
  }
}

/** POST /admin/voice-calls { test_phone } — one test call with a made-up order; never touches POS. */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const phone = String((req.body as any)?.test_phone ?? "").replace(/[\s.-]/g, "")
  if (!/^0[35789]\d{8}$/.test(phone)) return res.status(400).json({ error: "Số di động không hợp lệ" })
  if (!process.env.FIRETELL_API_KEY || !process.env.VOICE_TOOL_SECRET) return res.status(400).json({ error: "Chưa cài FIRETELL_API_KEY / VOICE_TOOL_SECRET" })
  try {
    const r = await dial({ order_id: "THU", phone, attempt: 1, context: SAMPLE, test: true })
    if (!r) return res.status(409).json({ error: "Đang có cuộc gọi tới số này" })
    res.json(r)
  } catch (err: any) {
    res.status(502).json({ error: err.message })
  }
}
