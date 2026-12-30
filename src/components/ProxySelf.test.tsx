/* 沒標「哪一位是自己」時，代購的錢不可以無聲消失。由審查實跑出來的情形改寫（2026-12-30） */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ToastProvider } from '@/contexts/ToastContext';
import OwedPage from '@/pages/owed/OwedPage';
import { ProxyDues } from './ProxyNotes';

interface M { id: string; name: string; emoji: string; person_id: string | null }
interface T { id: string; name: string; kind: string; owner_member_id: string | null; real: string; trip_members: M[] }
const db = vi.hoisted(() => ({ trips: [] as unknown[], people: [] as unknown[], marks: [] as string[], rpcMs: 0, markErr: false, selfErr: false }));
const L = () => db.trips as T[], wait = (n: number) => new Promise(r => setTimeout(r, n));
vi.mock('@/lib/supabaseClient', () => ({ supabase: {
  auth: { getSession: async () => ({ data: { session: { user: { id: 'u1' } } }, error: null }) },
  /* 送出的當下就決定看到什麼，慢慢才回來 */
  rpc: async (fn: string) => {
    const data = fn !== 'my_proxy_dues' ? null : L().filter(t => t.owner_member_id === t.real).map(t => ({ trip_id: t.id, trip: 'x', title: 'x', date: '2026-12-01', name: '阿明', emoji: '', member_id: null, expense_id: t.id, got: 0, person_id: 'p', left: 630 }));
    await wait(db.rpcMs); return { error: null, data };
  },
  from: (table: string) => {
    let ids: string[] = [], px = '';
    const rows = () => table === 'trips' ? structuredClone(db.trips) : table === 'people' ? db.people : table === 'expenses' && px.includes('trip_id, trips!') ? L().filter(t => ids.includes(t.id)).map(t => ({ trip_id: t.id, trips: { name: t.name } })) : [];
    const res = async () => table === 'trips' && db.selfErr ? { data: null, error: new Error('讀不到') } : { data: rows(), error: null };
    const chain: Record<string, unknown> = { then: (a: never, b: never) => res().then(a, b), in: (_: string, v: string[]) => { ids = v; return chain; } };
    for (const k of ['eq', 'is', 'not', 'order']) chain[k] = () => chain;
    return { select: (q: string) => { px = q; return chain; }, update: (v: { owner_member_id: string }) => ({ eq: (_: string, id: string) => ({ is: () => ({ select: async () => {
      await wait(20); if (db.markErr) return { data: null, error: new Error('存不進去') };
      const t = L().find(x => x.id === id && !x.owner_member_id); if (t) { t.owner_member_id = v.owner_member_id; db.marks.push(id); }
      return { data: t ? [{ id }] : [], error: null };
    } }) }) }) };
  },
} }));
const trip = (id: string, own: string | null, real: string, who: [string, string, string | null][]): T =>
  ({ id, name: `ZZ${id}`, kind: 'trip', owner_member_id: own, real, trip_members: who.map(([i, name, person_id]) => ({ id: i, name, emoji: '', person_id })) });
let PX: never; const px = [{ id: 'e1', expense_proxy_items: [{ outside: true, cash: false, expense_proxy_names: { name: '阿明' } }] }] as never;
const client = () => new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: false } } });
/* 跟真的行程頁一樣：行程自己也是查來的，補標之後會重讀 */
function Trip() {
  const { data } = useQuery({ queryKey: ['trip', 'new'], queryFn: async () => structuredClone(L().find(t => t.id === 'new')!) });
  return data ? <ProxyDues trip={data as never} expenses={PX} /> : null;
}
const show = (at: string, qc = client()) => render(<QueryClientProvider client={qc}><ToastProvider><MemoryRouter initialEntries={[at]}>
  <Routes><Route path="/trip" element={<Trip />} /><Route path="/owed/*" element={<OwedPage />} /></Routes></MemoryRouter></ToastProvider></QueryClientProvider>);
