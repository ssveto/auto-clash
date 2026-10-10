/**
 * The one-line status the host pushes to a phone controller (PROTOCOL.md §4.4 `status`). Pure so
 * the format is unit-tested; kept ≤ 40 chars per the contract.
 */
export function phoneStatusText(
  lap: number,
  laps: number,
  item: string | null,
  heat: number
): string {
  const suffix = item
    ? ` · ${item.toUpperCase()}`
    : heat > 0.02
      ? ` · HEAT ${Math.round(heat * 100)}%`
      : "";
  return `Lap ${lap}/${laps}${suffix}`.slice(0, 40);
}
