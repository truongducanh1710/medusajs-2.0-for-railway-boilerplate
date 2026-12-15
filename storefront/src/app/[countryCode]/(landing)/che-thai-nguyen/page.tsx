import { Metadata } from "next"
import ChePage from "@modules/che/components/che-page"

export const revalidate = 3600

type Props = { params: Promise<{ countryCode: string }> }

const TITLE = "Hộp quà Tết Trà Minh Phương Thái Nguyên 349K – nếm thử trước, biếu sau"
const DESCRIPTION =
  "Trà Thái Nguyên sao trong ngày tại xưởng Minh Phương. Hộp quà Tết 349K lót lụa, 3 hộp nhỏ, kèm gói 10g pha thử; không hợp trả trong 3 ngày; ảnh thật trước khi giao, kiểm hàng rồi mới trả tiền."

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
  return <ChePage />
}