const seen = () => document.body.textContent!.replace(/\s/g, '');
beforeEach(() => {
  localStorage.clear(); PX = px;
  Object.assign(db, { marks: [], rpcMs: 0, markErr: false, selfErr: false, people: [{ id: 'p-r', name: 'Rozi' }],
    trips: [trip('old', 'o1', '不算', [['o1', 'Rozi', 'p-r']]), trip('new', null, 'n1', [['n1', 'Rozi', 'p-r'], ['n2', '小美', null]])] });
});
afterEach(cleanup);

describe('行程頁', () => {
  it('查金額比補標慢：補完會重查，不會停在補標前的空結果，中間也不閃過要先選', async () => {
    db.rpcMs = 100; show('/trip'); const flash: string[] = [];
    for (let i = 0; i < 30; i++) { await wait(15); if (seen().includes('先選')) flash.push(seen()); }
    await waitFor(() => expect(seen()).toContain('$630')); expect(flash).toEqual([]);
  });
  it.each([['舊成員沒連到通訊錄', null], ['連到通訊錄另一位同名的', 'p-r2']])('%s：不自己猜，問；選了只標這一趟', async (_, person) => {
    db.people.push({ id: 'p-r2', name: 'Rozi' }); L()[1].trip_members[0].person_id = person;
    L().push(trip('other', null, 'x', [['x', 'Rozi', 'p-r2']]));
    show('/trip'); fireEvent.click(await screen.findByText('代購・先選哪一位是你'));
    expect(db.marks).toEqual([]); fireEvent.click(screen.getByText('Rozi'));
    await waitFor(() => expect(seen()).toContain('$630')); expect(L()[1].owner_member_id).toBe('n1'); expect(db.marks[0]).toBe('new');
  });
  it('都不是我：不標，這趟之後不再問', async () => {
    db.trips = [L()[1]]; show('/trip'); fireEvent.click(await screen.findByText('代購・先選哪一位是你')); fireEvent.click(screen.getByText('都不是我'));
    await waitFor(() => expect(seen()).toBe('')); cleanup(); show('/trip'); await wait(80); expect(seen()).toBe(''); expect(db.marks).toEqual([]);
    cleanup(); show('/owed'); await waitFor(() => expect(seen()).toContain('都結清了'));
  });
  it('沒有要跟沒同行的人收的代購：不問', async () => {
    db.trips = [L()[1]]; PX = [{ id: 'e1', expense_proxy_items: [{ outside: true, cash: true, expense_proxy_names: { name: '阿明' } }] }] as never; show('/trip'); await wait(80); expect(seen()).toBe('');
  });
  it('補標存不進去：還是問，不會什麼都不說', async () => { db.markErr = true; show('/trip'); await screen.findByText('代購・先選哪一位是你'); });
});

describe('還沒結的帳', () => {
  it('推得出來：補標之後才列，金額有算進來', async () => { db.rpcMs = 60; show('/owed'); await waitFor(() => expect(seen()).toContain('$630')); expect(seen()).not.toContain('先選'); });
  it('舊快取還在：補標期間不說都結清了，之後有金額', async () => {
    db.rpcMs = 60; const qc = client(); qc.setQueryData(['self'], { person: 'p-r', guess: null, ask: [], left: [] }, { updatedAt: Date.now() - 60_000 });
    show('/owed', qc); const said: string[] = [];
    for (let i = 0; i < 20; i++) { await wait(10); if (seen().includes('都結清了')) said.push(seen()); }
    await waitFor(() => expect(seen()).toContain('$630')); expect(said).toEqual([]);
  });
  it.each<[string, () => void]>([
    ['補標存不進去', () => { db.markErr = true; }],
    ['推不出來', () => { db.trips = [L()[1]]; }],
    ['知道是誰，這趟卻對不到', () => { L()[1].trip_members[0].person_id = null; }],
  ])('%s：說哪一趟要先選，不說都結清了', async (_, set) => { set(); show('/owed'); await waitFor(() => expect(seen()).toContain('ZZnew・先選哪一位是你')); expect(seen()).not.toContain('都結清了'); });
  it('讀不到自己是誰：說讀不到，不說都結清了', async () => { db.selfErr = true; show('/owed'); await screen.findByText('代購的帳現在讀不到'); expect(seen()).not.toContain('都結清了'); });
});
