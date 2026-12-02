import { useEffect, useMemo, useRef, useState } from "react";
import { money, NumberField } from "./format";
import type {
  ComboDetail,
  ComboGift,
  ComboTier,
  GiftCatalogItem,
} from "./types";

const TIER_LABELS = ["Đơn 1", "Đơn đôi", "Đơn ba"] as const;
const DEFAULT_QTY = [1, 2, 3];
const DEFAULT_MIX = [80, 18, 2];

function draftKey(caseId: string) {
  return `pt-combo-calc2:${caseId}`;
}
function legacyKey(caseId: string) {
  return `pt-combo-calc:${caseId}`;
}

/**
 * Đọc ngược ba mức giá từ chuỗi combo đã lưu ở DB (hồ sơ cũ chưa có combo_detail).
 * Chuỗi do comboSummary bên dưới sinh ra: "Đơn 1: 399.000đ – Đơn đôi: 749.000đ ..."
 */
function parseCombo(summary: string | null | undefined): number[] | null {
  const raw = String(summary || "").trim();
  if (!raw) return null;
  const out = [0, 0, 0];
  let found = false;
  TIER_LABELS.forEach((label, i) => {
    const m = raw.match(new RegExp(`${label}\\s*:\\s*([\\d.]+)\\s*đ`));
    if (m) {
      const n = Number(m[1].replace(/\./g, ""));
      if (!isNaN(n)) {
        out[i] = n;
        found = true;
      }
    }
  });
  return found ? out : null;
}

const n0 = (v: any) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** Canonical shape — same key order everywhere so JSON compare = value compare. */
function normalize(d: Partial<ComboDetail> | null | undefined): ComboDetail {
  const tiers = TIER_LABELS.map((_, i): ComboTier => {
    const t: any = d?.tiers?.[i] || {};
    return {
      qty: t.qty != null ? n0(t.qty) : DEFAULT_QTY[i],
      sale: n0(t.sale),
      mix: t.mix != null ? n0(t.mix) : DEFAULT_MIX[i],
      gifts: (Array.isArray(t.gifts) ? t.gifts : []).map(
        (g: any): ComboGift => ({
          code: g?.code || null,
          name: String(g?.name || ""),
          qty: n0(g?.qty),
          unit_cost: n0(g?.unit_cost),
        }),
      ),
    };
  });
  return {
    tiers,
    return_rate: d?.return_rate != null ? n0(d.return_rate) : 18,
    ship_fee: d?.ship_fee != null ? n0(d.ship_fee) : 27000,
    cod_fee: n0(d?.cod_fee),
    pack_fee: d?.pack_fee != null ? n0(d.pack_fee) : 5300,
    target_lng: d?.target_lng != null ? n0(d.target_lng) : 15,
  };
}

/** What the DB says right now (combo_detail, or the legacy combo_json string). */
function fromDb(
  savedDetail: ComboDetail | null | undefined,
  savedCombo: string | null | undefined,
  caseId: string,
): ComboDetail {
  if (savedDetail && Array.isArray(savedDetail.tiers)) return normalize(savedDetail);
  const d = normalize(null);
  // Old cases: keep the mix/fees people already dialled in on this machine.
  try {
    const raw = window.localStorage.getItem(legacyKey(caseId));
    if (raw) {
      const s = JSON.parse(raw);
      if (Array.isArray(s.mix)) d.tiers.forEach((t, i) => (t.mix = n0(s.mix[i])));
      if (Array.isArray(s.sale)) d.tiers.forEach((t, i) => (t.sale = n0(s.sale[i])));
      if (s.returnRate != null) d.return_rate = n0(s.returnRate);
      if (s.shipFee != null) d.ship_fee = n0(s.shipFee);
      if (s.codFee != null) d.cod_fee = n0(s.codFee);
      if (s.packFee != null) d.pack_fee = n0(s.packFee);
      if (s.targetLng != null) d.target_lng = n0(s.targetLng);
    }
  } catch {
    // ignore unreadable legacy draft
  }
  const prices = parseCombo(savedCombo);
  if (prices) d.tiers.forEach((t, i) => (t.sale = prices[i]));
  return d;
}

