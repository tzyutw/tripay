/* 日常記帳的算法。跟旅遊的結算是兩回事，這裡不引用、也不影響那一邊。
 *
 * Rozi 2026-12-23～24 定的：付多少算多少，家人還了再扣；大家都能記；有時不是平分。
 * 團隊定的：還款算回那筆帳的月份；零頭和沒分完的歸付錢的人（同旅遊）；
 *   每位家人一本帳，不分月份、互相抵掉。
 *
 * 全部以「我」（me）的角度算，同一份資料換成家人來看，金額一樣、正負相反。
 */
import type { ProxyDue } from '@/lib/proxyDues';
import { dueLine, duesNet, isReady, type ProxyItemPaid } from '@/lib/proxyLedger';
import type { Household, HEntry, HMember, HSettlement, Kind, Scope, SplitMode, TripDue } from './types';

export const ymOf = (d: string) => d.slice(0, 7);
const sum = (L: number[]) => L.reduce((a, b) => a + b, 0);
const shareOf = (e: HEntry, id: string) => e.household_shares.find(s => s.member_id === id);

/** 新的在前；同一天照記的先後 */
export const byNewest = (a: HEntry, b: HEntry) =>
  b.entry_date.localeCompare(a.entry_date) || b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id);

/* ── 一筆帳 ── */

/** 每個人各出多少：有填的照填，沒填的平分剩下的；零頭和沒分完的都歸付錢的人 */
export function splitAmounts(amount: number, payer: string, ids: string[], fix: Record<string, number> = {}): Record<string, number> {
  const rest = amount - sum(ids.map(i => fix[i] ?? 0)), blank = ids.filter(i => fix[i] == null);
  const out: Record<string, number> = {};
  for (const i of ids) out[i] = fix[i] ?? Math.max(0, Math.floor(rest / blank.length));
  out[payer] = (out[payer] ?? 0) + amount - sum(Object.values(out));
  return out;
}

export const myShare = (e: HEntry, me: string) => shareOf(e, me)?.amount ?? 0;
export const scopeOf = (e: HEntry, me: string): Scope => shareOf(e, me)?.scope ?? 'personal';

/** 日常首頁的第二層切換。收入不分家用、個人，只在「全部」看得到 */
export type View = 'all' | Scope;
export const viewOf = (v: string | null): View => (v === 'home' || v === 'personal' ? v : 'all');
export const inView = (entries: HEntry[], me: string, view: View) =>
  view === 'all' ? entries : entries.filter(e => e.kind !== 'in' && scopeOf(e, me) === view);
/** 首頁網址：這個月、看全部的時候不用寫 */
export const homeUrl = (ym: string | null, today: string, view: View, path = '/daily') => {
  const p = new URLSearchParams();
  if (ym && ym !== ymOf(today)) p.set('m', ym);
  if (view !== 'all') p.set('f', view);
  const s = p.toString();   // 不用 p.size：舊一點的 iPhone 沒有
  return s ? `${path}?${s}` : path;
};
export const isUneven = (e: HEntry) => e.split_mode === 'split' && e.household_shares.some(s => s.fixed);

/** 我跟這位家人在這一筆的帳，哪一列是欠錢的人、對我是正是負；沒有關係回 null */
function between(e: HEntry, me: string, other: string) {
  if (e.kind === 'in' || me === other) return null;
  const s = e.payer_member_id === me ? shareOf(e, other) : e.payer_member_id === other ? shareOf(e, me) : undefined;
  return s ? { s, sign: e.payer_member_id === me ? 1 : -1 } : null;
}

/** 還沒結的：正＝對方要還我，負＝我要給對方 */
export function leftWith(e: HEntry, me: string, other: string): number {
  const b = between(e, me, other);
  return b ? b.sign * (b.s.amount - b.s.repaid - b.s.waived) || 0 : 0;
}
/** 已經還的（正＝對方還我） */
export function repaidWith(e: HEntry, me: string, other: string): number {
  const b = between(e, me, other);
  return b ? b.sign * b.s.repaid || 0 : 0;
}
/** 還過錢、或說好不用補：不能刪，也不能換付錢的人 */
export const isSettled = (e: HEntry) => e.household_shares.some(s => s.repaid !== 0 || s.waived !== 0);

