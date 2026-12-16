import { defineMiddlewares } from "@medusajs/framework/http"
import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Modules } from "@medusajs/framework/utils"
import multer from "multer"
import { validateBundleShippingCart } from "../lib/bundle-shipping"
import { publicMetadataFilter } from "../lib/public-metadata"
import { ROLE_PRESETS } from "../admin/lib/permissions"
import { FREELANCE_ROLE } from "../lib/freelance-scope"
import { freelanceGuard } from "./_freelance-guard"

const MKT_CHAT_MAX_SIZE = 50 * 1024 * 1024
const mktChatUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MKT_CHAT_MAX_SIZE } })

function mktChatUploadHandler(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  mktChatUpload.single("file")(req as any, res as any, (err: any) => {
    if (err) {
      if (err.code === "LIMIT_FILE_SIZE") {
        return res.status(400).json({ error: "File vượt quá 50MB. Vui lòng chọn file nhỏ hơn." })
      }
      return res.status(400).json({ error: err.message || "Upload file thất bại" })
    }
    next()
  })
}

// Upload tai lieu noi bo — cung cau hinh voi mkt-chat (memory storage, 50MB).
function taiLieuUploadHandler(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  mktChatUpload.single("file")(req as any, res as any, (err: any) => {
    if (err) {
      if (err.code === "LIMIT_FILE_SIZE") {
        return res.status(400).json({ error: "File vượt quá 50MB. Vui lòng chọn file nhỏ hơn." })
      }
      return res.status(400).json({ error: err.message || "Upload file thất bại" })
    }
    next()
  })
}

export function resolveUserPerms(metadata: any): string[] {
  const explicit: string[] = Array.isArray(metadata?.permissions) ? metadata.permissions : []
  const role: string = metadata?.role ?? ""
  // Freelance là gói cố định: bỏ qua quyền tick tay, để không ai vô tình mở thêm trang
  // số liệu chung cho freelancer (preset + allowlist trong _freelance-guard.ts đi cùng nhau).
  if (role === FREELANCE_ROLE) return [...(ROLE_PRESETS[FREELANCE_ROLE] ?? [])]
  const fromRole: string[] = role && ROLE_PRESETS[role] ? (ROLE_PRESETS[role] as string[]) : []
  // union: role permissions + any extra explicit permissions
  return [...new Set([...fromRole, ...explicit])]
}

// Quyền được coi là đạt khi request đã qua freelanceGuard (req.freelanceScope): các quyền
// này chỉ có nghĩa "được xem số liệu chung", mà dữ liệu trả cho freelancer đã bị lọc về
// đúng người gọi. KHÔNG thêm quyền thao tác (approve/manage/...) vào đây.
const SCOPED_GRANTS = ["page.bao-cao.view"]

function effectivePerms(req: MedusaRequest, metadata: any): string[] {
  const perms = resolveUserPerms(metadata)
  return (req as any).freelanceScope ? [...perms, ...SCOPED_GRANTS] : perms
}

function requirePerm(...needed: string[]) {
  return async (req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) => {
    try {
      const auth = (req as any).auth_context
      if (auth?.actor_type !== "user" || !auth?.actor_id) {
        return res.status(401).json({ error: "Unauthenticated" })
      }
      const userModule = req.scope.resolve(Modules.USER)
      const user = await userModule.retrieveUser(auth.actor_id, { select: ["id", "email", "metadata"] })

      if (user.email && user.email === process.env.SUPER_ADMIN_EMAIL) return next()

      const perms = effectivePerms(req, user.metadata)
      if (!needed.every((p) => perms.includes(p))) {
        return res.status(403).json({ error: "Forbidden", required: needed, current: perms })
      }
      next()
    } catch {
      return res.status(403).json({ error: "Forbidden" })
    }
  }
}

// Like requirePerm but passes when the user holds ANY of the listed perms.
// Use when one route serves several roles and the handler enforces the rest.
function requireAnyPerm(...accepted: string[]) {
  return async (req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) => {
    try {
      const auth = (req as any).auth_context
      if (auth?.actor_type !== "user" || !auth?.actor_id) {
        return res.status(401).json({ error: "Unauthenticated" })
      }
      const userModule = req.scope.resolve(Modules.USER)
      const user = await userModule.retrieveUser(auth.actor_id, { select: ["id", "email", "metadata"] })

      if (user.email && user.email === process.env.SUPER_ADMIN_EMAIL) return next()

      const perms = effectivePerms(req, user.metadata)
      if (!accepted.some((p) => perms.includes(p))) {
        return res.status(403).json({ error: "Forbidden", required: accepted, current: perms })
      }
      next()
    } catch {
      return res.status(403).json({ error: "Forbidden" })
    }
  }
}

/**
 * Guard cho nhóm /admin/pancake-sync/report*.
 *
 * Mặc định đòi page.bao-cao.view. Riêng 2 route NHẬP chi phí chấp nhận thêm
 * page.nhap-chi-phi.manage, để nhân sự chỉ điền số không phải cầm quyền xem
 * toàn bộ báo cáo doanh số/LNG. Ngoại lệ đặt ở đây (không tách thành rule riêng)
 * vì Medusa cộng dồn mọi rule khớp matcher — rule riêng không thay thế được catch-all.
 */
const COST_ENTRY_PATHS = ["/mkt-cost-gg-manual", "/mkt-cost-marketplace"]

