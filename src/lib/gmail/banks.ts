/* 記得哪些寄件人是你的銀行。只存在這支手機：銀行名稱、寄件地址、匯入過哪幾封信的編號。 */
import { readStoredSession } from '@/lib/storedSession';
import type { Mail } from './mail';

export interface Memory { banks: { addr: string; name: string }[]; no: string[]; done: string[] }
const key = () => `tripay.gmail.banks.${readStoredSession()?.user.id ?? 'local'}`;
const strs = (v: unknown) => Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

export function readMemory(): Memory {
  try {
    const v = JSON.parse(localStorage.getItem(key()) ?? '{}') as Partial<Record<keyof Memory, unknown>>;
    return { no: strs(v.no), done: strs(v.done), banks: Array.isArray(v.banks) ? v.banks.filter(b => typeof b?.addr === 'string' && typeof b?.name === 'string') : [] };
  } catch { return { banks: [], no: [], done: [] }; }
}
function change(fn: (m: Memory) => Memory): Memory {
  const m = fn(readMemory());
  try { localStorage.setItem(key(), JSON.stringify(m)); } catch { /* 存不進去就下次再問 */ }
  return m;
}
export const sayYes = (b: Pick<Mail, 'addr' | 'name'>) => change(m => ({ ...m, no: m.no.filter(a => a !== b.addr), banks: [...m.banks.filter(x => x.addr !== b.addr), { addr: b.addr, name: b.name }] }));
export const sayNo = (addr: string) => change(m => ({ ...m, no: [...m.no.filter(a => a !== addr), addr] }));
export const forgetNo = () => change(m => ({ ...m, no: [] }));
export const markDone = (id: string) => change(m => ({ ...m, done: [...m.done.filter(x => x !== id), id].slice(-60) }));

export interface BankRow { addr: string; name: string; known: boolean; /** 最近那個月的，通常一封 */ now: Mail[]; old: Mail[]; /** 這個月還沒寄來 */ late: boolean }
const ym = (t: number) => { const d = new Date(t); return d.getFullYear() * 12 + d.getMonth(); };

/** 一家銀行一列。記得的銀行就算這次一封都沒找到，也留一列 */
export function bankRows(mails: Mail[], mem: Memory, now = Date.now()): BankRow[] {
  const by = new Map<string, Mail[]>();
  for (const m of mails) if (!mem.no.includes(m.addr)) by.set(m.addr, [...by.get(m.addr) ?? [], m]);
  const rows = [...by].map(([addr, ms]): BankRow => {
    const last = ym(ms[0].at), known = mem.banks.find(b => b.addr === addr);
    return { addr, name: known?.name ?? ms[0].name, known: !!known, now: ms.filter(m => ym(m.at) === last), old: ms.filter(m => ym(m.at) !== last), late: last < ym(now) };
  });
  return [...rows, ...mem.banks.filter(b => !by.has(b.addr)).map(b => ({ ...b, known: true, now: [], old: [], late: true }))];
}
