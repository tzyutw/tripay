import { describe, expect, it } from 'vitest';
import { draftScope, homeUrl, inView, isSolo, viewOf, type Draft } from './ledger';
import type { HEntry } from './types';

const e = (id: string, kind: 'in' | 'out', scope: 'home' | 'personal') => ({ id, kind, payer_member_id: 'me', split_mode: 'self', household_shares: [{ member_id: 'me', scope }] }) as unknown as HEntry;
const d = (x: Partial<Draft>) => ({ kind: 'out', payer: 'me', mode: 'self', scope: 'personal', scopeSet: false, ...x }) as Draft;

describe('日常首頁的第二層切換', () => {
  const L = [e('a', 'out', 'home'), e('b', 'out', 'personal'), e('c', 'in', 'personal')];
  const ids = (v: 'all' | 'home' | 'personal') => inView(L, 'me', v).map(x => x.id);

  it('收入只在「全部」', () => {
    expect(ids('all')).toEqual(['a', 'b', 'c']);
    expect(ids('home')).toEqual(['a']);
    expect(ids('personal')).toEqual(['b']);
  });
  it('網址帶著看哪一邊和哪個月；亂寫的當全部', () => {
    expect(homeUrl('2026-12', '2026-12-25', 'all')).toBe('/daily');
    expect(homeUrl('2026-11', '2026-12-25', 'personal')).toBe('/daily?m=2026-11&f=personal');
    expect(homeUrl('2026-12', '2026-12-25', 'home', '/daily/new')).toBe('/daily/new?f=home');
    expect(viewOf('x')).toBe('all');
    expect(viewOf(null)).toBe('all');
  });
  it('沒點過家用個人：跟家人有關就是家用，不然照類別；點過就照點的', () => {
    expect(draftScope(d({}), 'me', 'personal')).toBe('personal');
    expect(draftScope(d({ mode: 'split' }), 'me', 'personal')).toBe('home');
    expect(draftScope(d({ payer: 'mei', mode: 'lend' }), 'me', 'personal')).toBe('home');
    expect(draftScope(d({ mode: 'split', scopeSet: true }), 'me', 'home')).toBe('personal');
    expect(draftScope(d({ kind: 'in' }), 'me', 'personal')).toBe('personal');
    expect(isSolo(d({ payer: 'mei' }), 'me')).toBe(false);
  });
});

describe('舊一點的手機', () => {
  it('沒有 URLSearchParams.size 也要帶得到月份和頁籤', () => {
    const p = URLSearchParams.prototype, old = Object.getOwnPropertyDescriptor(p, 'size')!;
    Reflect.deleteProperty(p, 'size');
    try { expect(homeUrl('2026-11', '2026-12-25', 'home')).toBe('/daily?m=2026-11&f=home'); }
    finally { Object.defineProperty(p, 'size', old); }
  });
});
