/* 「我的副卡」的假資料與邀請函式的樁。資料照匯入原型 app.js 的 YEAR，全部編造。
   `?mine=1`　小美的十個月；`mine=long` 長名字；`mine=two` 跨兩年
   `?linked=1` 通訊錄那一頁：小美已經連上；`?inv=bad|anon` 邀請失效／還沒登入 */
import type { MyBook, MyMonth } from '@/lib/myCards';

const DEC = `11/16 晴天超市-永和店 428|11/17 好日子藥局 356|11/19 圓圓早餐店 85|11/19 圓圓早餐店 85|11/22 晴天超市-永和店 1047|11/24 SUNNY服飾 890|11/27 悠遊加值-晴天超市 500|11/29 大樹寵物用品 1620|12/01 晴天超市-永和店 312|12/03 小鹿加油站 950|12/05 晴天超市-永和店 276|12/07 雲朵咖啡 130|12/09 MOON線上購物 1599|12/10 好日子藥局 240`;
const YEAR: [string, string, string?][] = [
  ['2026-03', '2/20 晴天超市-永和店 1860|3/2 好日子藥局 420'], ['2026-04', '3/22 大樹寵物用品 1980|4/5 雲朵咖啡 260'],
  ['2026-05', '4/28 晴天超市-永和店 3120'], ['2026-06', '5/19 SUNNY服飾 2690|6/3 小鹿加油站 1100'],
  ['2026-07', '6/30 藍鯨影音月費 390|7/8 晴天超市-永和店 2240'], ['2026-08', '7/27 大樹寵物用品 5400'],
  ['2026-09', '8/28 雲朵咖啡 180|9/2 晴天超市-永和店 1280'], ['2026-10', '9/25 好日子藥局 960|10/9 MOON線上購物 3150'],
  ['2026-11', '10/18 晴天超市-永和店 2740|11/6 SUNNY服飾 3500', '11/8 森林家具 800'], ['2026-12', DEC],
];
const rows = (t: string) => t.split('|').map(x => { const [d, title, n] = x.split(' '), [m, day] = d.split('/'); return { date: `2026-${m.padStart(2, '0')}-${day.padStart(2, '0')}`, title, n: +n }; });
const months = (): MyMonth[] => YEAR.map(([ym, own, share]) => ({
  ym, paid: ym < '2026-11',
  rows: rows(own).map(r => ({ date: r.date, title: r.title, amt: r.n, owe: ym === '2026-09' && r.n === 180 ? 0 : r.n })),
  share: share ? rows(share).map(r => ({ date: r.date, title: r.title, owe: r.n })) : [],
}));

export function myBooks(mode: string | null, noEmoji = false): MyBook[] {
  if (!mode) return [];
  const long = mode === 'long';
  const b: MyBook = { person_id: 'p-mei', name: long ? '小美名字特別特別長的那位同學' : '小美', emoji: long || noEmoji ? '' : '🐱', owner: long ? '名字也很長的那位主卡人' : 'Rozi',
    cards: [{ nickname: '小美的副卡', last4: '5521' }, { nickname: '小美的副卡', last4: '4417' }], months: months() };
  if (mode === 'two') b.months.push({ ym: '2025-12', paid: true, rows: [{ date: '2025-12-03', title: '好日子藥局', amt: 700, owe: 700 }], share: [] });
  return [b];
}

export function myRpc(fn: string, q: URLSearchParams, state: { linked: boolean }, noEmoji = false): unknown {
  if (fn === 'my_card_books') return myBooks(q.get('mine'), noEmoji);
  if (fn === 'person_link_state') return { linked: state.linked, email: state.linked ? 'mei@example.com' : null };
  if (fn === 'create_person_invite') return 'demo-code-1234567890';
  if (fn === 'unlink_person') { state.linked = false; return true; }
  if (fn === 'accept_person_invite') return q.get('inv') !== 'late';
  if (fn === 'peek_person_invite') {
    if (q.get('inv') === 'bad') return { ok: false, owner: null, name: null, emoji: null };
    return q.get('inv') === 'anon' ? { ok: true, owner: 'Rozi', name: null, emoji: null } : { ok: true, owner: 'Rozi', name: '小美', emoji: noEmoji ? '' : '🐱' };
  }
  return undefined;
}
