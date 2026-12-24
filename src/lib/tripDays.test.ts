import { describe, it, expect } from 'vitest';
import { localToday, tripDays } from './tripDays';

describe('tripDays', () => {
  it('頭尾都算進去，跨月不會少一天', () => {
    expect(tripDays('2026-02-27', '2026-03-02')).toEqual(['2026-02-27', '2026-02-28', '2026-03-01', '2026-03-02']);
  });
  it('沒有回程日＝當天來回；回程日比出發日早也只算一天', () => {
    expect(tripDays('2026-03-14', null)).toEqual(['2026-03-14']);
    expect(tripDays('2026-03-14', '2026-03-01')).toEqual(['2026-03-14']);
  });
  it('沒有出發日回空陣列', () => { expect(tripDays('')).toEqual([]); });
});

it('localToday 用手機當地日期，不是 UTC', () => {
  expect(localToday(new Date(2026, 0, 5, 0, 30))).toBe('2026-01-05');
});
