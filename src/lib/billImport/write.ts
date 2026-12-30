/* 把核對好的帳單記進那個月。寫入分好幾步，中途斷線再按一次會接著做完：
   每一步都先看資料庫現在有什麼，已經有的不再加。 */
import { supabase } from '@/lib/supabaseClient';
import {
  BILLED, ensureMembers, fetchCards, isBilled, fetchPeople, fetchStatements, isClosed, moveExpenses, openStatement, primaryOf, ymOf,
} from '@/lib/cards';
import { splitId } from '@/lib/expenseDraft';
import { emojiForTitle } from '@/lib/titleEmoji';
import type { Person } from '@/types/database';
import { fullDate } from './engine';
import { bmOf, cardFor, markRows, NEW, type ImportSection } from './plan';

export interface ImportInput {
  secs: ImportSection[];
  ym: string;
  primaryId: string;
  /** 使用者認定旅遊或日常已經算過的那幾筆 → 寫進備註的那句（countedNote） */
  counted: Map<number, string>;
}
export interface ImportResult { tripId: string; added: number; dup: number; moved: number }
export const ERR_CLOSED = '這個月已經結算過了';

const rowsOf = <T>(r: { data: unknown; error: unknown }, want: number, what: string): T[] => {
  if (r.error) throw r.error;
  const got = (r.data ?? []) as T[];
  if (got.length !== want) throw new Error(`${what}沒有全部生效（${got.length}／${want}）`);
  return got;
};

