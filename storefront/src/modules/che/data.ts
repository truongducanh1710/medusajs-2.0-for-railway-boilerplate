// Trà Minh Phương landing (/che-thai-nguyen). Consult-only page: no cart, every CTA opens the
// "Nhận tư vấn" form, which becomes a Pancake draft order for sales to call back.
// Only claims confirmed with the supplier belong in this file (see report che-thai-nguyen, mục 7).

export type CheItem = {
  id: string
  name: string
  /** Short line under the name */
  spec: string
  /** 0 = no public price, show "Báo giá khi tư vấn" */
  price: number
  /** Image candidates, first that loads wins (lp/* = Codex luxury set, then the real photos) */
  images: string[]
  points: string[]
  badge?: string
  /** Who this box suits */
  forWho?: string
}

/** Luxury images by Codex land in /che/lp/; until then the page falls back to the real photos. */
export const IMG = {
  hero: ["/che/lp/hero.jpg", "/che/ai/2.jpg"],
  heroWide: ["/che/lp/hero-wide.jpg", "/che/ai/2.jpg"],
  hopDong: ["/che/lp/hop-dong.jpg", "/che/ai/1.jpg"],
  benTrong: ["/che/lp/ben-trong.jpg", "/che/set4-mo.jpg"],
  traKho: ["/che/lp/tra-kho.jpg", "/che/tra-kho-2.jpg"],
  nuocTra: ["/che/lp/nuoc-tra.jpg", "/che/ai/4.jpg"],
  bieuTang: ["/che/lp/bieu-tang.jpg", "/che/ai/3.jpg"],
  bieuNhieu: ["/che/lp/bieu-nhieu-nha.jpg", "/che/hop-qua-1.jpg"],
  nemThu: ["/che/lp/nem-thu.jpg", "/che/tra-kho-2.jpg"],
  doiChe: ["/che/lp/doi-che.jpg", "/che/tra-kho.jpg"],
}

export const MAIN_BOX: CheItem = {
  id: "set4",
  name: "Hộp quà Tết Trà Minh Phương",
  spec: "300g Trà Tôm Nõn · hộp vàng nắp nam châm, lót lụa · 3 hộp đỏ bên trong · kèm túi giấy",
  price: 349000,
  images: IMG.benTrong,
  points: [],
  badge: "Bán chạy",
}

/** Gift promo: details (conditions, quantity) are deliberately left to the sales call.
 *  Countdown ends at GIFT_END (VN time); after that the block hides itself. */
export const GIFT_END = "2026-12-31T23:59:59+07:00"
/** Last day the shop takes Tết orders (VN time). */
export const ORDER_CUTOFF = "2027-02-05T23:59:59+07:00"
/** Trial pack 39K is credited back on a box order until this date. */
export const TRIAL_CREDIT_END = "2027-01-25T23:59:59+07:00"
/** Delivery estimate in days from order, [min, max]. Rough figures: confirm with the shop. */
export const SHIP_DAYS = { hn: [1, 2], tinh: [2, 4] } as const

/** Real deadlines shown as a timeline; each hides its countdown once passed. */
export const MILESTONES: { end: string; title: string; note: string }[] = [
  { end: GIFT_END, title: "Mua chè tặng ấm", note: "Quà bộ ấm chén sứ trắng" },
  { end: TRIAL_CREDIT_END, title: "Trừ lại 39K gói nếm thử", note: "Khi đặt hộp quà sau khi nếm" },
  { end: ORDER_CUTOFF, title: "Hạn chốt đơn Tết", note: "Sau ngày này shop ngừng nhận đơn" },
]
export const GIFT: CheItem = {
  id: "qua-bo-am",
  name: "Chương trình mua chè tặng ấm",
  spec: "Để lại số, nhân viên báo cách nhận quà",
  price: 0,
  images: ["/che/qua-bo-am.jpg"],
  points: [],
}

export const TRIAL: CheItem = {
  id: "nem-thu",
  name: "Gói nếm thử 3 vị",
  spec: "Trà Búp · Trà Móc Câu · Trà Tôm Nõn, mỗi vị 10g",
  price: 39000,
  images: IMG.nemThu,
  points: ["39K đã gồm ship", "Trừ lại đủ 39K khi đặt hộp quà (đến 25/1/2027)"],
}

export const BOXES: CheItem[] = [
  {
    ...MAIN_BOX,
    images: IMG.hopDong,
    forWho: "Biếu bố mẹ, họ hàng, thầy cô, khách quen",
    points: ["3 hộp nhỏ: biếu trọn một nhà hoặc chia 3 nơi", "Kèm túi giấy, xách đi biếu luôn"],
  },
  {
    id: "set2",
    name: "Hộp quà Trà Minh Phương 499K",
    spec: "Mẫu hộp và loại trà: sale gửi ảnh thật khi tư vấn",
    price: 499000,
    images: ["/che/hop-qua-2.jpg"],
    forWho: "Biếu ông bà, người lớn trong họ",
    points: ["Sale gửi ảnh thật đúng mẫu trước khi chốt"],
  },
  {
    id: "set5",
    name: "Hộp quà cao cấp Trà Minh Phương 899K",
    spec: "Mẫu hộp và loại trà: sale gửi ảnh thật khi tư vấn",
    price: 899000,
    images: ["/che/hop-qua-3.jpg"],
    forWho: "Nhà quan trọng nhất: bác trưởng, sếp, đối tác",
    points: ["Sale gửi ảnh thật đúng mẫu trước khi chốt"],
  },
]

