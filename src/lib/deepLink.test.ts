import { afterEach, expect, it } from 'vitest';
import { linkTo, openLinkedPage } from './deepLink';

const BETA = '/tripay/beta/', PROD = '/tripay/', at = () => window.location.pathname + window.location.search;
const go = (url: string) => window.history.replaceState(null, '', url);
afterEach(() => go('/'));

it('正式版的連結長相不變', () => {
  expect(linkTo('share/t1', '', PROD)).toBe(`${window.location.origin}/tripay/share/t1`);
  expect(linkTo('card-invite/abc', 'openExternalBrowser=1', PROD)).toBe(`${window.location.origin}/tripay/card-invite/abc?openExternalBrowser=1`);
});

it.each(['share/8f2c-11', 'card-invite/abc123', 'daily-invite/abc123', 'join/abc-123_x'])('測試版的連結開的是首頁，打開後到得了 %s', path => {
  const u = new URL(linkTo(path, 'openExternalBrowser=1', BETA));
  expect(u.pathname).toBe(BETA);
  expect(u.searchParams.get('openExternalBrowser')).toBe('1');   // LINE 要在最外層看到
  go(u.pathname + u.search);
  openLinkedPage(BETA);
  expect(at()).toBe(`${BETA}${path}?openExternalBrowser=1`);
});

it.each(['//evil.test/x', 'https://evil.test', 'trips/t1/delete', '../admin', 'share/a/b', 'share/'])('不認得的 %s 不理', to => {
  const url = `${BETA}?to=${encodeURIComponent(to)}`;
  go(url); openLinkedPage(BETA);
  expect(at()).toBe(url);
});
