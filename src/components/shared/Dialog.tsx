/* 置中的確認框。一律掛到 body：頁面進場的 transform 會讓 position:fixed 跑掉 */
import { useEffect } from 'react';
import { createPortal } from 'react-dom';

export default function Dialog({ title, sub, children, actions, onClose }: {
  title: string; sub?: string; children?: React.ReactNode; actions: React.ReactNode;
  /** 點旁邊的灰底。不給＝一定要選一個 */
  onClose?: () => void;
}) {
  /* 開著的時候底下不要跟著捲 */
  useEffect(() => {
    const old = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = old; };
  }, []);
  return createPortal(
    <div className="fixed inset-0 z-50">
      <div className="scrim" />
      <div className="dlgwrap" onClick={e => { if (e.target === e.currentTarget) onClose?.(); }}>
        <div className="dlg dlgfit" role="dialog" aria-modal="true" aria-label={title}>
          <p className="dlgt">{title}</p>
          {sub && <p className="dlgs">{sub}</p>}
          {children}
          <div className="dlgrow">{actions}</div>
        </div>
      </div>
    </div>, document.body);
}
