import type { SparePart } from "@sugi-cmms/shared";

/**
 * Sorts every spare part into one bucket so the store sees what to act on first.
 *
 * - out:      should be stocked (has a minimum, rank A or fast moving) and is at zero
 * - low:      in stock but at or below its minimum
 * - nomin:    at zero, but nobody set a minimum, so it may not be meant to be stocked
 * - ok:       in stock above minimum
 * - inactive: marked NON ACTIVE in the masterlist; kept out of every count
 */
export type StockTier = "out" | "low" | "nomin" | "ok" | "inactive";
export type DataGap = "price" | "supplier" | "min";
export type SpareSort = "priority" | "name" | "stock" | "itemNo";

export const tierOrder: StockTier[] = ["out", "low", "nomin", "ok", "inactive"];

export const tierLabel: Record<StockTier, string> = {
  out: "Out of stock",
  low: "Below minimum",
  nomin: "Out, no minimum",
  ok: "In stock",
  inactive: "Inactive"
};

export const gapLabel: Record<DataGap, string> = {
  price: "No price",
  supplier: "No supplier",
  min: "No min or max"
};

export function partName(part: SparePart) {
  return part.searchName || part.description || part.itemNo;
}

function movingClass(part: SparePart) {
  const match = /^(\d)/.exec(part.stockRank || "");
  return match ? Number(match[1]) : 9;
}

export function movingLabel(part: SparePart) {
  return ["", "Fast", "Slow", "Very slow", "Not moving"][movingClass(part)] || "";
}

function rankOrder(part: SparePart) {
  const index = ["A", "B", "C"].indexOf((part.partRank || "").trim().toUpperCase());
  return index === -1 ? 9 : index;
}

export function isCritical(part: SparePart) {
  return rankOrder(part) === 0 || movingClass(part) === 1;
}

export function stockTier(part: SparePart): StockTier {
  if (!part.active) return "inactive";
  if (part.currentStock <= 0) return part.minStock > 0 || isCritical(part) ? "out" : "nomin";
  if (part.minStock > 0 && part.currentStock <= part.minStock) return "low";
  return "ok";
}

export function hasGap(part: SparePart, gap: DataGap) {
  if (gap === "price") return !part.price;
  if (gap === "supplier") return !(part.supplier || part.supplier1 || part.supplier2 || part.supplier3);
  return part.minStock <= 0 && part.maxStock <= 0;
}

/** Where the stock sits on a 0..scale rail, with the minimum marked. */
export function gaugeGeometry(part: SparePart) {
  const scale = Math.max(part.maxStock, part.minStock * 2, part.currentStock, 1);
  return {
    fill: Math.min(100, Math.max(0, (part.currentStock / scale) * 100)),
    min: part.minStock > 0 ? Math.min(100, (part.minStock / scale) * 100) : null
  };
}

export function suggestedOrder(part: SparePart) {
  const target = part.maxStock > 0 ? part.maxStock : part.minStock > 0 ? part.minStock * 2 : 1;
  return Math.max(1, Math.ceil(target - Math.max(0, part.currentStock)));
}

export function compareParts(sort: SpareSort) {
  return (first: SparePart, second: SparePart) => {
    if (sort === "itemNo") return first.itemNo.localeCompare(second.itemNo);
    if (sort === "name") return partName(first).localeCompare(partName(second));
    if (sort === "stock") {
      return first.currentStock - second.currentStock || partName(first).localeCompare(partName(second));
    }
    return (
      tierOrder.indexOf(stockTier(first)) - tierOrder.indexOf(stockTier(second)) ||
      rankOrder(first) - rankOrder(second) ||
      movingClass(first) - movingClass(second) ||
      partName(first).localeCompare(partName(second))
    );
  };
}

function csvCell(value: string | number) {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function reorderCsv(parts: SparePart[]) {
  const header = ["Item no", "Name", "Category", "State", "Stock", "UOM", "Min", "Max", "Suggested order", "Rank", "Movement", "Supplier", "Lead time", "Unit price (RM)"];
  const lines = parts.map((part) => [
    part.itemNo,
    partName(part),
    part.category,
    tierLabel[stockTier(part)],
    part.currentStock,
    part.uom,
    part.minStock,
    part.maxStock,
    suggestedOrder(part),
    part.partRank,
    movingLabel(part),
    part.supplier || part.supplier1 || "",
    part.leadTime,
    part.price
  ].map(csvCell).join(","));
  return [header.join(","), ...lines].join("\r\n");
}
