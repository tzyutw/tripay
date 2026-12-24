import { describe, it, expect } from 'vitest';
import { placeOf } from './places';

const name = (n: string, currency?: string) => placeOf({ name: n, currency })?.name;

describe('placeOf：從行程名猜目的地', () => {
  it('行程名裡有地名就用地名，寫法不同也認得', () => {
    expect(name('2026 濟州島四寶團', 'KRW')).toBe('濟州島');
    expect(name('Tokyo 五天四夜')).toBe('東京');
    expect(name('臺南吃吃喝喝')).toBe('台南');
  });
  it('兩個地名都在，用最先出現的', () => {
    expect(name('福岡和東京')).toBe('福岡');
    expect(name('東京和福岡')).toBe('東京');
  });
  it('沒有地名退回國名，再退回當地幣別', () => {
    expect(name('日本慢慢玩', 'KRW')).toBe('日本');
    expect(name('四寶團', 'KRW')).toBe('韓國');
  });
  it('都認不出來就不猜', () => {
    expect(placeOf({ name: '四寶團', currency: 'TRY' })).toBeNull();
    expect(placeOf({ name: null, currency: null })).toBeNull();
  });
});
