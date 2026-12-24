import { useEffect, useState } from 'react';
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
