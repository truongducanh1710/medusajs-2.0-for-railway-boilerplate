import { Fragment, useEffect, useState } from "react"
import { apiJson } from "../lib/api-client"
import { useCurrentPermissions } from "../lib/use-permissions"

type Call = { id: number; at: string; status: string; talk_sec: number | null; note: string | null; error: string | null; transcript: string | null }
type Row = {
  order_id: string; status: string; due_at: string; attempt: number; reason: string; why: string | null; updated_at: string
  customer_name: string | null; customer_phone: string | null; cod: string | null; products: string | null; calls: Call[]
}

const STATUS: Record<string, { label: string; cls: string }> = {
  dang_goi: { label: "Đang gọi", cls: "bg-green-100 text-green-700" },
  cho: { label: "Chờ gọi", cls: "bg-violet-100 text-violet-700" },
  chuyen_sale: { label: "Đã chuyển sale", cls: "bg-orange-100 text-orange-700" },
  bo_qua: { label: "AI bỏ qua", cls: "bg-gray-100 text-gray-600" },
  huy: { label: "Đã hủy lịch", cls: "bg-gray-100 text-gray-600" },
  xong: { label: "Xong", cls: "bg-gray-100 text-gray-600" },
}
const FILTERS = [
  { id: "", label: "Tất cả" },
  { id: "cho", label: "Chờ gọi" },
  { id: "chuyen_sale", label: "Đã chuyển sale" },
  { id: "bo_qua", label: "AI bỏ qua" },
]

const fmt = (iso: string) => new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", day: "numeric", month: "numeric" })
const BTN = "px-2 py-1 border border-gray-200 rounded-md text-xs text-gray-700 hover:bg-gray-50 disabled:opacity-40"

