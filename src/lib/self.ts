/* 通訊錄裡、行程裡，哪一位是登入的這個人（trips.owner_member_id）。
   建立行程時不問「哪一位是你」（2026-09-04 移除「這是我」），所以在要用到的時候推出來補上：
   別趟標過的、日常裡是誰，通訊錄對得到就直接補；一趟都推不出來才問一次（日常、找旅伴一起記）。
   日常的「你的那一份」、邀請旅伴的名單、合起來結都靠這一欄。 */
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabaseClient';
import { isMate } from '@/lib/together';
import type { Person, TripWithMembers } from '@/types/database';

type SelfMember = { id: string; name: string; emoji: string; person_id: string | null };
export type SelfTrip = { id: string; kind: string; owner_member_id: string | null; trip_members: SelfMember[] };
type SelfPerson = Pick<Person, 'id' | 'name'>;
/** 問「哪一位是你」時的一個選項。同一個名字算同一位 */
export interface SelfChoice { name: string; emoji: string; members: { trip: string; id: string; person: string | null }[] }
export interface SelfState {
  /** 我是通訊錄的誰；還不知道就是空的 */
  person: string | null;
  /** 不確定時的猜測，只用在畫面上寫「你」還是名字；不寫進資料 */
  guess: string | null;
  /** 推不出來、要問的選項。空的＝不用問 */
  ask: SelfChoice[];
  /** 還沒標到的行程（推不出來，或補的時候沒成功） */
  left: string[];
}
export interface SelfPlan extends Omit<SelfState, 'left'> { fill: { trip: string; member: string }[] }

/** 出現最多次的那個；第一名不只一個就當作不知道 */
function most(ids: string[]): string | null {
  const n = new Map<string, number>();
  for (const id of ids) n.set(id, (n.get(id) ?? 0) + 1);
  const [a, b] = [...n].sort((x, y) => y[1] - x[1]);
  return a && a[1] !== b?.[1] ? a[0] : null;
}
const nameOf = (m: { name: string }) => m.name.trim();
const only = <T>(L: T[]): T | undefined => L.length === 1 ? L[0] : undefined;

export function planSelf(trips: SelfTrip[], people: SelfPerson[], home: string | null): SelfPlan {
  const mine = new Set(people.map(p => p.id));
  const marked = (kind: 'trip' | 'statement') => trips.filter(t => t.kind === kind)
    .flatMap(t => t.trip_members.filter(m => m.id === t.owner_member_id));
  const inBook = (L: SelfMember[]) => L.flatMap(m => m.person_id && mine.has(m.person_id) ? [m.person_id] : []);
  const person = (home && mine.has(home) ? home : null) ?? most(inBook(marked('trip')));
  /* 帳單標的只能用猜的：以前的帳單一律標主卡人，家人的主卡會認錯 */
  const guess = person ?? most(inBook(marked('statement')));
  /* 舊行程的成員沒有連到通訊錄，只能認名字 */
  const names = new Set(person ? [] : marked('trip').map(nameOf)), name = names.size === 1 ? [...names][0] : null;
  const open = trips.filter(t => !t.owner_member_id && t.trip_members.length > 0);
  const fill: SelfPlan['fill'] = [], left: SelfTrip[] = [];
  for (const t of open) {
    const m = only(t.trip_members.filter(x => person ? x.person_id === person : name !== null && nameOf(x) === name));
    if (m) fill.push({ trip: t.id, member: m.id }); else left.push(t);
  }
  /* 知道我是誰、這趟卻沒有我（幫別人記的）：不用問 */
  const ask = new Map<string, SelfChoice>();
  if (!person && !name) for (const t of left) for (const m of t.trip_members) {
    if (t.trip_members.filter(x => nameOf(x) === nameOf(m)).length > 1) continue;   // 同一趟兩位同名，分不出來
    const c = ask.get(nameOf(m)) ?? { name: nameOf(m), emoji: m.emoji, members: [] };
    c.emoji ||= m.emoji; c.members.push({ trip: t.id, id: m.id, person: m.person_id }); ask.set(nameOf(m), c);
  }
  return { person, guess, fill, ask: [...ask.values()].sort((a, b) => b.members.length - a.members.length) };
}

async function load(): Promise<{ trips: SelfTrip[]; people: SelfPerson[]; home: string | null }> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('沒有登入身分');
  const uid = session.user.id;
  const [t, p, h] = await Promise.all([
    supabase.from('trips').select('id, kind, owner_member_id, trip_members!trip_members_trip_id_fkey(id, name, emoji, person_id)').eq('owner_id', uid),
    supabase.from('people').select('id, name').eq('owner_id', uid),
    supabase.from('household_members' as never).select('person_id').eq('user_id', uid),
  ]);
  if (t.error) throw t.error;
  if (p.error) throw p.error;
  if (h.error) throw h.error;
  return { trips: t.data as unknown as SelfTrip[], people: p.data as unknown as SelfPerson[],
    home: (h.data as unknown as { person_id: string | null }[])[0]?.person_id ?? null };
}

