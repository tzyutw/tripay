/* 換頁從最上面開始；按返回鍵的、蓋在行程頁上的面板不動 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { MemoryRouter, useNavigate, type NavigateFunction } from 'react-router-dom';
import PageSlide from './PageSlide';

let go: NavigateFunction;
const Page = () => { go = useNavigate(); return null; };
const to = vi.fn();
beforeEach(() => { to.mockClear(); vi.stubGlobal('scrollTo', to); render(<MemoryRouter initialEntries={['/trips/a']}><Page /><PageSlide><p /></PageSlide></MemoryRouter>); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('一打開不動；往前換頁回到最上面', () => { expect(to).not.toHaveBeenCalled(); act(() => { void go('/trips/a/more'); }); expect(to.mock.calls).toEqual([[0, 0]]); });
it('返回：交給瀏覽器回到原本的位置', () => { act(() => { void go('/trips/a/more'); }); to.mockClear(); act(() => { void go(-1); }); expect(to).not.toHaveBeenCalled(); });
it('打開、關掉行程頁上的面板：底下不跳', () => { act(() => { void go('/trips/a/edit'); }); act(() => { void go('/trips/a'); }); expect(to).not.toHaveBeenCalled(); });
it('從一趟的面板跳到別趟：回到最上面', () => { act(() => { void go('/trips/a/copy'); }); act(() => { void go('/trips/b'); }); expect(to.mock.calls).toEqual([[0, 0]]); });
