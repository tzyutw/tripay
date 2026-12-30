/* 多人一起記的假資料（040～042 的函式）。
   `?tg=1`　這趟邀過人，小美（第二位成員）加入了；`?as=xiaomei` 用小美的帳號看（自動帶 tg）
   `?tg=alone` 還沒有人加入；`?owner=long` 開行程的人名字很長
   `?join=ok|known|empty|bad|joined|anon` 點開邀請連結時的樣子
   `?clash=edit|same|gone` 按「記下來」的當下，小美剛好先改過／只改了看不到的欄位／刪掉了
   `?twin=1|2|for` 正要記的那一筆小美已經記過了（草稿在 main.tsx）；2＝她連記兩筆，for＝我只填了外幣
   `?log=none|rate` 最近的變動：空的／設過匯率
   `?race=1` 按結算時旅伴剛好在改帳。`?tgdb=off` 資料庫還沒有這些函式、`fail` 讀不到誰加入了 */
type Row = Record<string, unknown>;
const Q = new URLSearchParams(location.search);
export const OWNER_UID = 'u1', MATE_UID = 'u2', NEW_UID = 'u9';
const LONG = '名字也很長的那位開行程的人';
export const ownerName = Q.get('owner') === 'long' ? LONG : 'Rozi';
const JOIN = Q.get('join');
export const mateView = Q.get('as') === 'xiaomei';
/** 這次有在看多人一起記的畫面 */
export const tgAny = mateView || Q.has('tg') || Boolean(JOIN);
export const tgOn = mateView || Q.get('tg') === '1';

/* 現在是誰。`window.__AS__('u2')` 可以中途換人，兩個身分才走得完同一趟 */
let uid: string | null = JOIN === 'anon' ? null : JOIN ? NEW_UID : mateView ? MATE_UID : OWNER_UID;
const MAIL: Record<string, string> = { [OWNER_UID]: 'rozi@example.com', [MATE_UID]: 'mei@example.com', [NEW_UID]: 'mei.new@example.com' };
export const nowUid = () => uid;
export const session = () => (uid ? { user: { id: uid, email: MAIL[uid] ?? null } } : null);
const KEY = 'sb-stub-auth-token';
function become(next: string | null) {
  uid = next;
  /* 沒開這個功能的畫面照舊不放登入資料，免得別的狀態跟著變 */
  if (next && (next !== OWNER_UID || tgOn)) localStorage.setItem(KEY, JSON.stringify({ access_token: 'x', refresh_token: 'x', user: { id: next } }));
  else localStorage.removeItem(KEY);
}
become(uid);
(window as unknown as { __AS__: typeof become }).__AS__ = become;

const FNS = ['trip_together', 'trip_companions', 'create_trip_invite', 'revoke_trip_invites', 'remove_trip_companion', 'peek_trip_invite',
  'accept_trip_invite', 'leave_trip', 'clear_settlement_item', 'trip_changes', 'restore_expense', 'trip_household_paid'];
export const isTogether = (fn: string) => FNS.includes(fn);

