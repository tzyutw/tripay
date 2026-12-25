/* 把 phase2-fixtures.json 換成資料庫裡的列：人、卡、帳單、成員、消費、分帳。
 * **每一筆落在哪個月由 `periodFor()` 算**，不寫死——8/15 那筆會不會落到 8 月，驗的是規則本身。
 *
 *   ?p2=1        畫面用到副卡資料時才載入，旅遊畫面既有的檢查完全不受影響
 *   ?p2=nocard   通訊錄有人、還沒有卡
 *   ?p2=nobill   有卡、還沒有帳單
 *   ?p2=empty    什麼都沒有
 *   ?p2=long     卡名、人名都很長（塞爆版面用）
 */
import fx from './phase2-fixtures.json';
import { billName, periodFor, periodOfYm } from '@/lib/statement';
import type { Card, Expense, ExpenseSplit, Person, Trip, TripMember } from '@/types/database';

const AT = '2026-01-01T00:00:00Z';
const at = (i: number) => `2026-01-01T00:00:${String(i).padStart(2, '0')}Z`;

export interface P2Rows {
  people: Person[]; cards: Card[]; trips: Trip[]; trip_members: TripMember[];
  expenses: (Expense & { expense_splits: ExpenseSplit[] })[];
}

/** noEmoji：跟旅遊那邊的 `?members=noemoji` 同一個開關 */
export function p2Rows(mode: string | null, noEmoji = false): P2Rows {
  const out: P2Rows = { people: [], cards: [], trips: [], trip_members: [], expenses: [] };
  if (!mode || mode === 'empty') return out;
  const long = mode === 'long';

  out.people = fx.people.map((p, i) => ({
    id: p.id, owner_id: 'u1', emoji: noEmoji ? '' : p.emoji, created_at: at(i), updated_at: AT,
    name: long && p.id === 'p-ming' ? '名字特別特別長的那位小明同學' : p.name,
  }));
  if (mode === 'nocard') return out;

  out.cards = fx.cards.map((c, i) => ({
    id: c.id, owner_id: 'u1', last4: c.last4 || null, card_issuer: null,
    nickname: long && c.id === 'c-mei' ? '小美平常買菜和小孩補習費專用的那張副卡' : c.nickname,
    is_primary: !c.parentId, parent_card_id: c.parentId, holder_person_id: c.holderId,
    sort_order: 0, statement_day: c.statementDay ?? 31, created_at: at(i), updated_at: AT,
  }));
  if (mode === 'nobill') return out;

  const cardOf = (id: string) => out.cards.find(c => c.id === id) as Card;
  const open = (primary: Card, ym: string): Trip => {
    const id = `st-${primary.id}-${ym}`;
    const had = out.trips.find(t => t.id === id);
    if (had) return had;
    const per = periodOfYm(primary.statement_day, ym);
    const st = {
      id, owner_id: 'u1', name: billName(ym), emoji: '💳', currency: 'TWD', kind: 'statement', card_id: primary.id,
      start_date: per.start, end_date: per.end, status: 'active', share_token: `tok-${id}`, owner_member_id: null,
      collab_enabled: false, cover_path: null, settlement_mode: 'direct', hub_member_id: null, payment_methods: null,
      cash_rate_twd: null, cash_rate_foreign: null, tone_seq: null, created_at: AT, updated_at: AT,
    } as Trip;
    out.trips.push(st);
    /* D6：主卡人＋所有副卡持卡人，同一人兩張副卡只算一次 */
    for (const c of [primary, ...out.cards.filter(x => x.parent_card_id === primary.id)]) member(st, c.holder_person_id as string);
    st.owner_member_id = `${id}~${primary.holder_person_id}`;
    return st;
  };
  function member(st: Trip, pid: string): string {
    const id = `${st.id}~${pid}`;
    if (!out.trip_members.some(m => m.id === id)) {
      const p = out.people.find(x => x.id === pid) as Person;
      out.trip_members.push({
        id, trip_id: st.id, name: p.name, emoji: p.emoji, person_id: pid,
        sort_order: out.trip_members.filter(m => m.trip_id === st.id).length,
        linked_profile_id: null, user_id: null, role: null, created_at: AT,
      });
    }
    return id;
  }

  fx.expenses.forEach((e, i) => {
    const c = cardOf(e.cardId), primary = c.parent_card_id ? cardOf(c.parent_card_id) : c;
    const st = open(primary, periodFor(primary.statement_day, e.date).ym);
    const parts = e.parts.map(p => member(st, p));
    out.expenses.push({
      id: e.id, trip_id: st.id, card_id: e.cardId, created_by: 'u1', updated_by: null, version: 1,
      title: e.title, category_emoji: e.emoji, category_emoji_manual: false, expense_date: e.date, note: null,
      twd_amount: +e.twdAmt, foreign_amount: null, exchange_rate: null, twd_from_rate: false,
      foreign_pending: false, twd_pending: false, payment_method: 'credit_card', payment_label: null,
      payer_member_id: member(st, primary.holder_person_id as string),
      expense_type: 'shared', individual_member_id: e.type === 'single' ? parts[0] : null,
      settled_on_spot: false, is_sponsor: Boolean((e as { sponsor?: boolean }).sponsor), split_fill_currency: 'TWD',
      deleted_at: null, created_at: at(i), updated_at: AT,
      expense_splits: parts.map((m, j) => ({
        id: `${e.id}-s${j}`, expense_id: e.id, member_id: m, is_participating: true,
        split_amount: null, split_amount_foreign: null, split_pending: false, created_at: AT,
      })),
    });
  });
  for (const x of fx.emptyStatements) open(cardOf(x.primaryId), x.ym);
  return out;
}
