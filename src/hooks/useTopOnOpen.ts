/* 網址沒換、但畫面整個換成另一頁（還沒算清楚、某人的帳、編輯卡片…）：打開從最上面看，回來回到原本看的地方。
   不管的話會沿用捲動位置，返回鍵和標題在畫面外。換網址的由 PageSlide 管。 */
import { useLayoutEffect, useRef } from 'react';

/** view：現在打開的是哪一頁；空的＝原本那一頁 */
export function useTopOnOpen(view: string | null) {
  const last = useRef(view), back = useRef(0);
  /* 要趁換掉之前讀：換完之後新的一頁比較短，位置已經被夾過了 */
  const y = view !== last.current ? window.scrollY : 0;
  useLayoutEffect(() => {
    const from = last.current;
    if (from === view) return;
    last.current = view;
    if (view && !from) back.current = y;
    window.scrollTo(0, view ? 0 : back.current);
  });
}
