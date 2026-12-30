/* 救回之前問一次。旅遊、副卡、日常共用 */
import { createPortal } from 'react-dom';
import { useToast } from '@/contexts/ToastContext';
import { useRestore, type Gone } from './data';

export function AskRestore({ what, title, body, warn, onClose }: { what: Gone; title: string; body: string; warn: string[]; onClose: () => void }) {
  const restore = useRestore();
  const { toast } = useToast();
  const go = () => restore.mutate(what, {
    onSuccess: n => { toast(n === 1 ? '救回來了' : '這筆已經在帳裡了'); onClose(); },
    onError: () => toast('沒有救回來，等一下再按一次'),
  });
  return createPortal(
    <>
      <div className="scrim" onClick={onClose} />
      <div className="dlgwrap">
        <div className="dlg" role="dialog" aria-modal="true" aria-label="救回來" style={{ overflowWrap: 'anywhere', width: 'min(394px, calc(100% - 36px))' }}>
          <p className="dlgt">救回「{title}」？</p>
          <p className="dlgs">{body}</p>
          {warn.map(w => <p key={w} className="dlgs" style={{ color: 'var(--out)' }}>{w}</p>)}
          <div className="dlgrow">
            <button className="btn qt" onClick={onClose}>取消</button>
            <button className="btn" disabled={restore.isPending} onClick={go}>救回來</button>
          </div>
        </div>
      </div>
    </>,
    document.body,
  );
}
