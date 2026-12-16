import { defineWidgetConfig } from "@medusajs/admin-sdk"
import React, { useEffect, useRef, useState } from "react"
import { pixelFieldsError } from "../../lib/pixel-fields"

// ── Image upload + picker ──────────────────────────────────────────────────
function ImageField({ label, hint, value, onChange, previewFit = "cover", previewBg = "transparent", previewValue }: {
  label: string
  hint?: string
  value: string
  onChange: (url: string) => void
  previewFit?: "cover" | "contain"
  previewBg?: string
  previewValue?: string
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const [fieldError, setFieldError] = useState("")

  const extractUploadedUrl = (data: any) =>
    data?.files?.[0]?.url ||
    data?.files?.[0]?.location ||
    data?.uploads?.[0]?.url ||
    data?.uploads?.[0]?.location ||
    data?.url ||
    data?.file?.url ||
    data?.upload?.url ||
    ""

  const displayValue = previewValue ?? value

  const handleUpload = async (file: File) => {
    setUploading(true)
    setFieldError("")
    try {
      const fd = new FormData()
      fd.append("files", file)
      const res = await fetch("/admin/uploads", { method: "POST", credentials: "include", body: fd })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      const url = extractUploadedUrl(data)
      if (url) onChange(url)
      else throw new Error("Upload khong tra ve URL anh")
    } catch (e: any) {
      setFieldError(e?.message || "Upload anh that bai")
    }
    setUploading(false)
  }

  return (
    <div>
      <div style={{ fontSize: 12, fontWeight: 700, color: "#374151", marginBottom: 4 }}>{label}</div>
      {hint && <div style={{ fontSize: 11, color: "#9ca3af", marginBottom: 6 }}>{hint}</div>}
      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <input
          type="text"
          value={value}
          onChange={e => onChange(e.target.value)}
          placeholder="URL ảnh..."
          style={{ flex: 1, padding: "7px 10px", border: "1px solid #e5e7eb", borderRadius: 8, fontSize: 12, outline: "none" }}
        />
        <button type="button" onClick={() => fileRef.current?.click()} disabled={uploading}
          style={{ padding: "7px 10px", border: "1px solid #e5e7eb", borderRadius: 8, fontSize: 11, cursor: "pointer", background: "white", whiteSpace: "nowrap" }}>
          {uploading ? "..." : "⬆️ Upload"}
        </button>
        <input ref={fileRef} type="file" accept="image/*" style={{ display: "none" }}
          onChange={e => { const f = e.target.files?.[0]; if (f) handleUpload(f) }} />
      </div>
      {fieldError && <div style={{ marginTop: 6, fontSize: 11, color: "#dc2626" }}>{fieldError}</div>}
      {displayValue && (
        <img src={displayValue} alt="" style={{ marginTop: 6, height: 64, width: 160, borderRadius: 6, border: "1px solid #e5e7eb", objectFit: previewFit, background: previewBg, maxWidth: 160 }} />
      )}

    </div>
  )
}

function TextField({ label, hint, value, onChange, multiline }: {
  label: string
  hint?: string
  value: string
  onChange: (v: string) => void
  multiline?: boolean
}) {
  return (
    <div>
      <div style={{ fontSize: 12, fontWeight: 700, color: "#374151", marginBottom: 4 }}>{label}</div>
      {hint && <div style={{ fontSize: 11, color: "#9ca3af", marginBottom: 6 }}>{hint}</div>}
      {multiline ? (
        <textarea value={value} onChange={e => onChange(e.target.value)} rows={2}
          style={{ width: "100%", padding: "7px 10px", border: "1px solid #e5e7eb", borderRadius: 8, fontSize: 12, outline: "none", resize: "vertical", boxSizing: "border-box" }} />
      ) : (
        <input type="text" value={value} onChange={e => onChange(e.target.value)}
          style={{ width: "100%", padding: "7px 10px", border: "1px solid #e5e7eb", borderRadius: 8, fontSize: 12, outline: "none", boxSizing: "border-box" }} />
      )}
    </div>
  )
}

// ── Section card wrapper ───────────────────────────────────────────────────
function Section({ title, badge, children }: { title: string; badge?: string; children: React.ReactNode }) {
  return (
    <div style={{ border: "1px solid #e5e7eb", borderRadius: 10, overflow: "hidden", marginBottom: 16 }}>
      <div style={{ background: "#f9fafb", padding: "10px 16px", display: "flex", alignItems: "center", gap: 8, borderBottom: "1px solid #e5e7eb" }}>
        <span style={{ fontWeight: 700, fontSize: 13, color: "#111827" }}>{title}</span>
        {badge && <span style={{ background: "#fef3c7", color: "#92400e", borderRadius: 20, padding: "2px 8px", fontSize: 10, fontWeight: 700 }}>{badge}</span>}
      </div>
      <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 14 }}>{children}</div>
    </div>
  )
}

