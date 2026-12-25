/* 整頁壞掉時接住：以前是一片白，後台也不知道。
 * 現在記一筆錯誤、給人看得懂的畫面與下一步。只能用 class 寫（React 的規定）。 */
import { Component, type ReactNode } from 'react';
import { logCrash } from '@/lib/errorLog';
import { ReportButton } from '@/components/ReportSheet';

export default class ErrorBoundary extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false };

  static getDerivedStateFromError() { return { broken: true }; }

  componentDidCatch(e: unknown) { logCrash('整頁壞掉', e); }

  render() {
    if (!this.state.broken) return this.props.children;
    return (
      <div className="min-h-screen bg-bg flex flex-col justify-center px-6 text-center" data-crash>
        <p className="text-strong font-semibold">這一頁打不開</p>
        <p className="text-sub text-gr mt-[5px]">存好的帳都還在，重新整理通常就會好。</p>
        <div className="mt-5 flex flex-col gap-[10px]">
          <button className="btn" onClick={() => window.location.reload()}>重新整理</button>
          {/* 整個重新載入，不走 router——壞掉的可能就是 router 裡面那棵樹 */}
          <button className="btn gh" onClick={() => window.location.assign(import.meta.env.BASE_URL)}>回到行程列表</button>
          <ReportButton />
        </div>
      </div>
    );
  }
}
