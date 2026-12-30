import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { localToday } from '@/lib/tripDays';

/** 從 LINE 的連結直接開到裡面那一頁時，沒有上一頁可以回，就去指定的那一頁 */
export function useBack(to: string) {
  const navigate = useNavigate(), { key } = useLocation();
  /* idx 是 React Router 記的第幾頁；換月份這種原地取代之後 key 會變，idx 不會 */
  const idx = (window.history.state as { idx?: number } | null)?.idx;
  return () => ((idx != null ? idx === 0 : key === 'default') ? navigate(to, { replace: true }) : navigate(-1));
}

/** 今天。App 一直開著跨到隔天，回到畫面時要跟著換，不然會記到昨天那個月 */
export function useToday(): string {
  const [today, setToday] = useState(localToday);
  useEffect(() => {
    const on = () => setToday(localToday()), t = window.setInterval(on, 60_000);
    document.addEventListener('visibilitychange', on); window.addEventListener('focus', on);
    return () => { window.clearInterval(t); document.removeEventListener('visibilitychange', on); window.removeEventListener('focus', on); };
  }, []);
  return today;
}

/** 別處的帳最多等這麼久；再久就不問、直接存，不能因為比對而記不了帳 */
const READ_MS = 4_000;

/** 按了「記下來」，別處的帳還在讀：先等它讀完再比是不是同一筆。
    回傳 [正在等, 開始等]。等的時候畫面要鎖住（inert），內容不會變，go 拿到的就是按下去那一刻的內容；
    用手機的返回離開時沒有地方問了：馬上照存，不能看到「存檔中」卻沒記到。這時 go 會收到 true */
export function useAfterRead(reading: boolean, go: (gone: boolean) => void): [boolean, () => void] {
  const [since, setSince] = useState(0), run = useRef(go), on = useRef(false);
  run.current = go;
  useEffect(() => {
    if (!since) return;
    const done = () => { on.current = false; setSince(0); run.current(false); };
    if (!reading) { done(); return; }
    const t = setTimeout(done, Math.max(0, since + READ_MS - Date.now()));
    return () => clearTimeout(t);
  }, [since, reading]);
  useEffect(() => () => { if (on.current) { on.current = false; run.current(true); } }, []);
  return [since > 0, () => { on.current = true; setSince(Date.now()); }];
}

/** React 18 不認得 inert，自己掛上去 */
export const useInert = <T extends HTMLElement>(on: boolean) => {
  const ref = useRef<T>(null);
  useLayoutEffect(() => { ref.current?.toggleAttribute('inert', on); }, [on]);
  return ref;
};
