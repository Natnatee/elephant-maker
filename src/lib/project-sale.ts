/** A missing or invalid legacy price must not advertise a project for sale. */
export function isSalePrice(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1_000_000_000 && Math.round(value * 100) / 100 === value;
}

export function formatSalePrice(value: number): string {
  return new Intl.NumberFormat("en-GB", { maximumFractionDigits: 2 }).format(value);
}
