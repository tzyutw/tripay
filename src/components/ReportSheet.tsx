/* 回報問題：一段話，其餘（哪一趟、哪個畫面、版本）自動附上。
 * 版面與文案照後台原型。用在讀不到資料的畫面、整頁壞掉的畫面；設定頁之後接同一顆。 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Icon } from '@/components/Icon';
import { useToast } from '@/contexts/ToastContext';
import { screenOf } from '@/lib/errorLog';
import { sendReport, REPORT_MAX } from '@/lib/report';
import { supabase } from '@/lib/supabaseClient';

export default function ReportSheet({ onClose }: { onClose: () => void }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const { screen, tripId } = screenOf(window.location.pathname);
  const trip = tripId ? qc.getQueryData<{ name?: string }>(['trip', tripId])?.name : undefined;

  /* 使用者剛按了「回報問題」，這裡聚焦是他要的；只在打開時做一次 */
  useEffect(() => {
    box.current?.focus();
    const old = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = old; };
  }, []);

  async function submit() {
    if (busy) return;
    if (!text.trim()) { setErr('寫一句發生什麼事'); box.current?.focus(); return; }
    setBusy(true);
    const r = await sendReport(text);
    setBusy(false);
    if (r === 'failed') { setErr('沒有送出去。這段話還在，等一下再按一次'); return; }
    toast(r === 'sent' ? '送出了，Rozi 會看到' : '先記在這支手機，連上網路就會送出');
    onClose();
  }

  return createPortal(
    <div className="fixed inset-0 z-[80] flex flex-col justify-end">
      <div className="absolute inset-0 bg-black/40 animate-fade-in" onClick={onClose} />
      <div className="relative bg-bg rounded-t-panel shadow-sheet max-h-[93%] flex flex-col animate-sheet-up"
           role="dialog" aria-modal="true" aria-label="回報問題">
        <div className="shd flex-shrink-0" style={{ paddingTop: 14 }}>
          <h3>回報問題</h3>
          <button className="ic2" aria-label="關閉" onClick={onClose}><Icon name="close" size={20} /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-[14px] pb-[calc(16px+var(--sab,0px))]">
          <textarea ref={box} className="reporttext" value={text} maxLength={REPORT_MAX}
                    aria-label="發生什麼事" placeholder="發生什麼事？"
                    onChange={e => { setText(e.target.value); setErr(''); }} />
          {err && <div className="note warn mt-2" role="alert"><Icon name="warn" size={14} />{err}</div>}
          <p className="hint" style={{ margin: '10px 0 12px', overflowWrap: 'anywhere' }}>
            Rozi 會看到這段話，還有你剛才停在哪一頁：{trip ? `「${trip}」的${screen}` : screen}。
          </p>
          <button className="btn" disabled={busy} onClick={() => { void submit(); }}>{busy ? '送出中…' : '送出'}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** 「回報問題」按鈕。**沒登入就不出現**——分享頁的訪客沒有身分，送不出去。 */
export function ReportButton({ className = 'btn qt' }: { className?: string }) {
  const [ok, setOk] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        if (live) setOk(data.session != null);
      } catch { /* 問不到就不顯示 */ }
    })();
    return () => { live = false; };
  }, []);
  if (!ok) return null;
  return (
    <>
      <button className={className} onClick={() => setOpen(true)}>回報問題</button>
      {open && <ReportSheet onClose={() => setOpen(false)} />}
    </>
  );
}
