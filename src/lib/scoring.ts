export type Category = "DEMO" | "WEB" | "GRAPHICS";

export const CATEGORY_KEYS: Category[] = ["DEMO", "WEB", "GRAPHICS"];

export const CATEGORIES: Record<Category, { label: string; short: string; max: number; hint: string }> = {
  DEMO: { label: "Demonstration", short: "Demo", max: 10, hint: "live demo" },
  WEB: { label: "Web", short: "Web", max: 25, hint: "website / GitHub project" },
  GRAPHICS: { label: "Graphics", short: "Graphics", max: 15, hint: "logo" },
};

export const TOTAL_MAX = CATEGORY_KEYS.reduce((t, k) => t + CATEGORIES[k].max, 0); // 50

export function isCategory(v: unknown): v is Category {
  return v === "DEMO" || v === "WEB" || v === "GRAPHICS";
}

/** 0..max in half-point steps. `null` clears a mark. Anything else is "invalid". */
export function validMarks(v: unknown, max: number): number | null | "invalid" {
  if (v === null) return null;
  if (typeof v !== "number" || !Number.isFinite(v)) return "invalid";
  if (v < 0 || v > max) return "invalid";
  if (Math.abs(v * 2 - Math.round(v * 2)) > 1e-9) return "invalid";
  return Math.round(v * 2) / 2;
}

/** Text typed in a box -> number, using the same rules. */
export function parseMarksText(text: string, max: number): number | null {
  if (!/^\d{1,2}(\.\d)?$/.test(text.trim())) return null;
  const r = validMarks(Number(text), max);
  return r === "invalid" ? null : r;
}
