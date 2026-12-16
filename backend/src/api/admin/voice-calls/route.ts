import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { dial, keysReady, listSchedule, liveSince, setLive } from "../../../lib/voice-calls"
import { actorName } from "../voice-schedule/_lib"

const SAMPLE = {
  loai_cuoc_goi: "Xác nhận đơn",
  muc_tieu: "Xác nhận khách có nhận đơn không, kiểm tra sản phẩm, số tiền, và có đủ địa chỉ giao hàng.",
  lan_goi_thu: 1,
  cau_noi_tiep_theo: "Dạ có phải em đang gọi cho Nguyễn Văn Thử không ạ?",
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

/** GET /admin/voice-calls — switch state + schedule of the last 7 days. */
export async function GET(_req: MedusaRequest, res: MedusaResponse) {
  try {
    res.json({ ready: keysReady(), live_since: await liveSince(), rows: await listSchedule() })
  } catch (err: any) {
    res.status(500).json({ error: err.message })
  }
}

/**
 * POST /admin/voice-calls — { live: boolean } turns the AI on/off for real customers;
 * { test_phone } places one test call with a made-up order and never touches POS.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const b = (req.body ?? {}) as any
  if (!keysReady()) return res.status(400).json({ error: "Chưa cài FIRETELL_API_KEY / VOICE_TOOL_SECRET" })
  try {
    if (typeof b.live === "boolean") {
      await setLive(b.live, await actorName(req))
      return res.json({ live_since: await liveSince() })
    }
    const phone = String(b.test_phone ?? "").replace(/[\s.-]/g, "")
    if (!/^0[35789]\d{8}$/.test(phone)) return res.status(400).json({ error: "Số di động không hợp lệ" })
    const r = await dial({ order_id: "THU", phone, attempt: 1, context: SAMPLE, test: true })
    if (!r) return res.status(409).json({ error: "Đang có cuộc gọi tới số này" })
    res.json(r)
  } catch (err: any) {
    res.status(502).json({ error: err.message })
  }
}