/** Tab "Lịch AI gọi": what the AI will dial next, what it did, and the on/off switch. */
export default function AiCallSchedule() {
  const { has } = useCurrentPermissions()
  const isAdmin = has("page.ai-settings.manage")
  const canEdit = isAdmin || has("page.don-hang.edit") || has("page.cskh-goi-khach.call")
  const [data, setData] = useState<{ ready: boolean; live_since: string | null; rows: Row[] } | null>(null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState("")
  const [filter, setFilter] = useState("")
  const [open, setOpen] = useState<string | null>(null)
  const [moving, setMoving] = useState<{ id: string; at: string } | null>(null)

  const load = async () => {
    try {
      setData(await apiJson("/admin/voice-calls"))
      setError("")
    } catch (e: any) {
      setError(e.message)
    }
  }
  useEffect(() => { void load() }, [])
  // Follow a running call; otherwise the page only reloads on demand.
  const calling = data?.rows.some((r) => r.status === "dang_goi")
  useEffect(() => {
    if (!calling) return
    const t = setInterval(load, 10_000)
    return () => clearInterval(t)
  }, [calling])

  const run = async (key: string, url: string, body: unknown) => {
    setBusy(key)
    try {
      await apiJson(url, "POST", body)
      setMoving(null)
      await load()
    } catch (e: any) {
      setError(e.message)
    } finally {
      setBusy("")
    }
  }
  const act = (id: string, action: string, due_at?: string) => run(id, "/admin/voice-schedule", { order_id: id, action, due_at })
  const toggle = () => {
    const on = !data?.live_since
    if (confirm(on
      ? "Bật AI gọi khách thật?\nTừ lúc này, đơn mới trên phanviet.vn sẽ được AI gọi ngay, 24/24. Đơn đặt trước đó không bị gọi, trừ đơn đang chờ sẵn trong lịch."
      : "Tắt AI gọi?\nCuộc đang gọi vẫn nói nốt. Các đơn còn lại hiện lại bình thường trong hàng đợi của sale.")) void run("live", "/admin/voice-calls", { live: on })
  }

  if (!data) return <div className="text-center py-16 text-gray-400">{error ? `Không tải được: ${error}` : "Đang tải..."}</div>
  const live = !!data.live_since
  const rows = data.rows.filter((r) => !filter || r.status === filter)

  return (
    <div className="space-y-4">
      <div className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4 ${live ? "border-green-200 bg-green-50" : "border-gray-200 bg-gray-50"}`}>
        <div>
          <div className="font-medium">{live ? `AI đang bật từ ${fmt(data.live_since!)}` : "AI đang tắt"}</div>
          <div className="text-sm text-gray-500">
            {!data.ready ? "Máy chủ chưa có khóa kết nối tổng đài AI."
              : live ? "Đơn mới trên phanviet.vn được gọi ngay. Không nghe máy thì gọi lại sau 2 giờ, rồi 4 giờ, sau đó chuyển sale."
              : "Không có khách nào được AI gọi. Sale gọi như bình thường."}
          </div>
        </div>
        <div className="flex gap-2">
          <button onClick={() => void load()} className="px-3 py-2 border border-gray-200 bg-white rounded-lg text-sm hover:bg-gray-50">Làm mới</button>
          {isAdmin && (
            <button
              onClick={toggle}
              disabled={!data.ready || busy === "live"}
              className={`px-4 py-2 rounded-lg text-sm text-white disabled:opacity-50 ${live ? "bg-red-600 hover:bg-red-700" : "bg-violet-600 hover:bg-violet-700"}`}
            >
              {live ? "Tắt AI gọi" : "Bật AI gọi"}
            </button>
          )}
        </div>
      </div>

      {error && <div role="alert" className="rounded-lg bg-red-50 px-4 py-2 text-sm text-red-700">{error}</div>}

      <div className="flex flex-wrap gap-2 text-sm">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            onClick={() => setFilter(f.id)}
            className={`px-3 py-1.5 rounded-lg border ${filter === f.id ? "border-violet-600 bg-violet-600 text-white" : "border-gray-200 text-gray-600 hover:bg-gray-50"}`}
          >
            {f.label} ({f.id ? data.rows.filter((r) => r.status === f.id).length : data.rows.length})
          </button>
        ))}
      </div>

      {rows.length === 0 ? (
        <div className="text-center py-16 text-gray-400">{live ? "Chưa có đơn nào. Đơn mới trên phanviet.vn sẽ hiện ở đây." : "Chưa có lịch gọi nào."}</div>
      ) : (
        <div className="border rounded-xl overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-left text-xs text-gray-500">
              <tr>
                <th className="px-3 py-2 font-medium">Giờ gọi</th>
                <th className="px-3 py-2 font-medium">Đơn / khách</th>
                <th className="px-3 py-2 font-medium">Sản phẩm</th>
                <th className="px-3 py-2 font-medium">Lần</th>
                <th className="px-3 py-2 font-medium">Trạng thái</th>
                <th className="px-3 py-2 font-medium"><span className="sr-only">Thao tác</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const st = STATUS[r.status] ?? { label: r.status, cls: "bg-gray-100 text-gray-600" }
                const waiting = r.status === "cho"
                return (
                  <Fragment key={r.order_id}>
                    <tr className="border-t align-top">
                      <td className="px-3 py-2 whitespace-nowrap">{waiting ? fmt(r.due_at) : <span className="text-gray-400">{fmt(r.updated_at)}</span>}</td>
                      <td className="px-3 py-2">
                        <div className="font-medium">#{r.order_id} {r.customer_name}</div>
                        <div className="text-xs text-gray-500">{r.customer_phone}</div>
                      </td>
                      <td className="px-3 py-2 max-w-[240px]">
                        <div className="truncate" title={r.products ?? ""}>{r.products ?? "—"}</div>
                        {r.cod != null && <div className="text-xs text-gray-500">{Number(r.cod).toLocaleString("vi-VN")}đ</div>}
                      </td>
                      <td className="px-3 py-2">{r.attempt}</td>
                      <td className="px-3 py-2">
                        <span className={`inline-block px-2 py-0.5 rounded-full text-xs whitespace-nowrap ${st.cls}`}>{st.label}</span>
                        <div className="text-xs text-gray-500 mt-1">{r.why ?? r.reason}</div>
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap justify-end gap-1">
                          {canEdit && r.status !== "dang_goi" && r.status !== "xong" && (
                            <>
                              <button className={BTN} disabled={!live || !!busy} onClick={() => confirm(`AI gọi ngay cho ${r.customer_name ?? "khách"} (#${r.order_id})?`) && void act(r.order_id, "goi_ngay")}>Gọi ngay</button>
                              <button className={BTN} disabled={!live || !!busy} onClick={() => setMoving({ id: r.order_id, at: "" })}>Dời giờ</button>
                            </>
                          )}
                          {canEdit && waiting && (
                            <>
                              <button className={BTN} disabled={!!busy} onClick={() => void act(r.order_id, "chuyen_sale")}>Chuyển sale</button>
                              <button className={BTN} disabled={!!busy} onClick={() => void act(r.order_id, "huy")}>Hủy lịch</button>
                            </>
                          )}
                          {r.calls.length > 0 && (
                            <button className={BTN} aria-expanded={open === r.order_id} onClick={() => setOpen(open === r.order_id ? null : r.order_id)}>
                              {open === r.order_id ? "Ẩn" : `Xem ${r.calls.length} cuộc gọi`}
                            </button>
                          )}
                        </div>
                        {moving?.id === r.order_id && (
                          <div className="mt-2 flex flex-wrap justify-end gap-1">
                            <input
                              type="datetime-local"
                              aria-label="Giờ gọi mới"
                              value={moving.at}
                              onChange={(e) => setMoving({ id: r.order_id, at: e.target.value })}
                              className="border rounded-md px-2 py-1 text-xs"
                            />
                            {/* The input has no time zone: it is always Vietnam time. */}
                            <button className={BTN} disabled={!moving.at || !!busy} onClick={() => void act(r.order_id, "doi_gio", `${moving.at}:00+07:00`)}>Lưu</button>
                            <button className={BTN} onClick={() => setMoving(null)}>Bỏ</button>
                          </div>
                        )}
                      </td>
                    </tr>
                    {open === r.order_id && (
                      <tr className="bg-gray-50">
                        <td colSpan={6} className="px-3 py-3 space-y-3">
                          {r.calls.map((c) => (
                            <div key={c.id} className="rounded-lg border bg-white p-3">
                              <div className="text-xs text-gray-500">{fmt(c.at)}{c.talk_sec ? ` · nói ${c.talk_sec} giây` : ""}</div>
                              {c.note && <div className="mt-1 font-medium">{c.note}</div>}
                              {c.error && <div className="mt-1 text-red-700">{c.error}</div>}
                              {c.transcript && <div className="mt-2 whitespace-pre-line text-gray-700">{c.transcript.replace(/^Agent:/gm, "AI:").replace(/^Client:/gm, "Khách:")}</div>}
                            </div>
                          ))}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
