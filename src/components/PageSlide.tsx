/* 換頁：滑進來的動畫，並從最上面開始看。
   整份文件在捲，換頁不會自己歸零：上一頁捲過，下一頁的返回鍵和標題就在畫面外（2026-12-30 真手機測到）。 */
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';

/* 這幾個是蓋在行程頁上的面板，底下還是同一頁，不要跳 */
const under = (p: string) => p.replace(/^(\/trips\/[^/]+)\/(edit|share|copy|delete)$/, '$1');

export default function PageSlide({ children }: { children: ReactNode }) {
  const { pathname } = useLocation(), how = useNavigationType(), last = useRef(pathname);
  useLayoutEffect(() => {
    const from = last.current;
    last.current = pathname;
    /* 按返回鍵的，瀏覽器會自己回到原本看的地方 */
    if (how !== 'POP' && under(from) !== under(pathname)) window.scrollTo(0, 0);
  }, [pathname, how]);
  return <div key={pathname} className="animate-slide-in">{children}</div>;
}