/** 只補空的，不改標過的 */
async function mark(fill: SelfPlan['fill']): Promise<number> {
  const got = await Promise.all(fill.map(async f => {
    const { data, error } = await supabase.from('trips').update({ owner_member_id: f.member }).eq('id', f.trip).is('owner_member_id', null).select('id');
    if (error) throw error;
    return (data ?? []).length;
  }));
  return got.reduce((a, b) => a + b, 0);
}
/* household：代購要跟誰收多少（my_proxy_dues）也看這一欄。
   第一次讀還在路上的要先取消：不取消的話 React Query 會沿用那一次，補標前算的空結果晚到，被當成最新的。
   等行程和代購重讀完才算補好，中間不會閃過「先選哪一位是你」 */
async function stale(qc: QueryClient) {
  for (const k of ['trips', 'household-elsewhere', 'trip-books', 'statements']) void qc.invalidateQueries({ queryKey: [k] });
  await Promise.all(['trip', 'household'].map(async k => { await qc.cancelQueries({ queryKey: [k] }); await qc.invalidateQueries({ queryKey: [k] }); }));
}

/** 我是通訊錄的誰，只查不寫 */
export async function fetchSelfPerson(): Promise<string | null> {
  const { trips, people, home } = await load();
  return planSelf(trips, people, home).person;
}

export function useSelf(enabled = true) {
  const qc = useQueryClient();
  return useQuery<SelfState>({
    queryKey: ['self'], enabled,
    queryFn: async () => {
      const { trips, people, home } = await load(), { fill, person, guess, ask } = planSelf(trips, people, home);
      /* 補不進去不擋畫面：下次打開再補 */
      let failed = false;
      if (fill.length) {
        const n = await mark(fill).catch(e => { console.error(e); failed = true; return 1; });   // 可能有幾趟已經補進去了，照樣重讀
        if (n) await stale(qc);
      }
      const done = new Set(failed ? [] : fill.map(f => f.trip));
      return { person, guess, ask, left: trips.filter(t => t.kind === 'trip' && !t.owner_member_id && !done.has(t.id)).map(t => t.id) };
    },
  });
}

/** 打開行程就把「哪一位是自己」補上：沒補的話，幫沒同行的人代購的錢不會出現在「要收回」。
    回傳要問的選項；空的＝不用問。知道我是誰、這趟卻對不到（舊成員沒連通訊錄、同名換了 emoji）也要問，
    只標這一趟：同名的不一定是同一個人，別趟由下一次 planSelf 推 */
export function useTripSelf(trip: TripWithMembers): SelfChoice[] {
  const need = trip.kind === 'trip' && !trip.owner_member_id && !isMate(trip), { data, isFetching } = useSelf(need);
  if (!need || !data || isFetching && !data.left.includes(trip.id)) return [];
  return trip.trip_members.map(m => ({ name: m.name, emoji: m.emoji ?? '', members: [{ trip: trip.id, id: m.id, person: m.person_id ?? null }] }));
}

/* 說過「都不是我」就不再問。行程一趟一趟記，不給 trip 的是日常那一次 */
const NONE = (trip?: string) => `tripay.self.none${trip ? `.${trip}` : ''}`;
export const saidNone = (trip?: string) => { try { return localStorage.getItem(NONE(trip)) !== null; } catch { return false; } };
export const sayNone = (trip?: string) => { try { localStorage.setItem(NONE(trip), '1'); } catch { /* 存不了就下次再問 */ } };

/** 使用者說「這一位是我」。有這個名字的每一趟都標上；舊成員順便連到通訊錄，日常才不會多出另一個自己 */
export async function answerSelf(c: SelfChoice, qc: QueryClient): Promise<void> {
  const { people } = await load(), p = only(people.filter(x => nameOf(x) === c.name));
  const loose = p ? c.members.filter(m => !m.person).map(m => m.id) : [];
  if (loose.length) {
    const { data, error } = await supabase.from('trip_members').update({ person_id: p!.id }).in('id', loose).is('person_id', null).select('id');
    if (error) throw error;
    if ((data ?? []).length !== loose.length) throw new Error('成員沒有全部連到通訊錄');
  }
  const n = await mark(c.members.map(m => ({ trip: m.trip, member: m.id })));
  void stale(qc);   // 已經存好了，重讀慢不可以算成存檔失敗
  await qc.invalidateQueries({ queryKey: ['self'] });
  if (!n) throw new Error('沒有標到任何一趟');
}
