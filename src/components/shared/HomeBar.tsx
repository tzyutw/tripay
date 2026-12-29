/* 三個主功能首頁共用的頂部列：左上角選單＋現在在哪一個。
   設定只有選單裡這一個入口。 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Icon } from '@/components/Icon';
import { HOMES, homeOf, rememberHome, type Home } from '@/lib/home';

function HomeMenu({ value, onClose }: { value: Home; onClose: () => void }) {
  const navigate = useNavigate(), box = useRef<HTMLElement>(null);
  useEffect(() => {
    const old = document.body.style.overflow, from = document.activeElement as HTMLElement | null;
    document.body.style.overflow = 'hidden';
    box.current?.focus();
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    addEventListener('keydown', esc);
    return () => { document.body.style.overflow = old; removeEventListener('keydown', esc); from?.focus?.(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const go = (id: Home) => { onClose(); rememberHome(id); if (id !== value) navigate(homeOf(id).path, { replace: true }); };
  return createPortal(
    <div className="homemenu fixed inset-0">
      <div className="scrim animate-fade-in" onClick={onClose} />
      <nav className="drawer" ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label="選單">
        <div className="dhd"><span>Tripay</span><button className="ic2" aria-label="關閉" onClick={onClose}><Icon name="close" size={20} /></button></div>
        {HOMES.map(h => (
          <button key={h.id} className={`ditem${h.id === value ? ' on' : ''}`} aria-current={h.id === value ? 'page' : undefined} onClick={() => go(h.id)}>
            <span className="t">{h.name}</span><span className="s">{h.desc}</span>
          </button>))}
        <div className="dline" />
        <button className="ditem one" onClick={() => { onClose(); navigate('/settings'); }}><Icon name="settings" size={20} /><span className="t">設定</span></button>
      </nav>
    </div>, document.body);
}

export default function HomeBar({ value }: { value: Home }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="topbarwrap flex-shrink-0">
      <div className="topbar homebar">
        <button className="ic2 text-md" aria-label="選單" aria-expanded={open} onClick={() => setOpen(true)}><Icon name="menu" size={20} /></button>
        <h1 className="where">{homeOf(value).name}</h1>
      </div>
      {open && <HomeMenu value={value} onClose={() => setOpen(false)} />}
    </div>
  );
}
