import { describe, it, expect, vi, afterEach } from 'vitest';
import { render as rtlRender, fireEvent, screen } from '@testing-library/react';
import RouteStrip from './RouteStrip';
import DayPick from './DayPick';
import { digitsEm } from '../ExpenseFormSheet';

afterEach(() => vi.useRealTimers());
const at = (iso: string) => { vi.useFakeTimers(); vi.setSystemTime(new Date(iso)); };
const dots = (c: HTMLElement) => [...c.querySelectorAll('.ln i')].map(x => x.className);

describe('RouteStrip', () => {
  const trip = { start: '2026-03-14', end: '2026-03-18' };
  it('旅途中：走過實心、今天標出來、之後空心', () => {
    at('2026-03-16T12:00:00');
    const { container } = rtlRender(<RouteStrip {...trip} status="active" />);
    expect(dots(container)).toEqual(['on', 'on', 'now', '', '']);
    expect(container.textContent).toBe('3/143/15今天3/173/18');
  });
  it('還沒出發全部空心，去完全部實心', () => {
    at('2026-03-01T12:00:00');
    expect(dots(rtlRender(<RouteStrip {...trip} status="planned" />).container)).toEqual(['', '', '', '', '']);
    at('2026-04-01T12:00:00');
    expect(dots(rtlRender(<RouteStrip {...trip} status="active" />).container)).toEqual(Array(5).fill('on'));
  });
  it('當天來回只有一站；四十天的行程不會畫四十個點', () => {
    at('2026-04-01T12:00:00');
    expect(dots(rtlRender(<RouteStrip start="2026-03-14" end={null} status="active" />).container)).toHaveLength(1);
    expect(dots(rtlRender(<RouteStrip start="2026-02-01" end="2026-03-12" status="active" />).container)).toHaveLength(2);
  });
});

it('DayPick：點哪一天就回那一天，選到的有 aria-pressed', () => {
  const pick = vi.fn();
  rtlRender(<DayPick start="2026-03-14" end="2026-03-16" value="2026-03-15" onPick={pick} />);
  expect(screen.getAllByRole('button').map(b => b.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false']);
  fireEvent.click(screen.getByRole('button', { name: '第 3 天 3/16' }));
  expect(pick).toHaveBeenCalledWith('2026-03-16');
});

it('digitsEm：數字越長值越大，逗號比數字窄', () => {
  expect(digitsEm('')).toBe(1);
  expect(digitsEm('1,280')).toBeCloseTo(4 * .68 + .29, 2);
  expect(digitsEm('128,000,000')).toBeGreaterThan(digitsEm('1,280,000'));
});
