import { describe, it, expect } from 'vitest';
import { dateRange } from './format';

describe('dateRange', () => {
  it('同一年只寫一個年份', () => expect(dateRange('2026-03-14', '2026-03-18')).toBe('3/14 – 3/18 · 2026'));
  it('跨年兩個年份都寫', () => expect(dateRange('2026-12-16', '2027-01-15')).toBe('12/16 – 1/15 · 2026–2027'));
  it('沒有回程日', () => { expect(dateRange('2026-03-14')).toBe('3/14 · 2026（單日）'); expect(dateRange('2026-03-14', null)).toBe('3/14 · 2026（單日）'); });
});
