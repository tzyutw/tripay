/* 日常的底部面板與置中對話框。一律掛到 body（頁面進場動畫會讓 fixed 定位錯亂），開著時底層不捲。 */
import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '@/components/Icon';

function useBodyLock() {
  useEffect(() => {
    const old = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = old; };
  }, []);
}

export function BottomSheet({ title, label, onClose, onScrim, footer, children }: {
  title?: string; label: string; onClose?: () => void; onScrim?: () => void; footer: ReactNode; children: ReactNode;
}) {
  useBodyLock();
  return createPortal(
    <div className="hh hhsheet" role="dialog" aria-modal="true" aria-label={label}>
      <div className="veil animate-fade-in" onClick={onScrim} />
      <div className="panel animate-sheet-up">
        {title && (
          <div className="shd"><h3>{title}</h3>
            {onClose && <button className="ic2" aria-label="關閉" onClick={onClose}><Icon name="close" size={20} /></button>}
          </div>
        )}
        <div className="panelbody">{children}</div>
        <div className="btnrow">{footer}</div>
      </div>
    </div>, document.body);
}

export function Dialog({ label, children }: { label: string; children: ReactNode }) {
  useBodyLock();
  return createPortal(
    <div className="hh hhdlg" role="dialog" aria-modal="true" aria-label={label}>
      <div className="veil animate-fade-in" />
      <div className="dlg">{children}</div>
    </div>, document.body);
}
