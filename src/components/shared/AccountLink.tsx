/* 讓另一個人用自己的帳號看帳：沒連上＝複製邀請連結；連上了＝看得到哪個帳號、可以解除。
   副卡和日常共用同一頁，差別只有文字和呼叫哪一組函式。 */
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useToast } from '@/contexts/ToastContext';
import { guardedWrite, isOffline, MSG_COPY_MANUAL, MSG_SAVE_FAIL, MSG_SAVE_OFFLINE } from '@/lib/messages';
import StickyFoot from '@/components/shared/StickyFoot';
import Bar from '@/pages/cards/Bar';

type Say = [title: string, text: string];
export default function AccountLink({ name, face, linked, email, say, onInvite, onUnlink, onBack }: {
  name: string; face: React.ReactNode; linked: boolean; email: string | null; onBack: () => void;
  say: { invite: Say; linked: Say; cut: Say; rules: Say[] };
  /** 回傳要傳出去的網址 */
  onInvite: () => Promise<string>; onUnlink: () => Promise<unknown>;
}) {
  const { toast } = useToast(), [url, setUrl] = useState(''), [copied, setCopied] = useState(false), [cut, setCut] = useState(false);
  const onError = (e: unknown) => { console.error(e); toast(isOffline(e) ? MSG_SAVE_OFFLINE : MSG_SAVE_FAIL); };
  const copy = async (u: string) => { try { await navigator.clipboard.writeText(u); setCopied(true); } catch { setCopied(false); } };
  const invite = useMutation({ mutationFn: guardedWrite(onInvite), onSuccess: (u: string) => { setUrl(u); void copy(u); }, onError });
  const unlink = useMutation({ mutationFn: guardedWrite(onUnlink), onSuccess: () => { setCut(true); setUrl(''); }, onError });

  const wrap = (body: React.ReactNode, foot: React.ReactNode, note?: React.ReactNode) =>
    <div className="min-h-screen bg-bg flex flex-col"><Bar title={`${name}的帳號`} onBack={onBack} /><main className="impmain">{body}</main><StickyFoot note={note}>{foot}</StickyFoot></div>;
  const head = ([t, s]: Say) => <><h1 className="txtitle">{t}</h1><p className="txsub">{s}</p></>;

  if (linked) return wrap(<>{head(say.linked)}
    <div className="fld"><div className="rowb">{face}<span className="mid"><span className="t">{name}</span><span className="s">{email}</span></span></div></div></>,
  <button className="btn gh" disabled={unlink.isPending} onClick={() => unlink.mutate()}>{unlink.isPending ? '解除中…' : '解除連結'}</button>);

  return wrap(<>{head(cut ? say.cut : say.invite)}
    <div className="fld">{say.rules.map(([t, s]) => <div className="rowb" key={t}><span className="mid"><span className="t">{t}</span><span className="s">{s}</span></span></div>)}</div>
    <p className="hint" style={{ padding: '0 14px' }}>連結 7 天內有效，只能連一個帳號</p></>,
  <button className="btn" disabled={invite.isPending} onClick={() => invite.mutate()}>{invite.isPending ? '準備中…' : url ? '換一條新的連結' : '複製邀請連結'}</button>,
  url && <><p className="hint" role="status">{copied ? `複製好了，貼給${name}就可以。之前傳過的連結不能用了。` : MSG_COPY_MANUAL}</p><p className="inviteurl">{url}</p></>);
}