export async function importBill({ secs, ym, primaryId, counted }: ImportInput): Promise<ImportResult> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('未登入');
  const on = secs.filter(s => s.on && s.rows.length);
  let people = await fetchPeople(), cards = await fetchCards();
  const primary = cards.find(c => c.id === primaryId);
  if (!primary || primaryOf(cards, primary).id !== primaryId || !primary.holder_person_id) throw new Error('找不到這張主卡');
  if ((await fetchStatements(primaryId)).some(s => ymOf(s) === ym && isClosed(s))) throw new Error(ERR_CLOSED);

  // 1. 新的人
  const names = [...new Set(on.filter(s => s.who.startsWith(NEW)).map(s => s.who.slice(NEW.length)))].filter(n => !people.some(p => p.name === n));
  if (names.length) {
    rowsOf(await supabase.from('people').insert(names.map(name => ({ owner_id: user.id, name, emoji: '' }))).select(), names.length, '加人');
    people = await fetchPeople();
  }
  const real = on.map(s => ({ ...s, who: s.who.startsWith(NEW) ? people.find(p => p.name === s.who.slice(NEW.length))!.id : s.who }));

  // 2. 沒登記過的末四碼
  const fresh = new Map<string, { last4: string | null; holder: Person }>();
  for (const s of real) for (const r of s.rows) {
    if (cardFor(s, r.last4, cards, primaryId)) continue;
    fresh.set(r.last4 || s.who, { last4: r.last4 || null, holder: people.find(p => p.id === s.who) as Person });
  }
  /* 這個人有一張還沒填末四碼的副卡：就是那張，補上號碼，不要多加一張 */
  for (const [k, f] of fresh) {
    const blank = f.last4 && cards.find(c => c.parent_card_id === primaryId && c.holder_person_id === f.holder.id && !c.last4);
    if (!blank) continue;
    rowsOf(await supabase.from('cards').update({ last4: f.last4 }).eq('id', blank.id).select(), 1, '補卡號');
    blank.last4 = f.last4; fresh.delete(k);
  }
  if (fresh.size) {
    rowsOf(await supabase.from('cards').insert([...fresh.values()].map(f => ({
      owner_id: user.id, nickname: `${f.holder.name}的副卡`, last4: f.last4, holder_person_id: f.holder.id, is_primary: false, parent_card_id: primaryId,
    }))).select(), fresh.size, '加副卡');
    cards = await fetchCards();
  }

  // 3. 那個月的帳單，跟現在已經有的帳比一次（畫面上看的可能是幾分鐘前的）
  const { st } = await openStatement(primary, ym, cards, people);
  const sts = await fetchStatements(primaryId);
  const marks = markRows(real, ym, cards, primaryId, sts);
  const mem = await ensureMembers(st, [primary.holder_person_id, ...real.map(s => s.who)], people);
  const payer = mem.get(primary.holder_person_id) as string;

  const split = (expenseId: string, member: string) => ({ id: splitId(expenseId, member), expense_id: expenseId, member_id: member, is_participating: true, split_amount: null, split_amount_foreign: null, split_pending: false });

  // 4. 新的帳
  const add: { row: Record<string, unknown>; split: ReturnType<typeof split> }[] = [];
  let dup = 0;
  for (const s of real) for (const r of s.rows) {
    const m = marks.get(r.id);
    if (m) { if (m.kind === 'dup') dup++; continue; }
    const id = crypto.randomUUID(), who = mem.get(s.who) as string, amt = r.amt as number, done = counted.get(r.id);
    /* 結算只收「共同項」的負數，所以退款跟贊助用同一種記法：負的、只算在持卡人身上，他要還的就少那麼多 */
    const refund = amt < 0, title = r.name || '沒讀到店名';
    add.push({
      row: {
        id, trip_id: st.id, card_id: (cardFor(s, r.last4, cards, primaryId))!.id, created_by: user.id,
        payer_member_id: payer, title, category_emoji: emojiForTitle(title), category_emoji_manual: false,
        expense_date: fullDate(r.date, bmOf(ym)), foreign_amount: null, twd_amount: amt, foreign_pending: true, twd_pending: false,
        twd_from_rate: false, exchange_rate: null, payment_method: 'credit_card', payment_label: BILLED, expense_type: 'shared',
        deleted_at: new Date().toISOString(), individual_member_id: done || refund ? null : who, split_fill_currency: 'TWD', settled_on_spot: false, is_sponsor: Boolean(done) || refund,
        note: done ? done.slice(0, 200) : null,
      },
      split: split(id, done ? payer : who),
    });
  }
  /* 帳和「分給誰」要分兩次寫。只寫到一半的話，會變成帳在、卻沒有人要還，而且看不出來。
     所以先寫成「已刪除」，都寫好了再一次打開；中途斷線就等於沒記，再按一次會重新記。 */
  if (add.length) {
    rowsOf(await supabase.from('expenses').insert(add.map(a => a.row)).select(), add.length, '記帳');
    rowsOf(await supabase.from('expense_splits').insert(add.map(a => a.split)).select(), add.length, '記分帳');
    rowsOf(await supabase.from('expenses').update({ deleted_at: null }).in('id', add.map(a => a.row.id as string)).select(), add.length, '記帳');
  }

  // 5. 之前手動記在別的月份的，搬過來
  const ids = new Set([...marks.values()].flatMap(m => m.kind === 'move' ? [m.expenseId] : []));
  const list = sts.flatMap(s => s.expenses.filter(e => ids.has(e.id)));
  if (list.length) await moveExpenses(list, st, new Map(sts.flatMap(s => s.trip_members.map(m => [m.id, m.person_id] as [string, string | null]))), people);

  // 6. 手動記過、這次對上的，記下「對過了」，之後匯入別期就不會再搬它
  const here = new Set([...marks.values()].flatMap(m => m.kind === 'move' || m.ym === ym ? [m.expenseId] : []));
  const done = sts.flatMap(s => s.expenses.filter(e => here.has(e.id) && !isBilled(e)).map(e => e.id));
  if (done.length) rowsOf(await supabase.from('expenses').update({ payment_label: BILLED }).in('id', done).select(), done.length, '記下對過的帳');
  return { tripId: st.id, added: add.length, dup, moved: list.length };
}