function giftText(g: ComboGift) {
  return `${g.qty > 1 ? `${g.qty} ` : ""}${g.name}`;
}

export function comboSummaryOf(d: ComboDetail) {
  return d.tiers
    .map((t, i) => {
      if (!(t.sale > 0)) return null;
      const parts: string[] = [];
      if (t.qty !== DEFAULT_QTY[i]) parts.push(`${t.qty} sp`);
      const gifts = t.gifts.filter((g) => g.name && g.qty > 0);
      if (gifts.length) parts.push(`tặng ${gifts.map(giftText).join(", ")}`);
      return `${TIER_LABELS[i]}: ${money(t.sale)}${parts.length ? ` (${parts.join(", ")})` : ""}`;
    })
    .filter(Boolean)
    .join(" – ");
}

// This *is* how Giá bán and Combo get decided: sale_price = the weighted
// average Giá bán trung bình, combo_json = the readable summary, and
// combo_detail = the full breakdown (qty + gifts per tier + fees), saved on
// the proposal so every machine sees the same combo. Giá vốn / đơn is never
// typed: it is qty × landed cost from Check giá + the gifts' cost, so a new
// landed cost from Purchasing flows straight in. onResult only fires on
// "Áp dụng", so typing never silently changes what's saved.
//
// Unsaved edits are mirrored to localStorage together with the DB version
// they started from; once the DB moves on (someone saved), the draft is
// dropped instead of hiding the newer saved combo.
export function ComboCalculator({
  caseId,
  costHint,
  savedSalePrice,
  savedCombo,
  savedDetail,
  appliedCombo,
  appliedDetail,
  loadCatalog,
  onResult,
}: {
  caseId: string;
  costHint: number | null;
  /** sale_price currently in the proposal form. */
  savedSalePrice: number | null;
  /** combo_json / combo_detail stored in the DB — what the table loads from. */
  savedCombo: string | null;
  savedDetail: ComboDetail | null;
  /** combo_json / combo_detail currently in the proposal form (after Áp dụng). */
  appliedCombo: string | null;
  appliedDetail: ComboDetail | null;
  loadCatalog: () => Promise<GiftCatalogItem[]>;
  onResult: (salePrice: number, comboSummary: string, detail: ComboDetail) => void;
}) {
  const unitCost = costHint && costHint > 0 ? Math.round(costHint) : 0;
  const dbState = useMemo(
    () => fromDb(savedDetail, savedCombo, caseId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [caseId, JSON.stringify(savedDetail ?? null), savedCombo],
  );
  const dbSnap = JSON.stringify(dbState);

  const [state, setState] = useState<ComboDetail>(() => {
    try {
      const raw = window.localStorage.getItem(draftKey(caseId));
      if (raw) {
        const draft = JSON.parse(raw);
        if (draft?.base === dbSnap) return normalize(draft.detail);
      }
    } catch {
      // ignore
    }
    return dbState;
  });

  // Someone saved a newer combo while this card is open → show it.
  // (Skips the mount run, which would clobber a draft restored above.)
  const firstSnap = useRef(dbSnap);
  useEffect(() => {
    if (firstSnap.current === dbSnap) return;
    firstSnap.current = dbSnap;
    setState(dbState);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dbSnap]);

  useEffect(() => {
    try {
      if (JSON.stringify(state) === dbSnap) {
        window.localStorage.removeItem(draftKey(caseId));
      } else {
        window.localStorage.setItem(
          draftKey(caseId),
          JSON.stringify({ base: dbSnap, detail: state }),
        );
      }
    } catch {
      // Best-effort only — a full/blocked localStorage must not break typing.
    }
  }, [caseId, state, dbSnap]);

  const [catalog, setCatalog] = useState<GiftCatalogItem[]>([]);
  useEffect(() => {
    let alive = true;
    loadCatalog()
      .then((items) => alive && setCatalog(items))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const catalogByName = useMemo(() => {
    const m = new Map<string, GiftCatalogItem>();
    for (const c of catalog) m.set(c.name.trim().toUpperCase(), c);
    return m;
  }, [catalog]);
  const listId = `pt-gift-list-${caseId}`;

  const { tiers, return_rate, ship_fee, cod_fee, pack_fee, target_lng } = state;

  const calc = useMemo(() => {
    const cost = tiers.map(
      (t) => t.qty * unitCost + t.gifts.reduce((s, g) => s + g.qty * g.unit_cost, 0),
    );
    const giftCost = tiers.map((t) =>
      t.gifts.reduce((s, g) => s + g.qty * g.unit_cost, 0),
    );
    const perTier = tiers.map((t, i) => {
      if (!(t.sale > 0)) return null;
      const net =
        t.sale - (return_rate / 100) * t.sale - cost[i] - ship_fee - cod_fee - pack_fee;
      const pct = net / t.sale - target_lng / 100;
      return { pct, vnd: pct * t.sale };
    });
    const mixTotal = tiers.reduce((a, t) => a + t.mix, 0);
    const w = tiers.map((t) => t.mix / (mixTotal || 1));
    const saleAvg = tiers.reduce((s, t, i) => s + t.sale * w[i], 0);
    const costAvg = cost.reduce((s, c, i) => s + c * w[i], 0);
    const returnCost = (return_rate / 100) * saleAvg;
    const grossMinusVar = saleAvg - returnCost - costAvg - ship_fee - cod_fee - pack_fee;
    const cpqcMaxPct = saleAvg > 0 ? grossMinusVar / saleAvg - target_lng / 100 : 0;
    return {
      cost,
      giftCost,
      perTier,
      w,
      saleAvg,
      costAvg,
      returnCost,
      grossMinusVar,
      cpqcMaxPct,
      cpqcMaxVnd: cpqcMaxPct * saleAvg,
      mixTotal,
    };
  }, [tiers, unitCost, return_rate, ship_fee, cod_fee, pack_fee, target_lng]);

  const comboSummary = comboSummaryOf(state);
  // "Unsaved" = the calculator disagrees with what's in the proposal form
  // (applied*), which after Lưu đề xuất equals the DB.
  const unsaved =
    calc.saleAvg > 0 &&
    (Math.round(calc.saleAvg) !== Math.round(savedSalePrice || 0) ||
      comboSummary !== (appliedCombo || "") ||
      !appliedDetail ||
      JSON.stringify(state) !== JSON.stringify(normalize(appliedDetail)));

  const setTier = (i: number, patch: Partial<ComboTier>) =>
    setState((s) => ({
      ...s,
      tiers: s.tiers.map((t, k) => (k === i ? { ...t, ...patch } : t)),
    }));
  const setGift = (i: number, gi: number, patch: Partial<ComboGift>) =>
    setTier(i, {
      gifts: tiers[i].gifts.map((g, k) => (k === gi ? { ...g, ...patch } : g)),
    });
  const onGiftName = (i: number, gi: number, name: string) => {
    const hit = catalogByName.get(name.trim().toUpperCase());
    setGift(i, gi, {
      name,
      code: hit?.code || null,
      ...(hit && hit.unit_cost ? { unit_cost: Math.round(hit.unit_cost) } : {}),
    });
  };
  const addGift = (i: number) =>
    setTier(i, {
      gifts: [...tiers[i].gifts, { code: null, name: "", qty: 1, unit_cost: 0 }],
    });
  const removeGift = (i: number, gi: number) =>
    setTier(i, { gifts: tiers[i].gifts.filter((_, k) => k !== gi) });
  const setFee = (key: keyof Omit<ComboDetail, "tiers">, v: string) =>
    setState((s) => ({ ...s, [key]: Number(v) || 0 }));

  return (
    <div className="pt-combo">
      <div className="pt-combo-head">
        <span>🧮 Tạm tính combo</span>
        {unsaved ? (
          <small className="pt-combo-unsaved">
            ⚠ Chưa áp dụng — bấm "Áp dụng" rồi "Lưu đề xuất" để mọi người cùng thấy
          </small>
        ) : (
          <small>Combo lưu trong hồ sơ — ai mở cũng thấy giống nhau</small>
        )}
      </div>

      <datalist id={listId}>
        {catalog.map((c) => (
          <option key={`${c.code}-${c.name}`} value={c.name}>
            {c.unit_cost ? money(c.unit_cost) : "chưa có giá vốn"}
          </option>
        ))}
      </datalist>

      <div className="pt-combo-tri-head">
        <span />
        {TIER_LABELS.map((l) => (
          <span key={l}>{l}</span>
        ))}
      </div>
      <div className="pt-combo-row">
        <span>Giá bán / đơn</span>
        {tiers.map((t, i) => (
          <NumberField
            key={i}
            value={t.sale || ""}
            onChange={(v) => setTier(i, { sale: v === "" ? 0 : Number(v) })}
          />
        ))}
      </div>
      <div className="pt-combo-row">
        <span>
          SL hàng test
          <small className="pt-combo-sub">
            vốn {unitCost ? money(unitCost) : "— (chưa có Check giá)"} / sp
          </small>
        </span>
        {tiers.map((t, i) => (
          <input
            key={i}
            type="number"
            min={0}
            value={t.qty}
            onChange={(e) => setTier(i, { qty: Math.max(0, Number(e.target.value) || 0) })}
          />
        ))}
      </div>
      <div className="pt-combo-row pt-combo-gifts">
        <span>Quà tặng</span>
        {tiers.map((t, i) => (
          <div key={i} className="pt-gift-col">
            {t.gifts.map((g, gi) => (
              <div key={gi} className="pt-gift">
                <div className="pt-gift-top">
                  <input
                    className="pt-gift-name"
                    list={listId}
                    placeholder="Tên quà / chọn"
                    value={g.name}
                    onChange={(e) => onGiftName(i, gi, e.target.value)}
                  />
                  <button
                    type="button"
                    className="pt-gift-x"
                    title="Bỏ quà này"
                    onClick={() => removeGift(i, gi)}
                  >
                    ×
                  </button>
                </div>
                <div className="pt-gift-bottom">
                  <label>
                    SL
                    <input
                      type="number"
                      min={0}
                      value={g.qty}
                      onChange={(e) =>
                        setGift(i, gi, { qty: Math.max(0, Number(e.target.value) || 0) })
                      }
                    />
                  </label>
                  <label>
                    Vốn
                    <NumberField
                      value={g.unit_cost || ""}
                      onChange={(v) => setGift(i, gi, { unit_cost: Number(v) || 0 })}
                    />
                  </label>
                </div>
                {g.name && !g.unit_cost ? (
                  <small className="pt-gift-warn">Chưa có giá vốn quà</small>
                ) : null}
              </div>
            ))}
            <button type="button" className="pt-gift-add" onClick={() => addGift(i)}>
              + Quà
            </button>
          </div>
        ))}
      </div>
      <div className="pt-combo-row">
        <span>Giá vốn / đơn</span>
        {tiers.map((t, i) => (
          <div key={i} className="pt-combo-calc">
            <b>{money(calc.cost[i])}</b>
            <small>
              {t.qty}×{unitCost ? Math.round(unitCost / 1000) + "k" : "?"}
              {calc.giftCost[i] > 0 ? ` + quà ${Math.round(calc.giftCost[i] / 1000)}k` : ""}
            </small>
          </div>
        ))}
      </div>
      <div className="pt-combo-row">
        <span>%CPQC tối đa / đơn</span>
        {calc.perTier.map((p, i) => (
          <div key={i} className={`pt-combo-calc${p && p.pct < 0 ? " neg" : ""}`}>
            <b>{p ? `${(p.pct * 100).toFixed(1)}%` : "—"}</b>
            <small>{p ? money(Math.max(p.vnd, 0)) : ""}</small>
          </div>
        ))}
      </div>
      <div className="pt-combo-row">
        <span>Tỷ lệ mix %</span>
        {tiers.map((t, i) => (
          <input
            key={i}
            type="number"
            value={t.mix || ""}
            onChange={(e) => setTier(i, { mix: Number(e.target.value) || 0 })}
          />
        ))}
      </div>
      {Math.abs(calc.mixTotal - 100) > 0.5 && (
        <div className="pt-combo-warn">
          Tổng mix đang {calc.mixTotal.toFixed(0)}% — tự quy về 100% khi tính (
          {calc.w.map((w, i) => `${TIER_LABELS[i]} ${(w * 100).toFixed(0)}%`).join(" / ")}
          ).
        </div>
      )}

      <div className="pt-combo-2col">
        <label>
          <span>Tỷ lệ hoàn/huỷ %</span>
          <input
            type="number"
            value={return_rate || ""}
            onChange={(e) => setFee("return_rate", e.target.value)}
          />
        </label>
        <label>
          <span>Phí ship (đ)</span>
          <NumberField value={ship_fee || ""} onChange={(v) => setFee("ship_fee", v)} />
        </label>
        <label>
          <span>Phí thu hộ COD (đ)</span>
          <NumberField value={cod_fee || ""} onChange={(v) => setFee("cod_fee", v)} />
        </label>
        <label>
          <span>Phí đóng gói/lưu kho (đ)</span>
          <NumberField value={pack_fee || ""} onChange={(v) => setFee("pack_fee", v)} />
        </label>
        <label>
          <span>Target LN gộp %</span>
          <input
            type="number"
            value={target_lng || ""}
            onChange={(e) => setFee("target_lng", e.target.value)}
          />
        </label>
      </div>

      <div className="pt-combo-out">
        <div>
          <span>Giá bán trung bình</span>
          <b
            className="pt-formula"
            title={`Công thức: ${tiers.map((t, i) => `${money(t.sale)}×${(calc.w[i] * 100).toFixed(0)}%`).join(" + ")}`}
          >
            {money(calc.saleAvg)}
          </b>
        </div>
        <div>
          <span>Giá vốn trung bình</span>
          <b
            className="pt-formula"
            title={`Công thức: ${calc.cost.map((c, i) => `${money(c)}×${(calc.w[i] * 100).toFixed(0)}%`).join(" + ")}`}
          >
            {money(calc.costAvg)}
          </b>
        </div>
        <div>
          <span>Hàng hoàn</span>
          <b
            className="pt-formula"
            title={`Công thức: ${return_rate}% × ${money(calc.saleAvg)} (giá bán TB)`}
          >
            {money(calc.returnCost)}
          </b>
        </div>
        <div>
          <span>LN gộp − CP biến đổi</span>
          <b
            className="pt-formula"
            title={`Công thức: ${money(calc.saleAvg)} − ${money(calc.returnCost)} − ${money(calc.costAvg)} − ${money(ship_fee)} − ${money(cod_fee)} − ${money(pack_fee)}`}
          >
            {money(calc.grossMinusVar)}
          </b>
        </div>
      </div>

      <div className={`pt-combo-hero${calc.cpqcMaxPct < 0 ? " warn" : ""}`}>
        <div>
          <span>%CPQC tối đa để đạt target (theo mix)</span>
          <small>
            {calc.cpqcMaxPct < 0
              ? "Âm — ngay cả 0đ ads cũng không đạt target. Tăng giá bán, giảm giá vốn/phí/quà, hoặc hạ target."
              : "Chi phí ads được phép đốt / đơn để vẫn đạt target LN gộp."}
          </small>
        </div>
        <div className="pt-combo-hero-num">
          <b>{(calc.cpqcMaxPct * 100).toFixed(1)}%</b>
          <small>{money(Math.max(calc.cpqcMaxVnd, 0))} / đơn</small>
        </div>
      </div>

      {comboSummary && (
        <div className="pt-combo-summary">
          <span>Combo sẽ lưu:</span> {comboSummary}
        </div>
      )}

      {/* Bảng trống trong khi DB đang có giá — nói rõ để không ai bấm Lưu đè mất giá đang chạy camp. */}
      {calc.saleAvg <= 0 && Number(savedSalePrice) > 0 && (
        <div className="pt-combo-warn">
          Bảng đang trống nhưng đề xuất đã có giá {money(savedSalePrice)} — nếu bấm
          "Lưu đề xuất" lúc này, giá bán và combo đã chốt sẽ bị xoá.
        </div>
      )}

      {calc.saleAvg > 0 && (
        <div className="pt-combo-apply">
          <button
            type="button"
            className={unsaved ? "pt-drawer-primary" : "pt-ghost"}
            onClick={() => onResult(Math.round(calc.saleAvg), comboSummary, state)}
          >
            {unsaved
              ? `Áp dụng ${money(calc.saleAvg)} vào Giá bán ↓`
              : "Đã áp dụng vào Giá bán ✓"}
          </button>
        </div>
      )}
    </div>
  );
}