export const BULK: CheItem[] = [
  {
    id: "bieu-3-nha",
    name: "Combo biếu nhiều nhà",
    spec: "Từ 3 hộp: các suất đồng đều, có giá riêng theo số lượng",
    price: 0,
    images: IMG.bieuNhieu,
    points: ["Đổi được 1 hộp sang mẫu cao cấp cho nhà quan trọng", "Giao một lần hoặc nhiều địa chỉ"],
  },
  {
    id: "tu-10-hop",
    name: "Đặt từ 10 hộp (công ty, khách hàng)",
    spec: "Biếu nhân viên, khách hàng, đối tác",
    price: 0,
    images: IMG.hopDong,
    points: ["Báo giá riêng theo số lượng", "Giao nhiều địa chỉ: sale tư vấn"],
  },
]

export const DAILY: CheItem = {
  id: "tra-tui",
  name: "Trà Minh Phương uống hằng ngày",
  spec: "Túi hút chân không · Búp, Móc Câu, Nõn Tôm, Đinh… báo giá theo loại",
  price: 0,
  images: ["/che/tui-minh-phuong.jpg"],
  points: [],
}

/** The 5 guarantees confirmed by the shop on 11/12/2026: keep wording in step with the bot prompt. */
export const GUARANTEES: [string, string, string][] = [
  ["🍵", "Kèm gói 10g pha thử", "Mỗi bộ có 1 gói trà nhỏ: pha thử ngon rồi mới mở hộp đem biếu."],
  ["↩️", "Không hợp, trả trong 3 ngày", "Hộp còn nguyên chưa bóc, shop hoàn tiền hộp (khách chịu phí gửi trả)."],
  ["📸", "Ảnh thật trước khi giao", "Nhân viên chụp đúng hộp của bạn gửi xem trước."],
  ["🤝", "Kiểm hàng rồi mới trả tiền", "Giao tận nơi, thu tiền khi nhận. Không chuyển khoản trước."],
  ["🎁", "Hộp móp, đổi hộp mới", "Quà biếu phải đẹp: hộp móp khi giao được đổi."],
]

export const NEEDS = ["Biếu 1 nhà", "Biếu 2–3 nhà", "Biếu 4–6 nhà", "Từ 10 hộp", "Nếm thử 39K", "Mua uống"]

export const FAQ: [string, string][] = [
  ["Trà là loại gì?", "Hộp 349K là Trà Tôm Nõn Thái Nguyên của xưởng Minh Phương, chè hái về sao ngay trong ngày tại xưởng. Pha ra nước xanh vàng, thơm cốm, chát nhẹ đầu lưỡi rồi ngọt hậu."],
  ["Hộp 349K gồm những gì?", "Một hộp vàng nắp nam châm, lót lụa; bên trong 3 hộp đỏ, tổng 300g trà; kèm túi giấy và 1 gói 10g để pha thử."],
  ["Sợ mua về không ngon thì sao?", "Bạn pha gói 10g trước. Không hợp thì trong 3 ngày gửi trả hộp còn nguyên chưa bóc, shop hoàn tiền hộp; bạn chỉ chịu phí gửi trả. Muốn chắc hơn nữa thì đặt gói nếm thử 3 vị 39K, ưng mới đặt hộp và được trừ lại 39K."],
  ["Gửi quà thẳng về quê cho bố mẹ được không?", "Được. Bạn cho sale tên, số điện thoại và địa chỉ người nhận; shop giao tận nơi, người nhận kiểm hàng rồi mới trả tiền."],
  ["Phí ship và bao lâu thì nhận?", "Sale báo phí ship và thời gian giao chính xác theo địa chỉ khi lên đơn. Nên đặt sớm để kịp Tết: shop nhận đơn đến 5/2/2027."],
  ["Đặt nhiều hộp có rẻ hơn không?", "Có giá riêng theo số lượng. Bấm Nhận tư vấn, chọn số nhà cần biếu, sale báo giá và gửi ảnh thật."],
  ["Pha trà thế nào cho ngon?", "Tráng ấm bằng nước sôi, cho 5–7g trà, tráng trà nhanh rồi đổ bỏ; chế nước khoảng 80–85°C (sôi để nguội 2–3 phút), hãm 1–2 phút rồi rót."],
]

export const formatVnd = (n: number) => n.toLocaleString("vi-VN") + "đ"
