export type TimeFilter = "any" | "today" | "week" | "month" | "older";
export const TIMES: ReadonlyArray<[TimeFilter, string]> = [["any", "不限"], ["today", "今天"], ["week", "本周"], ["month", "本月"], ["older", "更早"]];

export function timeRange(t: TimeFilter, now = Date.now()): { since?: number; until?: number } {
  const day = 86_400_000;
  const startToday = new Date(now).setHours(0, 0, 0, 0);
  if (t === "today") return { since: startToday };
  if (t === "week") return { since: startToday - 6 * day };
  if (t === "month") return { since: startToday - 29 * day };
  if (t === "older") return { until: startToday - 30 * day };
  return {};
}
export function inRange(ts: number, r: { since?: number; until?: number }): boolean {
  return (r.since === undefined || ts >= r.since) && (r.until === undefined || ts <= r.until);
}

