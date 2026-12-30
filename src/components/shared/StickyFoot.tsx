/* 貼在畫面下緣的按鈕，連同按了之後要說的那句話。
   那句話放在按鈕外面的話，內容比畫面長時會被按鈕蓋住，看起來像按了沒反應（2026-12-30 真手機測到）。 */
import type { ReactNode } from 'react';

export default function StickyFoot({ note, col, children }: { note?: ReactNode; /** 按鈕上下排 */ col?: boolean; children: ReactNode }) {
  return <div className="stickyfoot">{note}<div className={`btnrow${col ? ' col' : ''}`}>{children}</div></div>;
}
