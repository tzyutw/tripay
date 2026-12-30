/* 哪一位是自己：推得出來就不問，推不出來才問 */
import { describe, expect, it } from 'vitest';
import { planSelf, type SelfTrip } from './self';

const P = [{ id: 'p-r', name: 'Rozi' }, { id: 'p-m', name: '小美' }];
const trip = (id: string, own: number | null, who: [string, string | null][], kind = 'trip'): SelfTrip => ({
  id, kind, owner_member_id: own === null ? null : `${id}${own}`, trip_members: who.map(([name, person_id], i) => ({ id: `${id}${i}`, name, emoji: '', person_id })) });

describe('planSelf', () => {
  it('別趟標過、通訊錄對得到：空的那幾趟直接補，不問', () => {
    const r = planSelf([trip('a', 1, [['小美', 'p-m'], ['Rozi', 'p-r']]), trip('b', null, [['Rozi', 'p-r'], ['小美', 'p-m']]), trip('c', null, [['路人', null], ['小美', 'p-m'], ['Rozi', 'p-r']])], P, null);
    expect(r).toEqual({ person: 'p-r', guess: 'p-r', fill: [{ trip: 'b', member: 'b0' }, { trip: 'c', member: 'c2' }], ask: [] });
  });
  it('第一位不是自己也不會猜成自己；已經標好的不動', () => {
    const r = planSelf([trip('a', 1, [['小美', 'p-m'], ['Rozi', 'p-r']]), trip('b', null, [['小美', 'p-m'], ['阿姨', null]])], P, null);
    expect(r.fill).toEqual([]); expect(r.ask).toEqual([]);
  });
  it('一趟都沒標過：列出名字來問，出現最多趟的在前面', () => {
    const r = planSelf([trip('a', null, [['小美', null], ['阿德', null]]), trip('b', null, [['阿德', null]])], [], null);
    expect(r.fill).toEqual([]); expect(r.ask.map(c => [c.name, c.members.length])).toEqual([['阿德', 2], ['小美', 1]]);
  });
  it('答過之後（舊成員沒連通訊錄）：下一趟照名字補，不再問', () => {
    const r = planSelf([trip('a', 1, [['小美', null], ['阿德', null]]), trip('b', null, [['阿德', 'p-new'], ['小美', null]])], [{ id: 'p-new', name: '阿德' }], null);
    expect(r).toEqual({ person: null, guess: null, fill: [{ trip: 'b', member: 'b0' }], ask: [] });
  });
  it('標過的是兩個不同的人、次數一樣：不猜，用問的', () => {
    const r = planSelf([trip('a', 0, [['Rozi', 'p-r']]), trip('b', 0, [['小美', 'p-m']]), trip('c', null, [['Rozi', 'p-r'], ['小美', 'p-m']])], P, null);
    expect([r.person, r.fill.length, r.ask.length]).toEqual([null, 0, 2]);
  });
  it('日常已經知道是誰，以日常為準；日常連的是別人的通訊錄就不採用', () => {
    const T = [trip('c', null, [['Rozi', 'p-r'], ['小美', 'p-m']])];
    expect(planSelf(T, P, 'p-r').fill).toEqual([{ trip: 'c', member: 'c0' }]);
    expect(planSelf(T, P, 'someone-else').fill).toEqual([]);
  });
  it('以前的帳單一律標主卡人：不拿來猜自己是誰，用問的', () => {
    const r = planSelf([trip('s', 0, [['小美', 'p-m'], ['Rozi', 'p-r']], 'statement'), trip('b', null, [['Rozi', 'p-r'], ['小美', 'p-m']])], P, null);
    expect([r.person, r.fill, r.ask.map(c => c.name)]).toEqual([null, [], ['Rozi', '小美']]);
  });
  it('家人主卡的帳單、同一趟兩位同名：都不亂標', () => {
    expect(planSelf([trip('a', 0, [['Rozi', 'p-r']]), trip('s', null, [['小明', null], ['小美', 'p-m']], 'statement')], P, null).fill).toEqual([]);
    expect(planSelf([trip('a', null, [['小明', null], ['小明', null]])], [], null).ask).toEqual([]);
  });
});