export function makeTogether(all: (t: string) => Row[]) {
  const trip = () => all('trips').find(t => t.kind === 'trip');
  const members = () => all('trip_members').filter(m => m.trip_id === trip()?.id);
  const people: Record<string, string> = {};
  let live = tgOn, shareStopped = false;
  const audit: Row[] = [];
  let auditId = 0;
  if (tgOn && members()[1]) {
    members()[1].user_id = MATE_UID;
    people[MATE_UID] = String(members()[1].name);
    /* 有小美記的、有 Rozi 記小美改過的 */
    const E = all('expenses').filter(e => e.trip_id === trip()?.id);
    if (E[1]) E[1].created_by = MATE_UID;
    if (E[0]) E[0].updated_by = MATE_UID;
    /* 小美連記了兩筆一樣的，第二筆名字很長 */
    if (Q.get('twin') === '2') all('expenses').push({ ...E[1], id: 'twin-2', title: '名字打得很長很長的一筆黑豬肉晚餐和飲料', settled_on_spot: true });
  }
  const mainOf = (e: Row) => { const { expense_splits: _s, ...x } = e; return { ...x }; };
  const splitsOf = (e: Row) => ((e.expense_splits ?? []) as Row[]).map(s => ({ ...s }));
  /** 記一則操作紀錄：前後各一份（沒有就給 null） */
  function track(was: Row | null, now: Row | null, by: string | null = uid, at = new Date().toISOString()) {
    const id = String((now ?? was)!.id), base = { at, actor: by, trip_id: (now ?? was)!.trip_id, expense_id: id };
    const push = (r: Row) => audit.push({ id: ++auditId, ...base, ...r });
    push({ table_name: 'expenses', op: was ? 'UPDATE' : 'INSERT', row_id: id, old_row: was && mainOf(was), new_row: now && mainOf(now) });
    const a = was ? splitsOf(was) : [], b = now ? splitsOf(now) : [];
    if (JSON.stringify(a.map(s => [s.member_id, s.split_amount, s.is_participating])) === JSON.stringify(b.map(s => [s.member_id, s.split_amount, s.is_participating]))) return;
    for (const s of a) push({ table_name: 'expense_splits', op: 'DELETE', row_id: s.id, old_row: s, new_row: null });
    for (const s of b) push({ table_name: 'expense_splits', op: 'INSERT', row_id: s.id, old_row: null, new_row: s });
  }
  const copy = (e: Row): Row => ({ ...mainOf(e), expense_splits: splitsOf(e) });
  /** 別人改了一筆（或刪掉） */
  function other(id: string, patch: Row, by = MATE_UID, at?: string) {
    const e = all('expenses').find(x => x.id === id);
    if (!e) return;
    const was = copy(e);
    Object.assign(e, patch, { updated_by: by, updated_at: at ?? new Date().toISOString(), version: Number(e.version ?? 1) + 1 });
    track(was, copy(e), by, at);
  }
  (window as unknown as { __OTHER__: typeof other }).__OTHER__ = other;
  for (const e of all('expenses')) e.version ??= 1;

  /* 先放幾則：小美改了金額和分帳、Rozi 刪了一筆、小美記了一筆 */
  if (tgOn && Q.get('log') !== 'none') {
    const E = all('expenses').filter(e => e.trip_id === trip()?.id), ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
    if (E.length > 6) {
      const old = copy(E[0]);
      track({ ...old, twd_amount: 27400, expense_splits: splitsOf(old).slice(0, 2), title: '機票' }, old, MATE_UID, ago(60 * 26));
      if (Q.get('log') === 'rate') for (const e of E.slice(1, 5)) track({ ...copy(e), twd_amount: null, twd_from_rate: false }, { ...copy(e), twd_amount: 500, twd_from_rate: true }, OWNER_UID, ago(50));
      track(null, copy(E[1]), MATE_UID, ago(42));
      const dead: Row = { ...copy(E[5]), id: 'gone-1', title: '名字打得很長很長的一筆紀念品和伴手禮', twd_amount: 1280, version: 2, deleted_at: null };
      all('expenses').push({ ...dead, deleted_at: ago(5) });
      track(dead, { ...dead, deleted_at: ago(5) }, OWNER_UID, ago(5));
    }
  }

  /** 按「記下來」的當下，別人剛好先動過 */
  let clash = Q.get('clash');
  function beforeSave(id: string) {
    const kind = clash; clash = null;
    if (!kind) return;
    if (kind === 'gone') other(id, { deleted_at: new Date().toISOString() });
    else if (kind === 'same') other(id, { exchange_rate: 0.5 });
    else other(id, { twd_amount: 350, title: '計程車（去機場）', note: '小美補的備註' });
  }

  const fail = (code: string, message: string) => ({ data: null, error: { code, message } });
  const ok = (data: unknown) => ({ data, error: null });
  function rpc(fn: string, a: Row): { data: unknown; error: unknown } {
    /* `?daily=1` 小美和 Rozi 在「日常」一起結過這一趟；行程沒結算時只說付過多少，結算了就說還差多少 */
    if (fn === 'trip_household_paid') {
      const [me, mei] = members(), d = Q.get('daily');
      if (d === 'even') { const x = ((all('settlements').find(s => s.trip_id === trip()?.id)?.settlement_items ?? []) as Row[]).at(-1); return ok(x ? [{ from: x.from_member_id, to: x.to_member_id, paid: 0, left: 0, undone: true }] : []); }
      return ok(!d || !mei ? [] : [{ from: mei.id, to: me.id, paid: d === 'undo' ? 0 : 8949, left: trip()?.status === 'settled' ? (d === 'undo' ? 1210 : 51) : null, undone: d === 'undo' }]);
    }
    if (fn === 'trip_together' && Q.get('tgdb') === 'fail') return fail('', 'Failed to fetch');
    if (Q.get('tgdb') === 'off') return fail('PGRST202', 'Could not find the function');
    const t = trip(), mine = t && uid === t.owner_id;
    if (fn === 'trip_together') return ok(((a.p_trips as string[]) ?? []).filter(x => x === t?.id && (mine || members().some(m => m.user_id === uid))).map(x => ({ trip_id: x, owner_id: t!.owner_id, owner: ownerName,
      me: members().find(m => m.user_id === uid)?.id ?? null, people: { ...people } })));
    if (fn === 'trip_companions') return ok(mine ? { live, joined: members().filter(m => m.user_id).map(m => ({ member_id: m.id, email: MAIL[String(m.user_id)] })) } : null);
    if (fn === 'create_trip_invite') { live = true; return ok('demo-trip-code-1234567890'); }
    if (fn === 'revoke_trip_invites') { live = false; return ok(1); }
    if (fn === 'remove_trip_companion') {
      const m = members().find(x => x.id === a.p_member);
      if (!m?.user_id) return ok(false);
      m.user_id = null; if (a.p_stop) { live = false; shareStopped = true; }
      return ok(true);
    }
    if (fn === 'peek_trip_invite') {
      if (JOIN === 'bad' || (!JOIN && !live)) return ok({ ok: false });
      const o = { ok: true, owner: ownerName, trip: t?.name };
      if (!uid) return ok(o);
      if (JOIN === 'joined' || mine || members().some(m => m.user_id === uid)) return ok({ ...o, state: mine ? 'owner' : 'joined', trip_id: t?.id });
      const open = JOIN === 'empty' ? [] : members().filter(m => !m.user_id && m.id !== t?.owner_member_id);
      return ok({ ...o, state: 'ok', me: JOIN === 'known' ? open[0]?.id : null, members: open.map(m => ({ id: m.id, name: m.name, emoji: m.emoji, sort_order: m.sort_order })) });
    }
    if (fn === 'accept_trip_invite') {
      const m = members().find(x => x.id === a.p_member);
      if (JOIN === 'taken' || !m || m.user_id) return ok({ status: 'taken' });
      m.user_id = uid; people[uid!] = String(m.name);
      return ok({ status: 'ok', trip_id: t?.id });
    }
    if (fn === 'leave_trip') { const m = members().find(x => x.user_id === uid); if (m) m.user_id = null; return ok(Boolean(m)); }
    if (fn === 'clear_settlement_item') {
      for (const i of [...all('settlements').flatMap(s => (s.settlement_items ?? []) as Row[]), ...all('settlement_items')]) if (i.id === a.p_item) {
        if (!mine && members().find(m => m.user_id === uid)?.id !== i.to_member_id) return ok(false);
        i.is_cleared = true; return ok(true);
      }
      return ok(false);
    }
    if (fn === 'trip_changes') return ok({ rows: [...audit].reverse(), gone: all('expenses').filter(e => e.deleted_at).map(e => e.id), more: false });
    if (fn === 'restore_expense') {
      const e = all('expenses').find(x => x.id === a.p_id);
      if (!e) return fail('P0002', 'expense_not_found');
      other(String(a.p_id), { deleted_at: null }, uid!);
      return ok({ status: 'saved' });
    }
    return fail('PGRST202', fn);
  }
  /** 旅伴在結算或封存後不能記 */
  const locked = () => trip()?.status === 'archived' || (trip()?.status === 'settled' && uid !== trip()?.owner_id);
  /** 我看得到這趟嗎（旅伴退出、被移出後就看不到） */
  const sees = (r: Row) => r.kind !== 'trip' || !uid || r.owner_id === uid || members().some(m => m.user_id === uid);
  void shareStopped;
  return { rpc, lastSave: new Map<string, string>(), track, copy, beforeSave, locked, sees };
}
export const raceOnSettle = Q.get('race') === '1';