// Endpoint cấp dữ liệu cho tab "Sàn TMĐT". Nhân sự vận hành sàn chỉ cần quyền hẹp
// page.bao-cao.sanTMDT là gọi được, KHÔNG cần page.bao-cao.view (vốn mở toàn bộ
// doanh số/LNG/sale). Chặn ở đây mới là chặn thật — ẩn tab ngoài UI chỉ là giao diện,
// gõ thẳng URL API vẫn qua nếu backend không kiểm.
const MARKETPLACE_PATHS = ["/marketplace-lng"]

const reportGuard = (req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) => {
  // originalUrl luôn là path đầy đủ kèm query; req.path có thể đã bị cắt theo mount point.
  const url = ((req as any).originalUrl || req.path || "").split("?")[0]
  const isCostEntry = COST_ENTRY_PATHS.some((p) => url.includes("/report" + p))
  const isMarketplace = MARKETPLACE_PATHS.some((p) => url.includes("/report" + p))
  const check = isCostEntry
    ? requireAnyPerm("page.bao-cao.view", "page.nhap-chi-phi.manage")
    : isMarketplace
    ? requireAnyPerm("page.bao-cao.view", "page.bao-cao.sanTMDT")
    : requirePerm("page.bao-cao.view")
  return check(req, res, next)
}

// CORS middleware cho Chrome Extension
const extensionCors = (req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) => {
  const origin = req.headers.origin || ""
  // Cho phép chrome-extension://* và moz-extension://*
  if (origin.startsWith("chrome-extension://") || origin.startsWith("moz-extension://")) {
    res.setHeader("Access-Control-Allow-Origin", origin)
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,OPTIONS")
    res.setHeader("Access-Control-Allow-Headers", "Content-Type,Authorization,x-medusa-access-token")
    res.setHeader("Access-Control-Allow-Credentials", "true")
  }
  if (req.method === "OPTIONS") return res.status(204).end()
  return next()
}