/** 這一筆到目前為止，我真的付出去多少 */
export function cost(e: HEntry, me: string): number {
  if (e.kind === 'in') return 0;
  return e.payer_member_id === me ? e.amount - sum(e.household_shares.map(s => s.repaid)) : shareOf(e, me)?.repaid ?? 0;
}

/* ── 一個月 ── */

export interface MonthSum {
  all: HEntry[]; out: HEntry[];
  income: number; paid: number; home: number; personal: number;
  /** 這個月的帳，每位家人已經還我（正）或我已經給他（負）多少 */
  back: Record<string, number>;
}
export function monthSum(entries: HEntry[], me: string, ym: string): MonthSum {
  const all = entries.filter(e => ymOf(e.entry_date) === ym).sort(byNewest), out = all.filter(e => e.kind !== 'in');
  const back: Record<string, number> = {};
  for (const e of out) for (const id of e.payer_member_id === me ? e.household_shares.map(s => s.member_id) : [e.payer_member_id]) {
    const v = repaidWith(e, me, id);
    if (v) back[id] = (back[id] ?? 0) + v;
  }
  const of = (L: HEntry[]) => sum(L.map(e => cost(e, me)));
  return {
    all, out, back, income: sum(all.filter(e => e.kind === 'in').map(e => e.amount)),
    paid: of(out), home: of(out.filter(e => scopeOf(e, me) === 'home')), personal: of(out.filter(e => scopeOf(e, me) !== 'home')),
  };
}

/** 路線上的每一站：從第一筆記帳的月份到這個月，中間空的也列 */
export function monthList(entries: HEntry[], today: string, selected: string): string[] {
  const ms = [...entries.map(e => ymOf(e.entry_date)), ymOf(today), selected].sort(), out: string[] = [];
  let [y, m] = ms[0].split('-').map(Number);
  for (const last = ms[ms.length - 1]; ;) {
    const k = `${y}-${String(m).padStart(2, '0')}`;
    if (k > last || out.length > 240) return out;
    out.push(k);
    if (++m > 12) { m = 1; y++; }
  }
}

export interface CategorySum { name: string; emoji: string; total: number; list: HEntry[] }
/** 各類花多少：照我自己先付出去的算，家人的還款另外列一行，加起來才等於上面的總數 */
export function categorySums(L: HEntry[], me: string): CategorySum[] {
  const m = new Map<string, CategorySum>();
  for (const e of L) {
    const v = e.kind === 'in' || e.payer_member_id === me ? e.amount : 0;
    const name = e.category ?? '還沒分類', c = m.get(name) ?? { name, emoji: e.category_emoji, total: 0, list: [] };
    c.total += v; c.list.push(e); m.set(name, c);
  }
  return [...m.values()].sort((a, b) => b.total - a.total);
}

/* ── 跟一位家人的帳 ── */

export const openWith = (entries: HEntry[], me: string, other: string) =>
  entries.filter(e => leftWith(e, me, other) !== 0).sort(byNewest);
export const netWith = (L: HEntry[], me: string, other: string) => sum(L.map(e => leftWith(e, me, other)));

