/* 代購打的名字存進通訊錄：不能因為早就有同名的人就整筆存不進去，也不能多出一位 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { QueryClient } from '@tanstack/react-query';
import type { FormState } from '@/components/ExpenseFormSheet';
import { settlePeople } from './proxyPeople';

const db = vi.hoisted(() => ({ people: [] as { id: string; name: string }[], added: [] as { id: string; name: string }[] }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: {
  auth: { getSession: async () => ({ data: { session: { user: { id: 'u1' } } } }) },
  from: () => ({ select: () => ({ eq: async () => ({ data: [...db.people], error: null }) }),
    upsert: async (L: { id: string; name: string }[]) => { db.added.push(...L); db.people.push(...L.filter(x => !db.people.some(p => p.id === x.id))); return { error: null }; } }),
} }));
const qc = { invalidateQueries: () => {} } as unknown as QueryClient;
const form = (L: { item: string; id: string; name: string; fresh?: boolean }[]) => ({ px: { on: true, rest: 'own',
  items: L.map(({ item, ...p }) => ({ id: item, by: null, amt: '', cash: false, who: { kind: 'person', emoji: '', ...p } })) } }) as unknown as FormState;
const ids = (f: FormState) => f.px!.items.map(i => (i.who as { id: string }).id);

beforeEach(() => { db.people = [{ id: 'hua', name: '小華' }]; db.added = []; });
describe('代購的人對到通訊錄', () => {
  it('打的名字通訊錄早就有：用那一位', async () => {
    expect(ids(await settlePeople(form([{ item: 'i', id: 'new', name: '小華', fresh: true }]), qc))).toEqual(['hua']);
    expect(db.added).toEqual([]);
  });
  it('新名字加一位，再送一次還是同一位', async () => {
    const f = form([{ item: 'i', id: 'new', name: '阿明', fresh: true }]);
    expect(ids(await settlePeople(f, qc))).toEqual(['new']);
    expect(ids(await settlePeople(f, qc))).toEqual(['new']);
    expect(db.people).toHaveLength(2);
  });
  it('平常選好的人不查也不動；要重新建的件，別人通訊錄的人改成我的一位', async () => {
    const f = form([{ item: 'kept', id: 'theirs', name: '阿土' }, { item: 'gone', id: 'theirs', name: '阿土' }]);
    expect(await settlePeople(f, qc)).toBe(f);
    const g = ids(await settlePeople(f, qc, new Set(['kept'])));
    expect(g[0]).toBe('theirs');
    expect(g[1]).not.toBe('theirs');
    expect(db.people.find(p => p.id === g[1])?.name).toBe('阿土');
  });
});
