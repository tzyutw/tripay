/* 記一筆的計算機：可以直接打算式，先乘除後加減，四捨五入到元。 */
export type CalcKey = string;
const OPS = '+−×÷';
/** 金額上限，跟資料庫一致 */
export const MAX_AMOUNT = 999_999_999;

export const isOp = (s: string) => s !== '' && OPS.includes(s);
export const tokens = (x: string): string[] => x.match(/[\d.]+|[+−×÷]/g) ?? [];

/** 算不出來（除以 0、超過上限）回 0，畫面會請使用者先填金額 */
export function evaluate(x: string): number {
  const t = tokens(x);
  if (t.length && isOp(t[t.length - 1])) t.pop();
  if (!t.length) return 0;
  const terms = [Number(t[0])];
  for (let i = 1; i < t.length; i += 2) {
    const v = Number(t[i + 1]);
    if (t[i] === '×') terms.push(terms.pop()! * v);
    else if (t[i] === '÷') terms.push(terms.pop()! / v);
    else terms.push(t[i] === '+' ? v : -v);
  }
  /* 1e-6：1.005×100 這種浮點誤差會把剛好一半的數字往下捨 */
  const r = Math.round(terms.reduce((a, b) => a + b, 0) + 1e-6);
  return Number.isFinite(r) && Math.abs(r) <= MAX_AMOUNT ? r : 0;
}

export function press(x: string, k: CalcKey): string {
  const t = tokens(x), last = t[t.length - 1] ?? '', op = isOp(last);
  if (k === 'AC') return '';
  if (k === 'del') return x.slice(0, -1);
  if (isOp(k)) return !last ? x : (op ? x.slice(0, -1) : x) + k;
  if (k === '.') return op || !last ? x + '0.' : last.includes('.') ? x : x + '.';
  if (x.length > 28 || (!op && last.replace('.', '').length + k.length > 9)) return x;
  if (!last || op) return x + (k === '00' ? '0' : k);
  if (last === '0') return x.slice(0, -1) + (k === '00' ? '0' : k);
  return x + k;
}

/** 打到一半的算式，數字加千分位 */
export function pretty(x: string): string {
  return tokens(x).map(q => isOp(q) ? ` ${q} `
    : q.split('.').map((p, i) => (i ? p : Number(p).toLocaleString('en-US'))).join('.')).join('') || '0';
}
