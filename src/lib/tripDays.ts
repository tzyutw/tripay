/* 行程的每一天。純字串與 UTC 運算，不受時區影響（理由同 `format.ts` 的 md()）。 */
const DAY = 86_400_000;

export function tripDays(start: string, end?: string | null): string[] {
  if (!start) return [];
  const a = Date.parse(start), b = Math.max(a, Date.parse(end || start));
  const out: string[] = [];
  for (let t = a; t <= b && out.length < 120; t += DAY) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

/** 手機當地的今天（YYYY-MM-DD） */
export function localToday(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}
