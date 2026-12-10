// Trà Minh Phương catalog for /che-thai-nguyen. Consult-only page: no cart, every card opens
// the "Nhận tư vấn" form, which becomes a Pancake draft order for sales to call back.
// Edit prices/images here. Only claims confirmed with the supplier belong in this file.

export type CheItem = {
  id: string
  name: string
  /** Short line under the name */
  spec: string
  /** 0 = no public price, show "Báo giá khi tư vấn" */
  price: number
  images: string[]
  points: string[]
  badge?: string
}

export type CheGroup = { key: string; label: string; intro: string; items: CheItem[] }

export const CHE_GROUPS: CheGroup[] = [
  {
    key: "hop-qua",
    label: "Hộp quà Tết",
    intro: "Hộp quà biếu Tết, trà Thái Nguyên sao tại xưởng. Sale gửi ảnh thật đúng hộp trước khi giao.",
    items: [
      {
        id: "set4",
        name: "Hộp quà Tết Trà Minh Phương",
        spec: "Trà Tôm Nõn 300g · hộp vàng, bên trong 3 hộp đỏ, lót lụa, kèm túi giấy",
        price: 349000,
        images: ["/che/set4.jpg", "/che/set4-mo.jpg"],
        points: ["Một hộp lớn có 3 hộp nhỏ, biếu được nhiều nhà", "Hộp móp đổi hộp mới", "Được kiểm tra hàng khi nhận"],
        badge: "Bán chạy",
      },
      {
        id: "set2",
        name: "Hộp quà Trà Minh Phương 499K",
        spec: "Mẫu hộp và loại trà: sale gửi ảnh thật khi tư vấn",
        price: 499000,
        images: ["/che/hop-qua-2.jpg"],
        points: ["Hợp biếu bố mẹ, người thân", "Được kiểm tra hàng khi nhận"],
      },
      {
        id: "set5",
        name: "Hộp quà cao cấp Trà Minh Phương 899K",
        spec: "Mẫu hộp và loại trà: sale gửi ảnh thật khi tư vấn",
        price: 899000,
        images: ["/che/hop-qua-3.jpg"],
        points: ["Dành cho nhà quan trọng nhất: ông bà, bác trưởng, sếp", "Được kiểm tra hàng khi nhận"],
      },
    ],
  },
  {
    key: "bieu-nhieu",
    label: "Biếu nhiều nhà",
    intro: "Lo quà cho nhiều nhà một lần: các suất đồng đều, giao một lần.",
    items: [
      {
        id: "bieu-3-nha",
        name: "Combo Biếu 3 nhà",
        spec: "3 hộp quà Tết Trà Minh Phương, giá tốt hơn mua lẻ",
        price: 0,
        images: ["/che/hop-qua-1.jpg"],
        points: ["Ba suất đồng đều, khỏi so bì", "Có thể đổi 1 hộp sang mẫu cao cấp cho nhà quan trọng"],
        badge: "Tiết kiệm",
      },
      {
        id: "tu-10-hop",
        name: "Đặt từ 10 hộp",
        spec: "Biếu khách hàng, nhân viên, đối tác",
        price: 0,
        images: ["/che/set4-mo.jpg"],
        points: ["Báo giá riêng theo số lượng", "Giao nhiều địa chỉ: sale tư vấn"],
      },
    ],
  },
  {
    key: "tra-uong",
    label: "Trà uống hằng ngày",
    intro: "Trà Minh Phương đóng túi hút chân không, pha tiếp khách và uống hằng ngày.",
    items: [
      {
        id: "tra-tui",
        name: "Trà Minh Phương túi hút chân không",
        spec: "Nhiều loại búp, báo giá theo loại",
        price: 0,
        images: ["/che/tui-minh-phuong.jpg", "/che/tra-kho.jpg"],
        points: ["Nhãn có đủ thông tin cơ sở sản xuất", "Sale tư vấn loại hợp khẩu vị"],
      },
    ],
  },
]

export const NEEDS = ["Biếu 1 nhà", "Biếu 2–3 nhà", "Biếu 4–6 nhà", "Từ 10 hộp", "Mua uống"]

export const formatVnd = (n: number) => n.toLocaleString("vi-VN") + "đ"
