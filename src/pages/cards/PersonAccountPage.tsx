/* 你這邊：讓持卡人自己看副卡。沒連上＝複製邀請連結；連上了＝看得到哪個帳號、可以解除。 */
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import ReadError from '@/components/shared/ReadError';
import { PersonAvatar } from '@/components/shared/PersonBits';
import { useToast } from '@/contexts/ToastContext';
import { usePeople } from '@/lib/cards';
import { guardedWrite, isOffline, MSG_READ_FAIL_LINK_T, MSG_SAVE_FAIL, MSG_SAVE_OFFLINE } from '@/lib/messages';
import { inviteUrl, newInvite, unlinkPerson, usePersonLink } from '@/lib/myCards';
import Bar from './Bar';

export default function PersonAccountPage() {
  const { id = '' } = useParams(), navigate = useNavigate(), qc = useQueryClient(), { toast } = useToast();
  const people = usePeople(), link = usePersonLink(id), [url, setUrl] = useState(''), [copied, setCopied] = useState(false), [cut, setCut] = useState(false);
  const onError = (e: unknown) => { console.error(e); toast(isOffline(e) ? MSG_SAVE_OFFLINE : MSG_SAVE_FAIL); };
  const copy = async (u: string) => { try { await navigator.clipboard.writeText(u); setCopied(true); } catch { setCopied(false); } };
  const invite = useMutation({ mutationFn: guardedWrite(async (): Promise<string> => { const c = await newInvite(id); if (!c) throw new Error('沒有拿到邀請代碼'); return inviteUrl(c); }), onSuccess: (u: string) => { setUrl(u); void copy(u); }, onError });
  const unlink = useMutation({ mutationFn: guardedWrite(() => unlinkPerson(id)), onSuccess: () => { setCut(true); setUrl(''); void qc.invalidateQueries({ queryKey: ['person-link', id] }); }, onError });

  const p = people.data?.find(x => x.id === id), wrap = (body: React.ReactNode, foot?: React.ReactNode) =>
    <div className="min-h-screen bg-bg flex flex-col"><Bar title={p ? `${p.name}的帳號` : '帳號'} onBack={() => navigate(-1)} /><main className="impmain">{body}</main>{foot && <div className="btnrow sticky">{foot}</div>}</div>;
  if (people.isError || link.isError) return wrap(<ReadError title={MSG_READ_FAIL_LINK_T} onRetry={() => { people.refetch(); link.refetch(); }} />);
  if (!p || !link.data) return wrap(<div className="spin"><i /></div>);
  const say = (t: string, s: string) => <><h1 className="txtitle">{t}</h1><p className="txsub">{s}</p></>;

  if (link.data.linked) return wrap(<>{say(`${p.name}已經連上了`, `${p.name}用這個帳號看自己的副卡。不是${p.name}的帳號，就解除連結，再重新傳一次。`)}
    <div className="fld"><div className="rowb"><PersonAvatar id={p.id} people={people.data ?? []} /><span className="mid"><span className="t">{p.name}</span><span className="s">{link.data.email}</span></span></div></div></>,
  <button className="btn gh" disabled={unlink.isPending} onClick={() => unlink.mutate()}>{unlink.isPending ? '解除中…' : '解除連結'}</button>);

  const line = (t: string, s: string) => <div className="rowb" key={t}><span className="mid"><span className="t">{t}</span><span className="s">{s}</span></span></div>;
  return wrap(<>{cut ? say('已經解除連結', `${p.name}現在看不到這張副卡了，你記的帳都還在。要重新連，再傳一次連結給${p.name}。`)
    : say(`把連結傳給${p.name}`, `${p.name}用自己的帳號登入後，就能看到自己的副卡每個月刷了什麼、整年刷了多少。`)}
    <div className="fld">{line(`${p.name}看得到`, `自己的副卡，還有你分給${p.name}的那幾筆`)}{line(`${p.name}看不到`, '你的正卡、別人的卡、其他人要還多少')}{line(`${p.name}不能改`, '記錯了要請你改')}</div>
    {url && <div className="fld"><p className="hint" role="status">{copied ? `複製好了，貼給${p.name}就可以。之前傳過的連結不能用了。` : '這支手機不讓我們複製。長按下面這行，自己複製。'}</p>
      <p className="inviteurl">{url}</p></div>}
    <p className="hint" style={{ padding: '0 14px' }}>連結 7 天內有效，只能連一個帳號</p></>,
  <button className="btn" disabled={invite.isPending} onClick={() => invite.mutate()}>{invite.isPending ? '準備中…' : url ? '換一條新的連結' : '複製邀請連結'}</button>);
}