/* 旅遊和副卡：帳留在原處，這裡只看每一趟還差多少 */
/** 這位家人、已經結算、還沒付清的；開始記日常之前的另外放 */
export const duesWith = (H: Household, other: string) => (H.dues ?? []).filter(d => d.member_id === other && d.left && !d.old);
export const oldDuesWith = (H: Household, other: string) => (H.dues ?? []).filter(d => d.member_id === other && d.left && d.old);
export const waitingWith = (H: Household, other: string) => (H.dues ?? []).filter(d => d.member_id === other && d.left == null);
/** 幫這位家人代購、還沒結的。台幣還沒填的另外放 */
export const proxiesWith = (H: Household, other: string) => (H.proxies ?? []).filter(d => d.member_id === other).filter(isReady).filter(d => d.left);
export const pendingWith = (H: Household, other: string) => (H.proxies ?? []).filter(d => d.member_id === other && d.left == null);
/** 沒有要結的，但還有看得到的旅遊或副卡：讓人找得到入口，不當成欠錢 */
export function restText(H: Household, others: string[], done = false): string {
  const px = others.flatMap(o => pendingWith(H, o)).length;
  if (px) return `${px} 筆代購台幣還沒填`;
  /* 一趟有好幾位家人，還是算一筆 */
  const count = (f: typeof waitingWith) => new Set(others.flatMap(o => f(H, o)).map(d => d.trip_id)).size, old = count(oldDuesWith), wait = count(waitingWith);
  /* 結清過的（done）：以前的不用再提，但還有沒結算的就不能說都結清了 */
  if (done) return wait ? waitText(wait) : allClear(H);
  return old ? `開始記日常之前還有 ${old} 筆` : wait ? waitText(wait) : '';
}
const waitText = (n: number) => `${n} 筆旅遊或副卡還沒結算`;
/** 日常加上旅遊、副卡、代購，互相抵掉之後。正＝對方要還我 */
export const netAll = (L: HEntry[], T: TripDue[], me: string, other: string, P: ProxyDue[] = []) => netWith(L, me, other) + sum(T.map(d => d.left ?? 0)) + duesNet(P);

/** 差幾塊錢多半是去零頭，差很多多半是先還一部分 */
export type Rest = 'off' | 'keep';
export const defaultRest = (gap: number): Rest => (Math.abs(gap) <= SMALL ? 'off' : 'keep');
export const SMALL = 10;
/** 差很多時，只有吃虧的那一位能說不用補（或不用找）。net 正＝對方要還我；gap 正＝轉的比較少。資料庫也這樣擋 */
export const canWaive = (net: number, gap: number) => Math.abs(gap) <= SMALL || net > 0 === gap > 0;

export interface SettlePlan {
  /** 正＝對方要還我 */
  net: number;
  /** 正＝對方轉給我，負＝我轉給對方 */
  amount: number;
  /** 正＝比算出來的少，負＝多 */
  gap: number;
  /** 送給資料庫的，金額都是「欠錢的人還了多少」 */
  items: { entry_id: string; left: number; repaid: number; waived: number }[];
  /** 旅遊和副卡，金額都是「我」的角度：正＝對方給我 */
  trips: { trip_id: string; left: number; repaid: number; waived: number }[];
  /** 代購，也是「我」的角度 */
  proxies: ProxyItemPaid[];
}
/** 把實際轉的錢分回每一筆。差額先記在日常的帳上，再來是旅遊，最後才是代購；都是同方向、金額最大的先。 */
export function settlePlan(L: HEntry[], me: string, other: string, transferred: number, rest: Rest, T: TripDue[] = [], P: ProxyDue[] = []): SettlePlan {
  const net = netAll(L, T, me, other, P), dir = net < 0 ? -1 : 1, gap = net ? Math.abs(net) - transferred : 0;
  const items = L.map(e => {
    const left = leftWith(e, me, other);
    return { e, sign: e.payer_member_id === me ? 1 : -1, left, repaid: left, waived: 0 };
  });
  const trips = T.map(d => ({ trip_id: d.trip_id, left: d.left ?? 0, repaid: d.left ?? 0, waived: 0 }));
  const proxies = P.filter(isReady).map(d => ({ person_id: d.person_id, expense_id: d.expense_id, left: d.left, repaid: d.left, waived: 0 }));
  let diff = gap;
  const big = <X extends { left: number }>(A: X[]) => A.filter(x => x.left * dir > 0).sort((a, b) => Math.abs(b.left) - Math.abs(a.left));
  for (const i of [...big(items), ...big(trips), ...big(proxies)]) {
    if (!diff) break;
    const c = diff < 0 ? diff : Math.min(diff, Math.abs(i.left));
    i.repaid -= c * dir;
    if (rest === 'off') i.waived = c * dir;
    diff -= c;
  }
  return {
    net, gap, amount: net ? transferred * dir : 0,
    /* 這次一毛都沒還到的不送，不然會被當成結清過 */
    items: items.filter(i => i.repaid || i.waived).map(i => ({ entry_id: i.e.id, left: i.sign * i.left, repaid: i.sign * i.repaid || 0, waived: i.sign * i.waived || 0 })),
    trips: trips.filter(i => i.repaid || i.waived),
    proxies: proxies.filter(i => i.repaid || i.waived),
  };
}

