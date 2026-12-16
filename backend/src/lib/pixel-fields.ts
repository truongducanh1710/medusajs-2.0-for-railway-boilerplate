/**
 * Browsers autofilled the admin login (email + password) into the pixel form, and it was saved as
 * fb_pixel_id / fb_capi_token. So these values are checked when saved, when published and when sent.
 * Shared by admin widgets and server code: keep it free of imports.
 */
export function isPixelId(v: unknown): boolean {
  return /^\d{5,25}$/.test(String(v ?? "").trim())
}

export function isCapiToken(v: unknown): boolean {
  return /^EAA[A-Za-z0-9]{30,}$/.test(String(v ?? "").trim())
}

/** Error text for the admin form, or null when both fields are empty or valid. */
export function pixelFieldsError(pixelId: string, token: string): string | null {
  if (pixelId.trim() && !isPixelId(pixelId)) return "Pixel ID chỉ gồm chữ số. Nếu ô này hiện email thì trình duyệt đã tự điền, hãy xoá đi."
  if (token.trim() && !isCapiToken(token)) return "Token CAPI phải bắt đầu bằng EAA. Có thể trình duyệt đã tự điền mật khẩu, hãy xoá ô này."
  return null
}
