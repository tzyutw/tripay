/* 持卡人點開邀請連結。登入前只看得到是誰邀的；登入後問「你是小美嗎？」，按了才連上。
   按下去之前，畫面和伺服器回來的資料都沒有金額和店名。 */
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Avatar from '@/components/shared/Avatar';
import ReadError from '@/components/shared/ReadError';
import { useToast } from '@/contexts/ToastContext';
import { supabase } from '@/lib/supabaseClient';
import { guardedWrite, isOffline, MSG_READ_FAIL_INVITE_T, MSG_SAVE_FAIL, MSG_SAVE_OFFLINE } from '@/lib/messages';
import { acceptInvite, forgetInvite, inviteUrl, peekInvite, rememberInvite } from '@/lib/myCards';
import LoginPage from '@/pages/LoginPage';

export default function InvitePage() {
  const { code = '' } = useParams(), navigate = useNavigate(), qc = useQueryClient(), { toast } = useToast();
  const [no, setNo] = useState(false), [gone, setGone] = useState(false);
  const me = useQuery({ queryKey: ['me'], queryFn: async () => (await supabase.auth.getSession()).data.session?.user.email ?? null });
  const peek = useQuery({ queryKey: ['invite', code, me.data ?? ''], queryFn: () => peekInvite(code), enabled: me.isSuccess, retry: false });
  useEffect(() => { rememberInvite(code); }, [code]);
  /* 登入後看到結果就不用再記著了，免得每次開 App 都跳回來 */
  useEffect(() => { if (me.data && peek.data) forgetInvite(); }, [me.data, peek.data]);
  const link = useMutation({
    mutationFn: guardedWrite(() => acceptInvite(code)),
    onSuccess: ok => { if (!ok) { setGone(true); return; } void qc.invalidateQueries({ queryKey: ['my-cards'] }); navigate('/my-cards', { replace: true }); },
    onError: e => { console.error(e); toast(isOffline(e) ? MSG_SAVE_OFFLINE : MSG_SAVE_FAIL); },
  });

  const wrap = (t: string, s: string, body?: React.ReactNode, foot?: React.ReactNode) => <div className="min-h-screen bg-bg flex flex-col">
    <div className="bar"><span style={{ width: 40 }} /><span className="ttl">我的副卡</span><span style={{ width: 40 }} /></div>
    <main className="impmain"><h1 className="txtitle">{t}</h1><p className="txsub">{s}</p>{body}</main>{foot && <div className="btnrow sticky">{foot}</div>}</div>;
  const home = <button className="btn" onClick={() => { forgetInvite(); navigate('/', { replace: true }); }}>{me.data ? '回首頁' : '去登入頁'}</button>;

  if (me.isError || peek.isError) return <div className="min-h-screen bg-bg"><ReadError title={MSG_READ_FAIL_INVITE_T} onRetry={() => { me.refetch(); peek.refetch(); }} /></div>;
  if (!me.isSuccess || !peek.data) return <div className="spin"><i /></div>;
  const { ok, owner, name, emoji } = peek.data;
  if (!ok || gone) return wrap('這條連結不能用了', '可能超過 7 天、已經有人用過，或換了新的一條。請傳連結給你的人再傳一次。', undefined, home);
  if (!me.data) return <LoginPage tag={`${owner} 邀你看自己的副卡`} external={inviteUrl(code)} />;
  if (no) return wrap('沒有連上', `你的帳號沒有連到${name}，也看不到${name}的帳。如果是用錯帳號，換一個再登入；如果連結傳錯人，請跟 ${owner} 說。`, undefined,
    <button className="btn" onClick={async () => { rememberInvite(code); await supabase.auth.signOut(); qc.clear(); setNo(false); }}>換一個帳號</button>);
  return wrap(`你是${name}嗎？`, `${owner} 把副卡記在${name}名下。按「我是${name}」，就會連到你現在登入的帳號。`,
    <div className="fld"><div className="rowb"><Avatar emoji={emoji ?? ''} name={name ?? ''} index={0} /><span className="mid"><span className="t">{name}</span><span className="s">{me.data}</span></span></div></div>,
    <><button className="btn gh" onClick={() => { forgetInvite(); setNo(true); }}>不是我</button><button className="btn" disabled={link.isPending} onClick={() => link.mutate()}>{link.isPending ? '連結中…' : `我是${name}`}</button></>);
}