export interface SettlementView {
  id: string; on: string; count: number;
  /** 裡面有幾趟旅遊或副卡帳單 */
  trips: number;
  /** 裡面有幾筆代購 */
  proxies: number;
  /** 正＝對方轉給我 */
  amount: number;
  /** 正＝不用補，負＝不用找 */
  waived: number;
}
/** 代購那幾行，換成「誰轉給誰」的方向：正＝跟轉帳同方向 */
function proxyRows(s: HSettlement, members: HMember[]) {
  const from = members.find(m => m.id === s.from_member_id)?.user_id, to = members.find(m => m.id === s.to_member_id)?.user_id;
  const rest = sum(s.household_settlement_items.map(i => (i.member_id === s.from_member_id ? 1 : -1) * i.repaid)) + sum(s.household_settlement_trips.map(i => i.dir * i.repaid));
  const got = sum((s.proxy_settlements ?? []).map(p => p.amount));
  return (s.proxy_settlements ?? []).flatMap(p => {
    /* 收代購錢的人是轉出去的那一位，這幾行就是反方向（抵掉的）。先看哪個方向加起來等於這次轉的錢：
       帳號會解除連結、會換，金額不會。代購收和退剛好抵掉、分不出來時才看帳號 */
    const dir = got ? (rest + got === s.amount ? 1 : -1) : p.user_id === to ? 1 : p.user_id === from || (!from && to) ? -1 : 1;
    return p.proxy_payments.map(i => ({ ...i, repaid: dir * i.got || 0, waived: dir * (i.off - i.off_back) || 0 }));
  }).sort((a, b) => a.expense_date.localeCompare(b.expense_date));
}
export function settlementsWith(L: HSettlement[], me: string, other: string, members: HMember[] = []): SettlementView[] {
  return L.filter(s => [s.from_member_id, s.to_member_id].includes(me) && [s.from_member_id, s.to_member_id].includes(other))
    .sort((a, b) => b.settled_on.localeCompare(a.settled_on) || b.created_at.localeCompare(a.created_at))
    .map(s => {
      const amount = s.to_member_id === me ? s.amount : -s.amount, dir = amount < 0 ? -1 : 1, P = proxyRows(s, members);
      const waived = sum(s.household_settlement_items.map(i => (i.member_id === me ? -1 : 1) * i.waived)) * dir
        + sum(s.household_settlement_trips.map(i => i.dir * i.waived)) * (s.to_member_id === me ? 1 : -1) * dir
        + sum(P.map(i => i.waived)) * (s.to_member_id === me ? 1 : -1) * dir;
      return { id: s.id, on: s.settled_on, count: s.household_settlement_items.length + s.household_settlement_trips.length + P.length, trips: s.household_settlement_trips.length, proxies: P.length, amount: amount || 0, waived: waived || 0 };
    });
}

