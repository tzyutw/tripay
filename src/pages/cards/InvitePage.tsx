/* 點開邀請連結：看自己的副卡，或跟家人一起記日常（kind）。登入前只看得到是誰邀的；登入後問「你是小美嗎？」，按了才連上。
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
import { acceptHome, PATH, peekHome, type HomePeek } from '@/lib/household/invite';
import { seedHome } from '@/lib/home';
import LoginPage from '@/pages/LoginPage';

const KIND = {
  card: { path: undefined, bar: '我的副卡', peek: peekInvite as (c: string) => Promise<HomePeek>, accept: acceptInvite, key: 'my-cards', to: '/my-cards',
    tag: (o: string) => `${o} 邀你看自己的副卡`, ask: (o: string, n: string) => `${o} 把副卡記在${n}名下。按「我是${n}」，就會連到你現在登入的帳號。` },
  daily: { path: PATH, bar: '一起記日常', peek: peekHome, accept: acceptHome, key: 'household', to: '/daily',
    tag: (o: string) => `${o} 邀你一起記日常的帳`, ask: (o: string, n: string) => `按「我是${n}」之後，你跟 ${o} 分的帳兩邊都看得到。你自己付自己出的和收入，只有你看得到。` },
};
/** 本來就自己記過的人：說清楚會搬什麼 */
const moving = ({ moving: n = 0, shared = 0, owner }: HomePeek) => !n ? '' :
  `你之前自己記的 ${n} 筆會一起搬過來。${shared ? `其中 ${shared} 筆是跟 ${owner} 分的，加入後 ${owner} 也看得到；兩邊都記過的，刪掉一筆就好。` : `${owner} 看不到這些帳，只看得到裡面家人的名字。`}`;

export default function InvitePage({ kind = 'card' }: { kind?: keyof typeof KIND }) {
  const K = KIND[kind];
  const { code = '' } = useParams(), navigate = useNavigate(), qc = useQueryClient(), { toast } = useToast();
  const [no, setNo] = useState(false), [gone, setGone] = useState(false);
  const me = useQuery({ queryKey: ['me'], queryFn: async () => (await supabase.auth.getSession()).data.session?.user.email ?? null });
  const peek = useQuery({ queryKey: ['invite', kind, code, me.data ?? ''], queryFn: () => K.peek(code), enabled: me.isSuccess, retry: false });
  const mark = K.path ? `${K.path}/${code}` : code;
  useEffect(() => { rememberInvite(mark); }, [mark]);
  /* 登入後看到結果就不用再記著了，免得每次開 App 都跳回來 */
  useEffect(() => { if (me.data && peek.data) forgetInvite(); }, [me.data, peek.data]);
  const link = useMutation({
    mutationFn: guardedWrite(() => K.accept(code)),
    onSuccess: ok => { if (!ok) { setGone(true); return; } seedHome(kind === 'daily' ? 'daily' : 'bill'); void qc.invalidateQueries({ queryKey: [K.key] }); navigate(K.to, { replace: true }); },
    onError: e => { console.error(e); toast(isOffline(e) ? MSG_SAVE_OFFLINE : MSG_SAVE_FAIL); },
  });

  const wrap = (t: string, s: string, body?: React.ReactNode, foot?: React.ReactNode) => <div className="min-h-screen bg-bg flex flex-col">
    <div className="bar"><span style={{ width: 40 }} /><span className="ttl">{K.bar}</span><span style={{ width: 40 }} /></div>
    <main className="impmain"><h1 className="txtitle">{t}</h1><p className="txsub">{s}</p>{body}</main>{foot && <div className="btnrow sticky">{foot}</div>}</div>;
  const home = <button className="btn" onClick={() => { forgetInvite(); navigate('/', { replace: true }); }}>{me.data ? '回首頁' : '去登入頁'}</button>;

  if (me.isError || peek.isError) return <div className="min-h-screen bg-bg"><ReadError title={MSG_READ_FAIL_INVITE_T} onRetry={() => { me.refetch(); peek.refetch(); }} /></div>;
  if (!me.isSuccess || !peek.data) return <div className="spin"><i /></div>;
  const { ok, owner, name, emoji, state } = peek.data;
  if (!ok || gone) return wrap('這條連結不能用了', '可能超過 7 天、已經有人用過，或換了新的一條。請傳連結給你的人再傳一次。', undefined, home);
  if (!me.data) return <LoginPage tag={K.tag(owner ?? '')} external={inviteUrl(code, K.path)} />;
  const daily = <button className="btn" onClick={() => { seedHome('daily'); navigate('/daily', { replace: true }); }}>看日常</button>;
  if (state === 'joined') return wrap('你已經加入了', `你和 ${owner} 已經一起記日常的帳。`, undefined, daily);
  if (state === 'self') return wrap(`這條是給${name}的`, `把連結傳給${name}，用${name}自己的帳號打開。`, undefined, daily);
  if (state === 'busy') return wrap('你已經跟別的家人一起記了', `一個帳號只能在一個家裡記。要改跟 ${owner} 一起記，先請現在那邊的家人解除你的連結，再點一次。`, undefined, daily);
  if (no) return wrap('沒有連上', `你的帳號沒有連到${name}，也看不到${name}的帳。如果是用錯帳號，換一個再登入；如果連結傳錯人，請跟 ${owner} 說。`, undefined,
    <button className="btn" onClick={async () => { rememberInvite(mark); await supabase.auth.signOut(); qc.clear(); setNo(false); }}>換一個帳號</button>);
  return wrap(`你是${name}嗎？`, K.ask(owner ?? '', name ?? ''),
    <div className="fld"><div className="rowb"><Avatar emoji={emoji ?? ''} name={name ?? ''} index={0} /><span className="mid"><span className="t">{name}</span><span className="s">{me.data}</span></span></div>{moving(peek.data) && <p className="hint">{moving(peek.data)}</p>}</div>,
    <><button className="btn gh" onClick={() => { forgetInvite(); setNo(true); }}>不是我</button><button className="btn" disabled={link.isPending} onClick={() => link.mutate()}>{link.isPending ? '連結中…' : `我是${name}`}</button></>);
}
