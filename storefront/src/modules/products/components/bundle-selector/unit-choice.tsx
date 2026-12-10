/**
 * "Pick a version for each unit" (product.metadata.unit_choice = { label, items: [{ name, image }] }),
 * e.g. the theme of each puzzle box. The picks go to line metadata unit_choices (plain text) and
 * end up in the Pancake order note; price and stock are unaffected (single variant).
 */
export type UnitChoiceItem = { name: string; image?: string }
export type UnitChoice = { label?: string; items: UnitChoiceItem[] }

export function validUnitChoice(raw: unknown): UnitChoice | undefined {
  let value = raw
  if (typeof value === "string") {
    try { value = JSON.parse(value) } catch { return undefined }
  }
  const items = Array.isArray((value as any)?.items)
    ? (value as any).items.filter((g: any) => g && typeof g.name === "string" && g.name.trim())
    : []
  return items.length >= 2 ? { label: (value as any)?.label, items } : undefined
}

/** Default pick of box i: a different item per box, so a 2-box combo starts with 2 themes */
export function unitPickAt(picks: number[], i: number, count: number) {
  const p = picks[i]
  return Number.isInteger(p) && p >= 0 && p < count ? p : i % count
}

export function unitChoicesText(choice: UnitChoice, picks: number[], qty: number) {
  const names = Array.from({ length: qty }, (_, i) => choice.items[unitPickAt(picks, i, choice.items.length)].name)
  const label = choice.label || "Phân loại"
  return qty === 1 ? `${label}: ${names[0]}` : `${label}: ` + names.map((n, i) => `hộp ${i + 1} ${n}`).join(" · ")
}

export default function UnitChoicePicker({
  choice,
  qty,
  picks,
  onPick,
}: {
  choice: UnitChoice
  qty: number
  picks: number[]
  onPick: (unit: number, index: number) => void
}) {
  const label = choice.label || "Phân loại"
  return (
    <div className="rounded-lg border-2 border-violet-300 bg-violet-50 px-2.5 py-2 space-y-2" onClick={(e) => e.stopPropagation()}>
      <p className="text-[12px] font-black text-violet-700">🧩 CHỌN {label.toUpperCase()}{qty > 1 ? " CHO TỪNG HỘP" : ""}</p>
      {Array.from({ length: qty }, (_, unit) => {
        const sel = unitPickAt(picks, unit, choice.items.length)
        return (
          <div key={unit}>
            {qty > 1 && (
              <p className="text-[11.5px] font-bold text-gray-700 mb-1">
                Hộp {unit + 1}: <span className="text-violet-700">{choice.items[sel].name}</span>
              </p>
            )}
            <div className="grid grid-cols-3 gap-1.5">
              {choice.items.map((item, i) => {
                const active = i === sel
                return (
                  <button
                    key={i}
                    type="button"
                    onClick={() => onPick(unit, i)}
                    aria-pressed={active}
                    className={`relative flex flex-col items-center rounded-lg border-2 bg-white p-1 text-center transition-all ${
                      active ? "border-violet-600 shadow-md" : "border-gray-200"
                    }`}
                  >
                    {active && (
                      <span className="absolute right-0.5 top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-violet-600 text-[10px] font-black text-white">
                        ✓
                      </span>
                    )}
                    {item.image ? (
                      <img src={item.image} alt={item.name} className="h-12 w-full rounded object-cover" loading="lazy" />
                    ) : null}
                    <span className="mt-0.5 text-[10.5px] font-bold leading-tight text-gray-800 line-clamp-2">{item.name}</span>
                  </button>
                )
              })}
            </div>
          </div>
        )
      })}
    </div>
  )
}
