import { Metadata } from "next"
import ChePage from "@modules/che/components/che-page"

export const revalidate = 3600

type Props = { params: Promise<{ countryCode: string }> }

const TITLE = "Trà Minh Phương Thái Nguyên – Hộp quà Tết từ 349K | Phan Việt"
const DESCRIPTION =
  "Trà Minh Phương sao tại xưởng Thái Nguyên: hộp quà Tết 349K, combo biếu nhiều nhà, trà uống hằng ngày. Để lại số, sale gọi tư vấn và gửi ảnh thật hộp quà."

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { countryCode } = await params
  const url = `https://phanviet.vn/${countryCode}/che-thai-nguyen`
  return {
    title: TITLE,
    description: DESCRIPTION,
    alternates: { canonical: url },
    openGraph: { title: TITLE, description: DESCRIPTION, url, siteName: "Phan Việt", type: "website", images: ["https://phanviet.vn/che/set4.jpg"] },
  }
}

export default function CheThaiNguyenPage() {
  return (
    <div className="bg-[#f6faf6] min-h-screen">
      <section className="bg-gradient-to-b from-emerald-900 to-emerald-700 text-white">
        <div className="max-w-5xl mx-auto px-4 py-6 sm:py-10 grid sm:grid-cols-[1fr_280px] gap-5 items-center">
          <div>
            <p className="text-[12px] font-black tracking-widest text-emerald-200 uppercase">Trà Minh Phương · Thái Nguyên</p>
            <h1 className="mt-1 text-2xl sm:text-4xl font-black leading-tight">Hộp quà Tết trà Thái Nguyên</h1>
            <p className="mt-2 text-[15px] text-emerald-50 max-w-xl">
              Trà sao tại xưởng Thái Nguyên, đóng hộp quà biếu. Chọn mẫu bên dưới rồi bấm <b>Nhận tư vấn</b>: sale gọi lại, gửi ảnh thật đúng hộp sẽ giao.
            </p>
            <div className="mt-4 flex flex-wrap gap-2 text-[13px] font-bold">
              <span className="rounded-full bg-white/15 px-3 py-1">Từ 349K</span>
              <span className="rounded-full bg-white/15 px-3 py-1">Kiểm tra hàng khi nhận</span>
              <span className="rounded-full bg-white/15 px-3 py-1">Đặt nhiều có giá riêng</span>
            </div>
          </div>
          <img src="/che/set4.jpg" alt="Hộp quà Tết Trà Minh Phương" className="hidden sm:block rounded-2xl shadow-xl aspect-[4/5] object-cover" />
        </div>
      </section>
      <ChePage />
    </div>
  )
}