// ── Main widget ────────────────────────────────────────────────────────────
function HomepageSettingsWidget() {
  const [meta, setMeta] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState("")
  const [loadError, setLoadError] = useState("")
  const [storeId, setStoreId] = useState("")

  const set = (key: string) => (v: string) => setMeta(m => ({ ...m, [key]: v }))
  const val = (key: string) => meta[key] ?? ""

  useEffect(() => {
    // GET /admin/stores returns { stores: [...] }
    fetch("/admin/stores", { credentials: "include" })
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status} — ${r.url}`); return r.json() })
      .then(data => {
        const store = data.stores?.[0]
        if (store) {
          setStoreId(store.id)
          setMeta((store.metadata as Record<string, string>) ?? {})
        } else setLoadError("Không tìm thấy store")
      })
      .catch(e => setLoadError(e.message))
  }, [])

  const save = async () => {
    if (!storeId) { setSaveError("Chưa load được store ID"); return }
    const invalid = pixelFieldsError(val("fb_pixel_id"), val("fb_capi_token"))
    if (invalid) { setSaveError(invalid); return }
    setSaving(true)
    setSaveError("")
    try {
      // POST /admin/stores/{id} to update
      const res = await fetch(`/admin/stores/${storeId}`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ metadata: meta }),
      })
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        setSaveError(`Lỗi ${res.status}: ${d.message || d.error || res.statusText}`)
      } else {
        setSaved(true)
        setTimeout(() => setSaved(false), 3000)
        // Revalidate storefront cache
        fetch("https://www.phanviet.vn/api/revalidate", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-revalidate-secret": "phanviet-revalidate",
          },
          body: JSON.stringify({ tags: ["store", "homepage"] }),
        }).catch(() => {})
      }
    } catch (e: any) {
      setSaveError(e.message)
    }
    setSaving(false)
  }

  return (
    <div style={{ background: "white", border: "1px solid #e5e7eb", borderRadius: 12, padding: 24, marginTop: 16 }}>
      {/* Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>🏠 Cài đặt Trang chủ</h2>
          <p style={{ margin: "4px 0 0", fontSize: 12, color: "#6b7280" }}>Thay đổi ảnh, text trên trang chủ storefront</p>
        </div>
        <button onClick={save} disabled={saving}
          style={{ background: saved ? "#22c55e" : "#f97316", color: "white", border: "none", borderRadius: 8, padding: "10px 24px", fontWeight: 700, fontSize: 14, cursor: "pointer" }}>
          {saved ? "✅ Đã lưu!" : saving ? "Đang lưu..." : "💾 Lưu thay đổi"}
        </button>
      </div>

      {loadError && (
        <div style={{ background: "#fef2f2", border: "1px solid #fca5a5", borderRadius: 8, padding: "10px 14px", marginBottom: 16, fontSize: 13, color: "#dc2626" }}>
          ⚠️ Lỗi load: {loadError}
        </div>
      )}
      {saveError && (
        <div style={{ background: "#fef2f2", border: "1px solid #fca5a5", borderRadius: 8, padding: "10px 14px", marginBottom: 16, fontSize: 13, color: "#dc2626" }}>
          ❌ {saveError}
        </div>
      )}

      {/* Visual map */}
      <div style={{ background: "#f0f9ff", border: "1px solid #bae6fd", borderRadius: 10, padding: 14, marginBottom: 20 }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: "#0369a1", marginBottom: 10 }}>📐 Sơ đồ trang chủ — bấm vào khu vực để biết field tương ứng</div>
        <div style={{ fontFamily: "monospace", fontSize: 11, color: "#374151", lineHeight: 1.8 }}>
          <div style={{ border: "2px solid #f97316", borderRadius: 6, padding: "6px 10px", marginBottom: 4, background: "#fff7ed" }}>
            🖼️ <strong>Hero Banner</strong> — ảnh nền toàn màn hình (hero_image)
            <br />
            <span style={{ marginLeft: 20 }}>✨ Badge: <em>hero_badge</em></span><br />
            <span style={{ marginLeft: 20 }}>📝 Tiêu đề: <em>hero_title_top</em> + <em>hero_title_middle</em> + <em>hero_title_bottom</em> (cam)</span><br />
            <span style={{ marginLeft: 20 }}>📄 Mô tả: <em>hero_description</em></span>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 4, marginBottom: 4 }}>
            {["cat1_image", "cat2_image", "cat3_image"].map((k, i) => (
              <div key={k} style={{ border: "1px solid #6366f1", borderRadius: 6, padding: "5px 8px", background: "#eef2ff", fontSize: 10 }}>
                📦 Danh mục {i + 1}<br /><em>{k}</em>
              </div>
            ))}
          </div>
          <div style={{ border: "2px solid #ef4444", borderRadius: 6, padding: "6px 10px", background: "#fef2f2" }}>
            🎯 <strong>Banner Khuyến mãi</strong> — (promo_image = ảnh nền mờ bên phải)
            <br />
            <span style={{ marginLeft: 20 }}>📝 Tiêu đề: <em>promo_title</em> &nbsp;|&nbsp; Mô tả: <em>promo_desc</em></span>
          </div>
        </div>
      </div>

      <Section title="🏷️ Logo thương hiệu" badge="Header + Footer">
        <ImageField
          label="Logo website"
          hint="Logo hiển thị ở thanh điều hướng và footer. Nên dùng PNG/SVG nền trong suốt, tỷ lệ ngang."
          value={val("store_logo")}
          onChange={set("store_logo")}
          previewFit="contain"
          previewBg="#ffffff"
          previewValue={val("store_logo") || "/logo-vietmate.png.png"}
        />
      </Section>

      {/* Section 1: Hero Banner */}
      <Section title="🖼️ Section 1 — Hero Banner (ảnh nền toàn màn hình)" badge="Ảnh to nhất">
        <ImageField label="Ảnh nền Hero" hint="Ảnh full màn hình phía sau tiêu đề. Khuyến nghị: 1920×870px, chủ thể nằm phía phải." value={val("hero_image")} onChange={set("hero_image")} />
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          <TextField label="✨ Badge nhỏ trên tiêu đề" hint='VD: "THƯƠNG HIỆU GIA DỤNG VIỆT"' value={val("hero_badge")} onChange={set("hero_badge")} />
          <TextField label="📄 Mô tả ngắn" hint="Dòng mô tả nhỏ bên dưới tiêu đề" value={val("hero_description")} onChange={set("hero_description")} multiline />
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12 }}>
          <TextField label='Tiêu đề dòng 1 — trắng' hint='VD: "Nâng tầm"' value={val("hero_title_top")} onChange={set("hero_title_top")} />
          <TextField label='Tiêu đề dòng 2 — trắng' hint='VD: "không gian"' value={val("hero_title_middle")} onChange={set("hero_title_middle")} />
          <TextField label='Tiêu đề dòng 3 — màu cam 🟠' hint='VD: "sống của bạn"' value={val("hero_title_bottom")} onChange={set("hero_title_bottom")} />
        </div>
      </Section>

      {/* Section 2: Category images */}
      <Section title="📦 Section 2 — 3 Danh mục nổi bật (grid ảnh lớn)">
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12 }}>
          <ImageField label="Danh mục 1 (trái)" hint="Khuyến nghị: 600×500px" value={val("cat1_image")} onChange={set("cat1_image")} />
          <ImageField label="Danh mục 2 (giữa)" hint="Khuyến nghị: 600×500px" value={val("cat2_image")} onChange={set("cat2_image")} />
          <ImageField label="Danh mục 3 (phải)" hint="Khuyến nghị: 600×500px" value={val("cat3_image")} onChange={set("cat3_image")} />
        </div>
      </Section>

      {/* Section 3: Promo banner */}
      <Section title="🎯 Section 3 — Banner Khuyến mãi (nền cam đỏ)">
        <ImageField label="Ảnh trang trí bên phải banner" hint="Ảnh mờ 20% opacity, nằm góc phải. VD: ảnh sản phẩm nổi bật. 600×400px." value={val("promo_image")} onChange={set("promo_image")} />
        <div style={{ display: "grid", gridTemplateColumns: "1fr 2fr", gap: 12 }}>
          <TextField label="Tiêu đề banner" hint='VD: "ƯU ĐÃI ĐẶC BIỆT"' value={val("promo_title")} onChange={set("promo_title")} />
          <TextField label="Mô tả banner" hint='VD: "Giảm giá lên đến 50%..."' value={val("promo_desc")} onChange={set("promo_desc")} multiline />
        </div>
      </Section>

      {/* Section: Facebook Pixel */}
      <Section title="📊 Facebook Pixel & Tracking">
        <TextField
          label="Facebook Pixel ID"
          hint="Lấy từ Meta Business Manager → Events Manager → Pixel. VD: 1253926913606924"
          value={val("fb_pixel_id")}
          onChange={set("fb_pixel_id")}
        />
        <div>
          <div style={{ fontSize: 12, fontWeight: 700, color: "#374151", marginBottom: 4 }}>CAPI Access Token</div>
          <div style={{ fontSize: 11, color: "#9ca3af", marginBottom: 6 }}>Lấy từ Meta Events Manager → Pixel → Settings → Conversions API → Generate access token</div>
          <input
            type="password"
            name="fb-capi-token"
            autoComplete="new-password"
            value={val("fb_capi_token")}
            onChange={e => set("fb_capi_token")(e.target.value)}
            placeholder="EAAxxxxx..."
            style={{ width: "100%", padding: "7px 10px", border: "1px solid #e5e7eb", borderRadius: 8, fontSize: 12, outline: "none", boxSizing: "border-box" }}
          />
          {val("fb_capi_token") && (
            <div style={{ marginTop: 4, fontSize: 11, color: "#22c55e" }}>✅ Đã có token</div>
          )}
        </div>
        <div style={{ background: "#f0f9ff", border: "1px solid #bae6fd", borderRadius: 8, padding: "10px 14px", fontSize: 12, color: "#0369a1" }}>
          💡 Pixel ID + Token được lưu trong store metadata (mã hóa). Storefront tự đọc — không cần env var Railway.
        </div>
      </Section>

      {/* Section: Social Proof Popup */}
      <Section title="🔔 Thông báo khách vừa mua (Social Proof)">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 16px", background: "#f8fafc", borderRadius: 10, border: "1px solid #e5e7eb" }}>
          <div>
            <div style={{ fontWeight: 700, fontSize: 13, color: "#1e293b" }}>Hiển thị popup "Khách vừa đặt hàng"</div>
            <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>Popup nhỏ góc dưới trái, tự ẩn sau 5 giây, tăng trust cho khách mới</div>
          </div>
          <button
            onClick={() => setMeta(m => ({ ...m, social_proof_enabled: m.social_proof_enabled === "false" ? "true" : "false" }))}
            style={{
              width: 48,
              height: 26,
              borderRadius: 13,
              border: "none",
              cursor: "pointer",
              background: meta.social_proof_enabled === "false" ? "#d1d5db" : "#22c55e",
              position: "relative",
              transition: "background 0.2s",
              flexShrink: 0,
            }}
          >
            <span style={{
              position: "absolute",
              top: 3,
              left: meta.social_proof_enabled === "false" ? 3 : 23,
              width: 20,
              height: 20,
              borderRadius: "50%",
              background: "#fff",
              boxShadow: "0 1px 4px rgba(0,0,0,0.2)",
              transition: "left 0.2s",
              display: "block",
            }} />
          </button>
        </div>
        <div style={{ fontSize: 11, color: "#94a3b8", marginTop: 8, paddingLeft: 4 }}>
          💡 Tên khách & thành phố được tạo ngẫu nhiên — chỉ mang tính tham khảo, không lấy data thật
        </div>
      </Section>

      {/* Save button bottom */}
      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 8 }}>
        <button onClick={save} disabled={saving}
          style={{ background: saved ? "#22c55e" : "#f97316", color: "white", border: "none", borderRadius: 8, padding: "10px 28px", fontWeight: 700, fontSize: 14, cursor: "pointer" }}>
          {saved ? "✅ Đã lưu!" : saving ? "Đang lưu..." : "💾 Lưu thay đổi"}
        </button>
      </div>
    </div>
  )
}

export const config = defineWidgetConfig({
  zone: "store.details.after",
})

export default HomepageSettingsWidget