/** 貼到 LINE 的文字：跟平常自己打的一樣，一行一筆，反方向的寫「扣」 */
export function billText(L: HEntry[], me: HMember, other: HMember, today: string, T: TripDue[] = [], P: ProxyDue[] = []): string {
  const net = netAll(L, T, me.id, other.id, P), dir = net < 0 ? -1 : 1, n = (v: number) => Math.abs(v).toLocaleString('en-US');
  const daily = [...L].sort(byNewest).reverse().map(e => {
    const v = leftWith(e, me.id, other.id) * dir, h = howSplit(e), { s } = between(e, me.id, other.id)!;
    /* 還過一部分的，要寫出原本多少、還了多少，不然算式跟最後的數字對不起來 */
    const done = s.repaid || s.waived ? `${s.repaid ? `，已經還 $${n(s.repaid)}` : ''}${s.waived ? `，${s.waived > 0 ? '' : '多的 '}$${n(s.waived)} ${s.waived > 0 ? '不用補' : '不用找'}` : ''}，${s.amount - s.repaid - s.waived < 0 ? '多還' : '還剩'} $${n(v)}` : '';
    return `${v < 0 ? '扣 ' : ''}${shortDate(e.entry_date)} ${e.title} ${h ? `${h} ＝ ` : ''}$${n(done ? s.amount : v)}${done}`;
  });
  const trips = [...T].sort((a, b) => a.date.localeCompare(b.date)).map(d => {
    const v = (d.left ?? 0) * dir;
    return `${v < 0 ? '扣 ' : ''}${shortDate(d.date)} ${d.name}（${dueKind(d.kind)}） $${n(v)}${d.paid ? `，之前付過 $${n(d.paid)}` : ''}`;
  });
  const proxies = P.filter(isReady).sort((a, b) => a.date.localeCompare(b.date)).map(d => dueLine(d, true, dir));
  const [from, to] = net > 0 ? [other, me] : [me, other];
  return [
    `${spaced(other.name)}和${spaced(me.name)}的帳（到 ${shortDate(today)}）`.trimStart(), ...daily, ...trips, ...proxies,
    net ? `${spaced(from.name)}要給${spaced(to.name).trimEnd()} $${n(net)}`.trimStart() : '互相抵掉，不用轉',
  ].join('\n');
}
/** 結過的那一次是哪幾筆，家人事後問起時可以再貼一次 */
export function settledText(s: HSettlement, H: { me: string; entries: HEntry[]; members: HMember[] }): string {
  const n = (v: number) => Math.abs(v).toLocaleString('en-US'), name = (id: string) => spaced(H.members.find(m => m.id === id)?.name ?? '家人');
  const L = s.household_settlement_items.map(i => ({ i, e: H.entries.find(e => e.id === i.entry_id) }))
    .sort((a, b) => (a.e?.entry_date ?? '').localeCompare(b.e?.entry_date ?? ''));
  const T = [...s.household_settlement_trips].sort((a, b) => a.on_date.localeCompare(b.on_date));
  const P = proxyRows(s, H.members);
  const waived = sum(L.map(({ i }) => (i.member_id === s.from_member_id ? 1 : -1) * i.waived)) + sum(T.map(i => i.dir * i.waived)) + sum(P.map(i => i.waived));
  return [
    `${shortDate(s.settled_on)} 結清`,
    ...L.map(({ i, e }) => { const v = i.repaid + i.waived; return `${(i.member_id === s.from_member_id) === v > 0 ? '' : '扣 '}${e ? `${shortDate(e.entry_date)} ${e.title}` : '一筆帳'} $${n(v)}`; }),
    ...T.map(i => { const v = (i.repaid + i.waived) * i.dir; return `${v > 0 ? '' : '扣 '}${shortDate(i.on_date)} ${i.name}（${dueKind(i.kind)}） $${n(v)}`; }),
    ...P.map(i => { const v = i.repaid + i.waived; return `${v > 0 ? '' : '扣 '}${shortDate(i.expense_date)} ${i.title || '沒有寫名稱'}（代購） $${n(v)}`; }),
    ...(waived ? [`零頭 $${n(waived)} ${waived > 0 ? '不用補' : '不用找'}`] : []),
    s.amount ? `${name(s.from_member_id)}轉給${name(s.to_member_id).trimEnd()} $${n(s.amount)}`.trimStart() : '互相抵掉，沒有轉帳',
  ].join('\n');
}
export const dueKind = (k: TripDue['kind']) => (k === 'trip' ? '旅遊' : '副卡帳單');
/** 這一筆在兩個人之間怎麼算的 */
export function howSplit(e: HEntry): string {
  if (e.split_mode !== 'split') return '';
  const n = e.amount.toLocaleString('en-US');
  return isUneven(e) ? `${n} 裡的一份` : `${n} ÷ ${e.household_shares.length}`;
}
const shortDate = (d: string) => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`;
/** 英文名字放進中文句子時，前後留空格 */
/** 刪得掉：我付的、我記的；或付錢和記帳的人都已經不在這個家（跟資料庫 household_entry_orphan 同一條） */
export const mayDeleteEntry = (H: Household, e: HEntry) => {
  const mine = H.members.find(m => m.id === H.me)?.user_id;
  return e.payer_member_id === H.me || e.created_by === mine
    || !H.members.some(m => m.user_id && (m.id === e.payer_member_id || m.user_id === e.created_by));
};
/** 還可以邀的家人：沒加入、也不是別人帶來的（跟資料庫 create_household_invite 同一條） */
export const invitable = (H: Household) => {
  const mine = H.members.find(m => m.id === H.me)?.user_id;
  return H.members.filter(m => m.id !== H.me && !m.user_id && (!m.brought_by || m.brought_by === mine));
};
export const spaced = (s: string) => (/^[\x21-\x7e]/.test(s) ? ' ' : '') + s + (/[\x21-\x7e]$/.test(s) ? ' ' : '');

/* ── 記一筆的表單 ── */

export interface Draft {
  /** 修改時才有 */
  id?: string; updatedAt?: string; settled?: boolean;
  /** 新增的 id 由手機先產生：訊號慢重按也只會存成一筆 */
  newId: string;
  kind: Kind; date: string; expr: string; title: string;
  category: string; emoji: string;
  /** 還沒自己選過類別 */
  auto: boolean;
  payer: string; mode: SplitMode;
  /** 除了我以外，跟這筆有關的人（別人先幫我付時是空的） */
  who: string[];
  fix: Record<string, number>;
  scope: Scope;
  /** 自己點過家用或個人之後，再換類別就不蓋掉 */
  scopeSet: boolean;
}

/** 自己付、自己出 */
export const isSolo = (d: Pick<Draft, 'payer' | 'mode'>, me: string) => d.payer === me && d.mode === 'self';
/** 表單上現在算哪一邊：自己點過的優先；沒點過，跟家人有關就是家用，不然照類別 */
export const draftScope = (d: Draft, me: string, catScope: Scope): Scope =>
  d.scopeSet ? d.scope : d.kind === 'out' && !isSolo(d, me) ? 'home' : catScope;

/** 要分這筆的所有人 */
export const partIds = (d: Pick<Draft, 'who'>, me: string) => [me, ...d.who.filter(i => i !== me)];
export const hasFix = (d: Draft, me: string) => d.mode === 'split' && partIds(d, me).some(i => d.fix[i] != null);
export const fixTotal = (d: Draft, me: string) => sum(partIds(d, me).map(i => d.fix[i] ?? 0));
/** 填的加起來超過總額，不能存 */
export const isOver = (d: Draft, me: string, amount: number) => hasFix(d, me) && amount > 0 && fixTotal(d, me) > amount;
/** 選了要分或先付，但還沒選是誰 */
export const needsWho = (d: Draft, me: string) =>
  d.kind === 'out' && (d.mode === 'split' || (d.mode === 'lend' && d.payer === me)) && !d.who.length;

export function draftShares(d: Draft, me: string, amount: number): { member_id: string; amount: number; fixed: boolean }[] {
  /* 退款是負的：照正的分好，每個人再一起變號 */
  if (amount < 0) return draftShares(d, me, -amount).map(s => ({ ...s, amount: s.amount ? -s.amount : 0 }));
  const row = (member_id: string, v: number, fixed = false) => ({ member_id, amount: v, fixed });
  if (d.kind === 'in' || d.mode === 'self') return [row(me, amount)];
  if (d.mode === 'lend') return d.payer === me ? [row(me, 0), row(d.who[0], amount)] : [row(d.payer, 0), row(me, amount)];
  const ids = partIds(d, me), v = splitAmounts(amount, d.payer, ids, d.fix);
  /* 每個人都填了卻沒分完，剩的會補給付錢的人：那一格就不算自己填的，下次改金額才不會卡住 */
  const full = ids.every(i => d.fix[i] != null);
  return ids.map(i => row(i, v[i], d.fix[i] != null && !(full && d.fix[i] !== v[i])));
}

export function draftOf(e: HEntry, me: string): Draft {
  const others = e.household_shares.map(s => s.member_id).filter(i => i !== me);
  return {
    id: e.id, updatedAt: e.updated_at, settled: isSettled(e), newId: e.id,
    kind: e.kind, date: e.entry_date, expr: String(Math.abs(e.amount)), title: e.title,
    category: e.category ?? '', emoji: e.category_emoji, auto: false,
    payer: e.payer_member_id, mode: e.split_mode, who: e.split_mode === 'lend' && e.payer_member_id !== me ? [] : others,
    fix: e.split_mode === 'split' ? Object.fromEntries(e.household_shares.filter(s => s.fixed).map(s => [s.member_id, Math.abs(s.amount)])) : {},
    scope: scopeOf(e, me), scopeSet: true,
  };
}

/** 換付錢的人：別人付的就沒有「自己出」，付錢的人一定在分的人裡 */
export function withPayer(d: Draft, me: string, payer: string): Draft {
  const mode = payer !== me && d.mode === 'self' ? 'split' : d.mode;
  return withMode({ ...d, payer }, me, mode);
}
export function withMode(d: Draft, me: string, mode: SplitMode): Draft {
  let who = d.who.filter(i => i !== me);
  if (mode === 'lend') who = d.payer === me ? who.slice(0, 1) : who;
  if (mode === 'split' && d.payer !== me && !who.includes(d.payer)) who = [...who, d.payer];
  return { ...d, mode, who };
}
export function toggleWho(d: Draft, id: string): Draft {
  if (d.mode === 'lend') return { ...d, who: [id] };
  if (id === d.payer) return d;
  return { ...d, who: d.who.includes(id) ? d.who.filter(i => i !== id) : [...d.who, id] };
}

/** 這一類最近記過的名稱，點一下就填好；還沒選類別時列全部最近的 */
export function recentTitles(entries: HEntry[], d: Draft): HEntry[] {
  const seen = new Set<string>();
  return entries.filter(e => e.kind === d.kind && e.id !== d.id && (d.auto || e.category === d.category) && e.title !== e.category)
    .sort(byNewest).filter(e => !seen.has(e.title) && seen.add(e.title)).slice(0, 8);
}

/* ── 可能記過了 ── */

/** 誰付的：我的通訊錄編號（連得到才有）、名字、是不是登入的人（不知道就不填） */
export interface Payer { person: string | null; name: string; me?: boolean }
/** 確定是兩個不同的人。只有名字不一樣不算：同一個人在兩邊的名字可能不同。
    同一個通訊錄編號、或名字一樣，就不敢說是不同人：通訊錄可能有兩個小美，舊帳單的「哪位是你」也可能標錯。漏問會要兩次錢，多問只是多按一下 */
export const surelyDifferent = (a: Payer, b: Payer) => {
  if (a.person && a.person === b.person || a.name.trim() === b.name.trim()) return false;
  if (a.me && b.me) return false;
  return a.me !== undefined && b.me !== undefined && a.me !== b.me || Boolean(a.person && b.person);
};
export interface Candidate { id?: string; payer?: Payer; date: string; twd: number; foreign: boolean; what: string; where: string; by: string }
/** 確定是別人付的就不是同一筆，不拿來問：兩邊各算各的才對，選了「不用再記」反而少算 */
export const maybeSame = (by: Payer, L: Candidate[]) => L.filter(c => !(c.payer && surelyDifferent(by, c.payer)));
const DAY = 86_400_000;
/** 前後 3 天內、金額相同就問一次。國外的台幣各家匯率不同，差 8% 以內也問。 */
export function findDuplicate(amount: number, date: string, L: Candidate[]): Candidate | undefined {
  return L.find(c => Math.abs(Date.parse(c.date) - Date.parse(date)) <= 3 * DAY
    && (c.foreign ? Math.abs(c.twd - amount) <= 0.08 * Math.max(c.twd, amount) : Math.round(c.twd) === amount));
}

/** 沒有要結的時候怎麼說。旅遊和副卡讀不到，就只能說日常 */
export const allClear = (H: Household) => H.dues === null || H.proxies === null ? '日常都結清了' : '都結清了';
