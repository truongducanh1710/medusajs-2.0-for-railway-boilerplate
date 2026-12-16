import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { getPool } from "../../../../lib/db"
import { pos } from "../../../../lib/sale-queue"
import { matchAddress } from "../../../../lib/voice-address"
import { openCall, secretOk } from "../../../../lib/voice-calls"
import { fmtVnTime, missingAddress, OUTCOMES, parseVnTime, refuseOutcome, type Outcome } from "../../../../lib/voice-rules"

/**
 * POST /hooks/voice/:tool — webhook tools for the Firetell voice agent.
 *
 * Needs the shared secret header, and a call the web itself started: the order comes from the
 * voice_call row, never from what the agent or the caller says. Test calls use a made-up
 * order and write nothing to POS. The POS note is written once, after the call (voice-calls.ts).
 */
const LABEL = { tinh: "tỉnh hoặc thành phố", quan_huyen: "quận hoặc huyện", phuong_xa: "phường hoặc xã" } as const
const CALL_BACK = "Xin lỗi khách, nói nhân viên sẽ gọi lại, rồi chào và gọi end_call."

async function addressMissing(call: any): Promise<string[]> {
  if (call.address_saved) return []
  if (call.test) return String(call.context?.don_hang?.dia_chi_con_thieu ?? "").split(", ").filter((x) => x && x !== "không thiếu")
  return missingAddress((await pos("GET", `/orders/${call.order_id}`))?.data)
}

async function saveAddress(call: any): Promise<void> {
  const o = (await pos("GET", `/orders/${call.order_id}`))?.data
  if (o?.status !== 0) throw new Error("đơn không còn ở trạng thái Mới")
  const a = call.address
  const r = await pos("PUT", `/orders/${call.order_id}`, {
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
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  if (!secretOk(req.headers["x-voice-secret"])) return res.status(403).json({ loi: "Không có quyền" })
  const body = (req.body ?? {}) as any
  const a = body.arguments ?? {}
  const str = (v: unknown, max = 200) => String(v ?? "").trim().slice(0, max)
  const tool = req.params.tool
  try {
    const call = await openCall(str(body.call_id, 80), body.called_number, body.caller?.number)
    if (!call) {
      console.warn(`[voice] ${tool}: không khớp cuộc gọi nào, call_id=${str(body.call_id, 80)}`)
      return res.json({ loi: "Không tìm thấy đơn của cuộc gọi này.", viec_can_lam: CALL_BACK })
    }
    const db = getPool()

    if (tool === "lay_don_hang") return res.json(call.context)

    if (tool === "kiem_tra_dia_chi") {
      await db.query(`UPDATE voice_call SET address = NULL WHERE id = $1`, [call.id])
      const r = await matchAddress({ tinh: str(a.tinh), quan_huyen: str(a.quan_huyen), phuong_xa: str(a.phuong_xa) })
      if (r.status === "need") return res.json({ ket_qua: "thieu", viec_can_lam: `Hỏi khách thêm ${LABEL[r.field]}, rồi gọi lại tool này với đủ các phần.` })
      if (r.status !== "found") {
        return res.json({
          ket_qua: r.status === "many" ? "nhieu_noi_trung_ten" : "khong_tim_thay",
          phan_can_hoi_lai: LABEL[r.field],
          goi_y: r.suggestions,
          viec_can_lam: r.suggestions.length
            ? "Hỏi khách có phải một trong các gợi ý không. Không tự chọn thay khách."
            : `Nhờ khách nói lại ${LABEL[r.field]}. Đã hỏi lại 2 lần vẫn không được thì ghi ket_qua là thieu_dia_chi.`,
        })
      }
      const detail = str(a.so_nha)
      if (!detail) return res.json({ ket_qua: "thieu", da_co: r.text, viec_can_lam: "Hỏi khách số nhà, tên đường hoặc thôn xóm, rồi gọi lại tool này với đủ các phần." })
      const text = `${detail}, ${r.text}`
      await db.query(`UPDATE voice_call SET address = $2, address_saved = false WHERE id = $1`, [call.id, JSON.stringify({ codes: r.codes, detail, text })])
      return res.json({ ket_qua: "tim_thay", dia_chi: text, viec_can_lam: "Đọc lại nguyên địa chỉ này và hỏi đúng chưa. Khách nói đúng thì gọi luu_dia_chi." })
    }

    if (tool === "luu_dia_chi") {
      if (!call.address) return res.json({ da_luu: false, viec_can_lam: "Chưa có địa chỉ nào được kiểm tra. Gọi kiem_tra_dia_chi trước." })
      if (a.khach_da_xac_nhan !== true) return res.json({ da_luu: false, viec_can_lam: `Đọc lại "${call.address.text}" và chờ khách nói đúng rồi mới lưu.` })
      if (!call.test) await saveAddress(call)
      await db.query(`UPDATE voice_call SET address_saved = true WHERE id = $1`, [call.id])
      return res.json({ da_luu: true, dia_chi: call.address.text, viec_can_lam: "Nói em đã ghi nhận địa chỉ, rồi tiếp tục bước sau." })
    }

    if (tool === "ghi_ket_qua") {
      const outcome = str(a.ket_qua) as Outcome
      if (!(outcome in OUTCOMES) || ["may_ban", "khong_ro"].includes(outcome)) return res.json({ da_ghi: false, viec_can_lam: "ket_qua không hợp lệ, chọn đúng một giá trị trong danh sách." })
      let callbackAt: number | null = null
      if (outcome === "hen") {
        callbackAt = parseVnTime(str(a.gio_hen), Date.now())
        if (!callbackAt) return res.json({ da_ghi: false, viec_can_lam: "Giờ hẹn chưa hợp lệ. Hỏi khách một ngày giờ cụ thể trong 7 ngày tới, rồi gọi lại với gio_hen dạng 2026-12-17T14:00." })
      }
      const refused = outcome === "dong_y" ? refuseOutcome(outcome, call.outcome, await addressMissing(call), !!call.address && !call.address_saved) : null
      if (refused) return res.json({ da_ghi: false, viec_can_lam: refused })
      await db.query(`UPDATE voice_call SET outcome = $2, callback_at = $3, detail = $4 WHERE id = $1`,
        [call.id, outcome, callbackAt ? new Date(callbackAt) : null, str(a.ghi_chu, 300) || null])
      return res.json({
        da_ghi: true,
        viec_can_lam: outcome === "knm" ? "Gọi end_call ngay, không nói gì thêm."
          : outcome === "hen" ? `Nhắc lại giờ hẹn ${fmtVnTime(callbackAt!)}, chào rồi gọi end_call.`
          : outcome === "dong_y" ? "Dặn khách để ý điện thoại khi bưu tá gọi, cảm ơn, chào rồi gọi end_call."
          : "Nói em đã ghi nhận, nhân viên sẽ xử lý. Không hỏi chốt đơn nữa. Chào rồi gọi end_call.",
      })
    }
    return res.status(404).json({ loi: "Không có tool này" })
  } catch (err: any) {
    console.error(`[voice] ${tool}:`, err.message)
    return res.status(502).json({ loi: `Hệ thống đang lỗi. Thử lại 1 lần. Vẫn lỗi thì: ${CALL_BACK}` })
  }
}