export default defineMiddlewares({
  routes: [
    // No method → global middleware, runs before every /store route (core ones included).
    { matcher: "/store", middlewares: [publicMetadataFilter] },
    { matcher: "/store/capi", method: ["POST"], bodyParser: { sizeLimit: "16kb" } },
    { matcher: "/store/carts/:id/bundle-shipping", method: ["POST"], bodyParser: { sizeLimit: "10kb" } },
    { matcher: "/store/carts/:id/group-lines", method: ["POST"], bodyParser: { sizeLimit: "10kb" } },
    { matcher: "/store/track/event", method: ["POST"], bodyParser: { sizeLimit: "16kb" } },
    { matcher: "/store/tu-van", method: ["POST"], bodyParser: { sizeLimit: "16kb" } },
    { matcher: "/store/group-ship-quote", method: ["POST"], bodyParser: { sizeLimit: "2kb" } },
    {
      matcher: "/store/carts/:id/complete",
      method: ["POST"],
      middlewares: [async (req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) => {
        try {
          await validateBundleShippingCart(req.scope, req.params.id)
          return next()
        } catch (error: any) {
          return res.status(400).json({ message: error?.message || "Phí vận chuyển chưa hợp lệ." })
        }
      }],
    },
    // Freelance: không khai method → middleware toàn cục, chạy sau xác thực và TRƯỚC mọi
    // route /admin (kể cả route Medusa gốc). Xem _freelance-guard.ts.
    { matcher: "/admin", middlewares: [freelanceGuard] },

    // Body parser cho product-content (giữ nguyên)
    {
      matcher: "/admin/product-content",
      method: ["POST"],
      bodyParser: { sizeLimit: "100mb" },
    },
    // Video analyze — nhận base64 video từ browser (~50MB)
    {
      matcher: "/admin/marketing-video/:id/analyze",
      method: ["POST"],
      bodyParser: { sizeLimit: "100mb" },
    },
    // Product update — sản phẩm có metadata/variants lớn (vd combo đơn) có thể vượt limit mặc định
    {
      matcher: "/admin/products/:id",
      method: ["POST"],
      bodyParser: { sizeLimit: "20mb" },
    },

    // Webhook Dohana: chữ ký x-dhn-sign là HMAC-SHA256 của CHUỖI BODY GỐC, nên phải giữ
    // lại raw body. Không có cờ này thì Medusa chỉ để lại object đã parse, và mọi webhook
    // đều bị từ chối vì JSON.stringify dựng lại không trùng byte với bản Dohana đã ký.
    {
      matcher: "/hooks/dohana",
      method: ["POST"],
      bodyParser: { preserveRawBody: true },
    },

    // MKT chat upload - multipart image/file payloads, parsed vào req.files bằng multer (memory storage)
    {
      matcher: "/admin/mkt-chat/channels/*/upload",
      method: ["POST"],
      middlewares: [mktChatUploadHandler],
    },
    // Upload tai lieu — multipart, parse vao req.file bang multer
    {
      matcher: "/admin/tai-lieu/upload",
      method: ["POST"],
      middlewares: [taiLieuUploadHandler],
    },
    // CORS cho Chrome Extension — phải đứng trước auth middleware
    {
      matcher: "/admin/1688-import",
      method: ["POST", "OPTIONS"],
      middlewares: [extensionCors],
    },
    {
      matcher: "/admin/1688-auth",
      method: ["POST", "OPTIONS"],
      middlewares: [extensionCors],
    },

    // Agent Video — xem thi chi can view, moi thao tac GHI (cap han muc, khoa video)
    // deu doi manage: day la cac nut dieu khien truc tiep viec agent tieu tien.
    { matcher: "/admin/agent-video/videos", method: ["GET"], middlewares: [requirePerm("page.agent-video.view")] },
    { matcher: "/admin/agent-video/decisions", method: ["GET"], middlewares: [requirePerm("page.agent-video.view")] },
    { matcher: "/admin/agent-video/grant", method: ["POST", "DELETE"], middlewares: [requirePerm("page.agent-video.manage")] },
    { matcher: "/admin/agent-video/lock", method: ["POST"], middlewares: [requirePerm("page.agent-video.manage")] },
    { matcher: "/admin/agent-video/campaigns", method: ["GET"], middlewares: [requirePerm("page.agent-video.view")] },
    { matcher: "/admin/agent-video/campaigns", method: ["POST", "DELETE"], middlewares: [requirePerm("page.agent-video.manage")] },

    // Tai lieu noi bo. Trang mo cho moi nguoi dang nhap — phan quyen nam o TUNG THU MUC
    // (view_roles/edit_roles), duoc kiem tra trong chinh route chu khong o middleware,
    // vi middleware khong biet request dang dong toi thu muc nao.
    // Rieng thao tac tren THU MUC (tao/sua/xoa = dat phan quyen) thi chan cung o day.
    { matcher: "/admin/tai-lieu/folders", method: ["POST"], middlewares: [requirePerm("page.tai-lieu.manage")] },
    { matcher: "/admin/tai-lieu/folders/*", method: ["PATCH", "DELETE"], middlewares: [requirePerm("page.tai-lieu.manage")] },

    // Custom routes — permission guards
    { matcher: "/admin/pancake-sync", method: ["POST"], middlewares: [requirePerm("page.pancake-sync.run")] },
    { matcher: "/admin/pancake-sync/cleanup", method: ["POST"], middlewares: [requirePerm("page.pancake-sync.run")] },
    { matcher: "/admin/pancake-sync/backfill-care", method: ["POST"], middlewares: [requirePerm("page.pancake-sync.run")] },
    { matcher: "/admin/pancake-sync/backfill-shop-name", method: ["GET", "POST"], middlewares: [requirePerm("page.pancake-sync.run")] },
    { matcher: "/admin/pancake-sync/active-orders", method: ["POST"], middlewares: [requirePerm("page.don-hang.view")] },
    { matcher: "/admin/pancake-sync/status*", method: ["GET"], middlewares: [requirePerm("page.pancake-sync.view")] },
    { matcher: "/admin/pancake-sync/jobs*", method: ["GET"], middlewares: [requirePerm("page.pancake-sync.view")] },
    { matcher: "/admin/pancake-sync/logs*", method: ["GET"], middlewares: [requirePerm("page.pancake-sync.view")] },
    { matcher: "/admin/pancake-sync/pull-by-status", method: ["POST"], middlewares: [requirePerm("page.pancake-sync.run")] },
    { matcher: "/admin/pancake-sync/repush-order", method: ["GET", "POST"], middlewares: [requirePerm("page.pancake-sync.run")] },
    { matcher: "/admin/dohana-sync", method: ["POST"], middlewares: [requirePerm("page.dohana-sync.run")] },
    { matcher: "/admin/dohana-sync/videos*", method: ["GET"], middlewares: [requirePerm("page.dohana-sync.view")] },
    { matcher: "/admin/dohana-sync/status*", method: ["GET"], middlewares: [requirePerm("page.dohana-sync.view")] },
    { matcher: "/admin/dohana-sync/genlink*", method: ["POST"], middlewares: [requirePerm("page.dohana-sync.view")] },
    // Đánh dấu hàng hoàn đã về kho — GHI trạng thái lên Pancake POS, khó rút lại, nên
    // đòi quyền chạy sync chứ không chỉ quyền xem.
    { matcher: "/admin/dohana-sync/hang-hoan", method: ["POST"], middlewares: [requirePerm("page.dohana-sync.run")] },
    { matcher: "/admin/ity-cdr-sync", method: ["POST"], middlewares: [requirePerm("page.ity-cdr.run")] },
    { matcher: "/admin/ity-cdr-sync/status*", method: ["GET"], middlewares: [requirePerm("page.ity-cdr.view")] },
    { matcher: "/admin/ity-cdr-sync/calls*", method: ["GET"], middlewares: [requirePerm("page.ity-cdr.view")] },
    { matcher: "/admin/ity-cdr-sync/extensions*", method: ["GET"], middlewares: [requirePerm("page.ity-cdr.view")] },
    { matcher: "/admin/ity-cdr-sync/extensions*", method: ["POST"], middlewares: [requirePerm("page.ity-cdr.run")] },
    { matcher: "/admin/ity-cdr-sync/report*", method: ["GET"], middlewares: [requirePerm("page.ity-cdr.view")] },
    { matcher: "/admin/ity-cdr-sync/compare*", method: ["GET"], middlewares: [requirePerm("page.ity-cdr.view", "page.mkt-tasks.view")] },
    // don-hang.edit: sale bấm gọi từ hàng đợi /app/xac-nhan-don (route vẫn chỉ đổ chuông máy của chính người bấm).
    // Admin may pass another extension to test (checked inside the route).
    { matcher: "/admin/ity-cdr-sync/click2call", method: ["GET", "POST"], middlewares: [requireAnyPerm("page.cskh-goi-khach.call", "page.don-hang.edit")] },
    // Catch-all: mọi báo cáo đòi page.bao-cao.view.
    //
    // 2 route NHẬP chi phí là ngoại lệ — người chỉ điền số không nên có page.bao-cao.view
    // (quyền đó mở toàn bộ doanh số/LNG/lợi nhuận). Hai cách đã thử và KHÔNG dùng được:
    //   1. Đặt rule riêng đứng TRƯỚC catch-all — Medusa cộng dồn mọi rule khớp chứ không
    //      dừng ở rule đầu, nên catch-all vẫn chạy và trả 403.
    //   2. Dùng matcher RegExp với negative lookahead — Medusa KHÔNG áp matcher dạng
    //      RegExp cho nhóm route này, hệ quả là TOÀN BỘ /report* mất bảo vệ (đã tái hiện:
    //      product-lng trả 200 cho user chỉ có page.nhap-chi-phi.manage).
    // Vì vậy ngoại lệ phải nằm TRONG chính middleware của catch-all — xem allowCostEntry.
    { matcher: "/admin/pancake-sync/report*", middlewares: [reportGuard] },
    // Chi phí kế toán: đọc = view, ghi (nhập/sửa/xóa khoản chi phí) = camp-control.
    { matcher: "/admin/pancake-sync/report/accounting-cost*", method: ["POST", "PATCH", "DELETE"], middlewares: [requirePerm("page.bao-cao.camp-control")] },
    // Kế hoạch doanh số: ai xem báo cáo cũng đọc được target (để thấy % hoàn thành),
    // nhưng chỉ admin/lãnh đạo mới sửa được con số giao.
    { matcher: "/admin/pancake-sync/report/targets", method: ["PUT"], middlewares: [requirePerm("page.bao-cao.target-edit")] },
    { matcher: "/admin/ads-expense/report*", method: ["GET"], middlewares: [requirePerm("page.bao-cao.view")] },
    { matcher: "/admin/ads-expense/report", method: ["POST"], middlewares: [requirePerm("page.bao-cao.camp-control")] },
    { matcher: "/admin/ads-expense/report/*", method: ["PATCH", "DELETE"], middlewares: [requirePerm("page.bao-cao.camp-control")] },
    { matcher: "/admin/ads-expense/reparse", method: ["POST"], middlewares: [requirePerm("page.bao-cao.camp-control")] },
    { matcher: "/admin/pancake-sync/call-board*", method: ["GET"], middlewares: [requirePerm("page.don-hang.view")] },
    // Sale ghi kết quả cuộc gọi / sửa đơn sang POS. Sale hiện có quyền lệch nhau (Linh: don-hang.edit,
    // HADTT: cskh-goi-khach.call) — quyền nào trong 2 cũng là người được gọi + xác nhận đơn.
    { matcher: "/admin/pancake-sync/call-board/result", method: ["POST"], middlewares: [requireAnyPerm("page.don-hang.edit", "page.cskh-goi-khach.call")] },
    // Lịch AI gọi: ai xem được đơn thì xem; sale được dời/hủy lịch; bật/tắt AI + gọi thử chỉ admin.
    { matcher: "/admin/voice-calls", method: ["GET"], middlewares: [requirePerm("page.don-hang.view")] },
    { matcher: "/admin/voice-calls", method: ["POST"], middlewares: [requirePerm("page.ai-settings.manage")] },
    { matcher: "/admin/voice-schedule", method: ["POST"], middlewares: [requireAnyPerm("page.don-hang.edit", "page.cskh-goi-khach.call")] },
    { matcher: "/admin/pancake-sync/orders*", method: ["GET"], middlewares: [requirePerm("page.don-hang.view")] },
    { matcher: "/admin/pancake-sync/orders/*", method: ["POST", "PUT", "PATCH"], middlewares: [requirePerm("page.don-hang.edit")] },
    { matcher: "/admin/pages*", method: ["GET"], middlewares: [requirePerm("page.pages.view")] },
    { matcher: "/admin/pages*", method: ["POST", "PUT", "DELETE", "PATCH"], middlewares: [requirePerm("page.pages.edit")] },
    { matcher: "/admin/product-content*", method: ["POST"], middlewares: [requirePerm("page.san-pham.edit")] },
    // Product test extension. Body-aware transitions are also enforced in handlers.
    { matcher: "/admin/product-tests", method: ["GET"], middlewares: [requirePerm("page.product-test.view")] },
    { matcher: "/admin/product-tests/facets*", method: ["GET"], middlewares: [requirePerm("page.product-test.view")] },
    { matcher: "/admin/product-tests/purchasers", method: ["GET"], middlewares: [requirePerm("page.product-test.view")] },
    { matcher: "/admin/product-tests/gift-catalog", method: ["GET"], middlewares: [requirePerm("page.product-test.view")] },
    { matcher: "/admin/product-tests/campaign-metrics", method: ["GET"], middlewares: [requirePerm("page.product-test.view")] },
    { matcher: "/admin/product-tests/:id", method: ["GET"], middlewares: [requirePerm("page.product-test.view")] },
    { matcher: "/admin/product-tests/:id/daily-results", method: ["GET"], middlewares: [requirePerm("page.product-test.view")] },
    { matcher: "/admin/product-tests", method: ["POST"], middlewares: [requirePerm("page.product-test.marketing")] },
    { matcher: "/admin/product-tests/:id", method: ["PATCH"], middlewares: [requirePerm("page.product-test.marketing")] },
    { matcher: "/admin/product-tests/:id", method: ["DELETE"], middlewares: [requirePerm("page.product-test.approve")] },
    // Shareable test reports (public view at storefront /api/test-san-pham). GET exposes the view keys.
    { matcher: "/admin/product-test-reports", method: ["GET"], middlewares: [requirePerm("page.product-test.view")] },
    { matcher: "/admin/product-test-reports/:slug", method: ["GET"], middlewares: [requirePerm("page.product-test.view")] },
    { matcher: "/admin/product-test-reports", method: ["POST"], middlewares: [requirePerm("page.product-test.marketing")] },
    { matcher: "/admin/product-test-reports/:slug", method: ["PATCH"], middlewares: [requirePerm("page.product-test.marketing")] },
    { matcher: "/admin/product-test-reports/:slug", method: ["DELETE"], middlewares: [requirePerm("page.product-test.approve")] },
    // MKT drafts sourcing info before submitting; Purchasing fills in pricing after. Handler enforces which stage allows whom.
    { matcher: "/admin/product-tests/:id/purchase-check", method: ["PUT"], middlewares: [requireAnyPerm("page.product-test.purchasing", "page.product-test.marketing")] },
    // MKT phụ trách and Purchasing may both edit the proposal. Handler enforces assignee-only for MKT.
    { matcher: "/admin/product-tests/:id/proposal", method: ["PUT"], middlewares: [requireAnyPerm("page.product-test.purchasing", "page.product-test.marketing")] },
    { matcher: "/admin/product-tests/:id/daily-results", method: ["POST"], middlewares: [requirePerm("page.product-test.marketing")] },
    { matcher: "/admin/product-tests/:id/daily-results/:resultId", method: ["PATCH", "DELETE"], middlewares: [requirePerm("page.product-test.marketing")] },
    { matcher: "/admin/product-tests/:id/daily-results/:resultId/evaluate", method: ["POST"], middlewares: [requirePerm("page.product-test.approve")] },
    { matcher: "/admin/product-tests/:id/daily-results/:resultId/mkt-decision", method: ["POST"], middlewares: [requirePerm("page.product-test.marketing")] },
    { matcher: "/admin/product-tests/:id/actions", method: ["POST"], middlewares: [requirePerm("page.product-test.view")] },
    { matcher: "/admin/pancake-status*", middlewares: [requirePerm("page.don-hang.view")] },
    // GHI trạng thái lên POS — thao tác khó rút lại trên hệ thống thật, nên đòi quyền
    // chạy sync chứ không chỉ quyền xem đơn (wildcard ở trên chỉ cần .view).
    { matcher: "/admin/pancake-status/update", method: ["POST"], middlewares: [requirePerm("page.pancake-sync.run")] },
    { matcher: "/admin/cskh/orders*", method: ["GET"], middlewares: [requirePerm("page.cskh.view")] },
    { matcher: "/admin/cskh/queue*", method: ["GET"], middlewares: [requirePerm("page.cskh.view")] },
    { matcher: "/admin/cskh/daily*", method: ["GET"], middlewares: [requirePerm("page.cskh.view")] },
    { matcher: "/admin/cskh/analyze*", method: ["GET"], middlewares: [requirePerm("page.cskh.view")] },
    { matcher: "/admin/cskh/analyze*", method: ["POST"], middlewares: [requirePerm("page.cskh.analyze")] },
    { matcher: "/admin/cskh/team-stats*", method: ["GET"], middlewares: [requirePerm("page.cskh.manage")] },
    { matcher: "/admin/cskh/suspicious*", method: ["GET"], middlewares: [requirePerm("page.cskh.manage")] },
    { matcher: "/admin/media", method: ["GET"], middlewares: [requirePerm("page.san-pham.edit")] },
    { matcher: "/admin/media", method: ["DELETE"], middlewares: [requirePerm("page.san-pham.edit")] },
    // page.gia-von.summary là quyền HẸP cho tab "Tổng kết giá TB". Tab đó tính
    // giá TB ngay ở trình duyệt từ /sheet nên vẫn phải cho GET — nghĩa là quyền
    // này KHÔNG che được dữ liệu thô ở tầng API, chỉ ẩn tab trên giao diện.
    // Muốn che thật thì phải đổi tab sang đọc /avg-cost (chỉ trả mã + giá TB).
    { matcher: "/admin/gia-von*", method: ["GET"], middlewares: [requireAnyPerm("page.gia-von.view", "page.gia-von.summary")] },
    { matcher: "/admin/gia-von*", method: ["POST", "PUT", "DELETE"], middlewares: [requirePerm("page.gia-von.manage")] },
    { matcher: "/admin/ton-kho*", method: ["GET"], middlewares: [requirePerm("page.ton-kho.view")] },
    { matcher: "/admin/ton-kho*", method: ["POST"], middlewares: [requirePerm("page.ton-kho.manage")] },
    { matcher: "/admin/ton-kho*", method: ["DELETE"], middlewares: [requirePerm("page.ton-kho.manage")] },
    { matcher: "/admin/webcake-leads*", method: ["GET"], middlewares: [requirePerm("page.don-hang.view")] },
    { matcher: "/admin/webcake-leads*", method: ["PATCH"], middlewares: [requirePerm("page.don-hang.edit")] },
    { matcher: "/admin/pancake-sync/fb-accounts*", middlewares: [requirePerm("page.bao-cao.fb-accounts")] },
    { matcher: "/admin/sql-query*", method: ["POST"], middlewares: [requirePerm("page.bao-cao.view")] },
    { matcher: "/admin/pancake-sync/report/mkt-cost-backfill*", method: ["POST"], middlewares: [requirePerm("page.bao-cao.view")] },
    { matcher: "/admin/pancake-sync/report/mkt-cost-status*", method: ["GET"], middlewares: [requirePerm("page.bao-cao.view")] },
    // order_funnel (bảng dẫn xuất mỗi đơn 1 dòng): xem trạng thái = view, chạy backfill = camp-control
    { matcher: "/admin/order-funnel*", method: ["GET"], middlewares: [requirePerm("page.bao-cao.view")] },
    { matcher: "/admin/order-funnel*", method: ["POST"], middlewares: [requirePerm("page.bao-cao.camp-control")] },
    // Tự scale camp theo giờ (/app/tu-scale): xem = view, gắn camp/sửa điều kiện = camp-control
    { matcher: "/admin/auto-scale*", method: ["GET"], middlewares: [requirePerm("page.bao-cao.view")] },
    { matcher: "/admin/auto-scale*", method: ["POST", "DELETE"], middlewares: [requirePerm("page.bao-cao.camp-control")] },
    // Content ads (/app/content-ads): chỉ đọc nội dung ad đang chạy
    { matcher: "/admin/ad-content*", method: ["GET"], middlewares: [requirePerm("page.bao-cao.view")] },
    // Làm mới từ FB: chỉ đọc FB rồi ghi bảng ad_content, không đổi gì trên tài khoản ads
    { matcher: "/admin/ad-content/sync", method: ["POST"], middlewares: [requirePerm("page.bao-cao.view")] },
    // Theo video: đồng bộ chỉ đọc FB; lời thoại gọi Gemini (tốn phí nhỏ, chỉ khi bấm)
    { matcher: "/admin/ad-content/videos/sync", method: ["POST"], middlewares: [requirePerm("page.bao-cao.view")] },
    { matcher: "/admin/ad-content/videos/transcript", method: ["POST"], middlewares: [requirePerm("page.bao-cao.view")] },
    // Nhãn creative theo video: sửa nhãn / AI gắn 1 video = view; chạy lô AI cho mọi video (tốn phí Gemini) = camp-control
    { matcher: "/admin/ad-content/videos/tags", method: ["POST", "PATCH"], middlewares: [requirePerm("page.bao-cao.view")] },
    { matcher: "/admin/ad-content/videos/tags/run", method: ["POST"], middlewares: [requirePerm("page.bao-cao.camp-control")] },
    { matcher: "/admin/pancake-sync/report/camp-control*", method: ["POST", "PATCH", "DELETE"], middlewares: [requirePerm("page.bao-cao.camp-control")] },
    { matcher: "/admin/pancake-sync/report/camp-control*", method: ["GET"], middlewares: [requirePerm("page.bao-cao.view")] },
    { matcher: "/admin/pancake-sync/report/camp-control/verify", method: ["GET"], middlewares: [requirePerm("page.bao-cao.view")] },
    { matcher: "/admin/pancake-sync/report/camp-ai*", method: ["GET"], middlewares: [requirePerm("page.bao-cao.view")] },
    { matcher: "/admin/pancake-sync/report/camp-ai*", method: ["POST", "PATCH", "DELETE"], middlewares: [requirePerm("page.bao-cao.camp-control")] },

    { matcher: "/admin/ai-config*", method: ["GET"], middlewares: [requirePerm("page.bao-cao.view")] },
    { matcher: "/admin/ai-config*", method: ["PATCH"], middlewares: [requirePerm("page.ai-settings.manage")] },

    { matcher: "/admin/exchange-rate*", method: ["GET"], middlewares: [requirePerm("page.bao-cao.view")] },
    { matcher: "/admin/exchange-rate*", method: ["PUT"], middlewares: [requirePerm("page.ai-settings.manage")] },

    { matcher: "/admin/ai-usage*", method: ["GET"], middlewares: [requirePerm("page.bao-cao.view")] },

    { matcher: "/admin/ai-agents*", method: ["GET"], middlewares: [requirePerm("page.ai-settings.manage")] },

    { matcher: "/admin/live-view*", method: ["GET"], middlewares: [requirePerm("page.live-view.view")] },
    { matcher: "/admin/funnel*", method: ["GET"], middlewares: [requirePerm("page.bao-cao.view")] },

    { matcher: "/admin/exchange-rate/list", method: ["GET"], middlewares: [requirePerm("page.bao-cao.view")] },

    // QA đánh giá chất lượng (Sale + Vận Đơn): leader chấm, HR/leader xem tổng hợp.
    { matcher: "/admin/qa/*", method: ["GET"], middlewares: [requirePerm("page.qa.view")] },
    { matcher: "/admin/qa/*", method: ["POST", "PATCH", "DELETE"], middlewares: [requirePerm("page.qa.score")] },

    // Revalidate storefront cache — có side-effect thật, chỉ admin/ai-settings được trigger
    { matcher: "/admin/revalidate", method: ["POST"], middlewares: [requirePerm("page.ai-settings.manage")] },

    // Route test/leftover, không đọc/ghi gì — chặn để không lộ endpoint không rõ mục đích
    { matcher: "/admin/custom", method: ["GET"], middlewares: [requirePerm("page.ai-settings.manage")] },

    // Chat bot — sandbox test + quản lý agent chỉ dành cho người có quyền quản lý bot
    { matcher: "/admin/chat/bot-test", method: ["POST"], middlewares: [requirePerm("page.chat.bot.manage")] },
    { matcher: "/admin/chat/agents*", method: ["GET"], middlewares: [requirePerm("page.chat.bot.manage")] },
    { matcher: "/admin/chat/agents*", method: ["POST", "PATCH"], middlewares: [requirePerm("page.chat.bot.manage")] },

    // MKT Task Management + Chat
    // Telegram webhook (/telegram-webhook, ngoài /admin và /store — xem src/api/telegram-webhook/route.ts)
    { matcher: "/admin/mkt-tasks/cskh-source*", method: ["GET"], middlewares: [requirePerm("page.mkt-tasks.manage")] },
    { matcher: "/admin/mkt-tasks/cskh-call/bulk", method: ["POST"], middlewares: [requirePerm("page.mkt-tasks.manage")] },
    { matcher: "/admin/mkt-tasks/*/daily-report", method: ["GET"], middlewares: [requirePerm("page.mkt-tasks.view")] },
    { matcher: "/admin/mkt-tasks*", method: ["GET"], middlewares: [requirePerm("page.mkt-tasks.view")] },
    { matcher: "/admin/mkt-tasks", method: ["POST"], middlewares: [requirePerm("page.mkt-tasks.view")] },
    { matcher: "/admin/mkt-tasks/*", method: ["PATCH", "DELETE", "POST"], middlewares: [requirePerm("page.mkt-tasks.view")] },
    { matcher: "/admin/mkt-chat/events", method: ["GET"], middlewares: [requirePerm("page.mkt-chat.view")] },
    { matcher: "/admin/mkt-chat*", method: ["GET"], middlewares: [requirePerm("page.mkt-chat.view")] },
    { matcher: "/admin/mkt-chat/notifications/read", method: ["PATCH"], middlewares: [requirePerm("page.mkt-chat.view")] },
    { matcher: "/admin/mkt-chat/notifications/telegram-alert", method: ["POST"], middlewares: [requirePerm("page.mkt-chat.view")] },
    { matcher: "/admin/mkt-chat/channels", method: ["POST"], middlewares: [requirePerm("page.mkt-chat.manage")] },
    // Wildcard bao gồm cả sub-route member-level (messages, react, pin, typing, upload, members...) nên chỉ yêu cầu view;
    // riêng sửa/xóa channel (PATCH|DELETE /channels/:id) do handler tự chặn chỉ super admin mới được phép.
    { matcher: "/admin/mkt-chat/channels/*", method: ["POST", "PATCH", "DELETE"], middlewares: [requirePerm("page.mkt-chat.view")] },
    // Quick Reply templates: handler tự check manage cho write, perm view đủ để vào route
    { matcher: "/admin/mkt-chat/templates*", method: ["POST", "PATCH", "DELETE"], middlewares: [requirePerm("page.mkt-chat.view")] },
    // Heartbeat presence: mọi user vào được chat đều phải ping được, handler tự chặn session_id người khác
    { matcher: "/admin/mkt-chat/presence", method: ["POST"], middlewares: [requirePerm("page.mkt-chat.view")] },
    // Mobile app đăng ký/gỡ Expo push token của chính mình — mọi user vào được chat đều cần gọi được.
    { matcher: "/admin/mkt-chat/push-token", method: ["POST", "DELETE"], middlewares: [requirePerm("page.mkt-chat.view")] },

    // Chấm công GPS chủ động — mọi nhân viên tự bấm vào/ra.
    //
    // KHÔNG dùng wildcard /admin/cham-cong* cho phần quản lý: Medusa chạy MỌI middleware
    // có matcher khớp (không phải "khớp trước thắng"), nên wildcard cũ đòi thêm
    // page.cham-cong.view cho cả checkin/overtime → mọi nhân viên không phải quản lý bị
    // 403 khi mở trang chấm công. Gặp 01/10/2026: chỉ 2 tài khoản role admin chấm được.
    // Liệt kê đúng từng route quản lý bên dưới thay vì wildcard.
    { matcher: "/admin/cham-cong/checkin*", method: ["GET", "POST", "PATCH"], middlewares: [requirePerm("page.cham-cong-nv.checkin")] },
    // Giờ làm thêm (OT) — mọi nhân viên xem OT của mình; duyệt/sửa người khác cần page.overtime.approve
    // (handler tự check thêm).
    { matcher: "/admin/cham-cong/overtime*", method: ["GET"], middlewares: [requirePerm("page.overtime.view")] },
    { matcher: "/admin/cham-cong/overtime", method: ["POST"], middlewares: [requirePerm("page.overtime.view")] },
    { matcher: "/admin/cham-cong/overtime/*", method: ["PATCH"], middlewares: [requirePerm("page.overtime.view")] },
    // Chấm công — báo cáo giờ online + việc đã làm + export CSV. Chỉ lead/manager/admin.
    // Thêm route quản lý mới dưới /admin/cham-cong/ thì phải thêm dòng ở đây.
    { matcher: "/admin/cham-cong/team*", method: ["GET"], middlewares: [requirePerm("page.cham-cong.view")] },
    { matcher: "/admin/cham-cong/report*", method: ["GET"], middlewares: [requirePerm("page.cham-cong.view")] },
    { matcher: "/admin/cham-cong/timeline*", method: ["GET"], middlewares: [requirePerm("page.cham-cong.view")] },
    { matcher: "/admin/cham-cong/export*", method: ["GET"], middlewares: [requirePerm("page.cham-cong.view")] },

    // Xin nghỉ phép — mọi nhân viên xem/tạo đơn của mình; duyệt đơn người khác cần
    // page.leave-request.approve (handler tự check thêm cho action decision).
    { matcher: "/admin/leave-request*", method: ["GET"], middlewares: [requirePerm("page.leave-request.view")] },
    { matcher: "/admin/leave-request", method: ["POST"], middlewares: [requirePerm("page.leave-request.view")] },
    { matcher: "/admin/leave-request/*", method: ["PATCH"], middlewares: [requirePerm("page.leave-request.view")] },

    // Số phép năm còn lại — mọi nhân viên xem của mình; xem người khác/chỉnh tay cần page.nhan-su.manage (handler tự check).
    { matcher: "/admin/leave-balance*", method: ["GET"], middlewares: [requirePerm("page.leave-request.view")] },
    { matcher: "/admin/leave-balance/*", method: ["PATCH"], middlewares: [requirePerm("page.nhan-su.manage")] },

    // Hồ sơ nhân sự — dữ liệu nhạy cảm (CCCD, địa chỉ, hợp đồng), chỉ ai được gán riêng
    // page.nhan-su.view mới vào được; write cần page.nhan-su.manage (handler tự check thêm).
    { matcher: "/admin/nhan-su*", method: ["GET"], middlewares: [requirePerm("page.nhan-su.view")] },
    { matcher: "/admin/nhan-su", method: ["POST"], middlewares: [requirePerm("page.nhan-su.view")] },
    { matcher: "/admin/nhan-su/*", method: ["PATCH"], middlewares: [requirePerm("page.nhan-su.view")] },

    // permissions/check: guard nằm trong chính route handler (chỉ cho phép actor
    // ai-agent hoặc actor có page.mkt-tasks.manage) — không dùng requirePerm chung vì
    // cấp page.mkt-tasks.manage cho ai-agent sẽ kéo theo cả quyền giao việc/đánh giá
    // task thật, quá rộng chỉ để đọc quyền người khác.

    // Marketing Hub — nguyên liệu video (thay Google Sheet)
    { matcher: "/admin/permissions/mkt-users", method: ["GET"], middlewares: [requirePerm("page.marketing-video.view")] },
    { matcher: "/admin/mkt-pages*", method: ["GET"], middlewares: [requirePerm("page.marketing-video.view")] },
    { matcher: "/admin/mkt-pages*", method: ["POST", "PATCH", "DELETE"], middlewares: [requirePerm("page.marketing-video.edit")] },
    { matcher: "/admin/marketing-video*", method: ["GET"], middlewares: [requirePerm("page.marketing-video.view")] },
    { matcher: "/admin/marketing-video*", method: ["POST", "PATCH", "DELETE"], middlewares: [requirePerm("page.marketing-video.edit")] },

    // Marketing Hub — Facebook Content Manager
    // GET (gồm /post/status poll) cần view; mutate cần post
    { matcher: "/admin/fb-content/boost/meta*", method: ["GET"], middlewares: [requirePerm("page.fb-content.boost")] },
    { matcher: "/admin/fb-content/boost/activity*", method: ["GET"], middlewares: [requirePerm("page.fb-content.boost")] },
    { matcher: "/admin/fb-content/boost", method: ["POST"], middlewares: [requirePerm("page.fb-content.boost")] },
    { matcher: "/admin/fb-content/pixel-map*", method: ["GET"], middlewares: [requirePerm("page.bao-cao.view")] },
    { matcher: "/admin/fb-content/audiences*", method: ["GET", "POST"], middlewares: [requirePerm("page.fb-content.boost")] },
    { matcher: "/admin/fb-content*", method: ["GET"], middlewares: [requirePerm("page.fb-content.view")] },
    { matcher: "/admin/fb-content/post*", method: ["POST", "PATCH", "DELETE"], middlewares: [requirePerm("page.fb-content.post")] },
    { matcher: "/admin/fb-content/templates*", method: ["POST", "PATCH", "DELETE"], middlewares: [requirePerm("page.fb-content.post")] },
    { matcher: "/admin/fb-content/refresh-tokens", method: ["POST"], middlewares: [requirePerm("page.fb-content.post")] },
    { matcher: "/admin/fb-content/auto-post", method: ["POST", "DELETE"], middlewares: [requirePerm("page.fb-content.post")] },

    // Đo video qua Ads — tab Hiệu quả Video trong bao-cao-mkt
    { matcher: "/admin/pancake-sync/report/video-performance*", method: ["GET"], middlewares: [requirePerm("page.bao-cao.view")] },
    { matcher: "/admin/pancake-sync/report/video-performance*", method: ["POST"], middlewares: [requirePerm("page.bao-cao.camp-control")] },

    // 1688-import: allow cả Secret API Key (actor_type=api_key) và user với quyền san-pham.edit
    {
      matcher: "/admin/1688-import",
      method: ["POST"],
      middlewares: [
        async (req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) => {
          const auth = (req as any).auth_context
          // Secret API Key → cho qua luôn
          if (auth?.actor_type === "api_key") return next()
          // User → check perm bình thường
          return requirePerm("page.san-pham.edit")(req, res, next)
        }
      ]
    },

    // Facebook post stats — xem insights tổng hợp
    { matcher: "/admin/fb-content/post-stats*", method: ["GET"], middlewares: [requirePerm("page.fb-content.view")] },
    { matcher: "/admin/fb-content/post-stats*", method: ["POST"], middlewares: [requirePerm("page.fb-content.post")] },

    // Facebook page stats — thống kê tổng thể từng page
    { matcher: "/admin/fb-content/page-stats*", method: ["GET", "POST"], middlewares: [requirePerm("page.fb-content.view")] },

    // Facebook webhook — public, không cần auth (Facebook gọi vào, không có token)
    { matcher: "/admin/facebook/webhook", method: ["GET", "POST"], middlewares: [] },

    // Quản lý user — không chặn ở đây vì Medusa native auth đã guard /admin/users
    // requirePerm chạy trước auth_context được inject nên sẽ 401
  ],
})
