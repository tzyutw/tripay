/* 旅伴點開邀請連結：登入前只看得到誰邀的、哪一趟；登入後選自己是哪一位就加入。
   之前跟同一個人出去過、認得出是哪一位的，不用選，直接加入。 */
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Avatar from '@/components/shared/Avatar';
import ReadError from '@/components/shared/ReadError';
import { useToast } from '@/contexts/ToastContext';
import { gap } from '@/lib/format';
import { supabase } from '@/lib/supabaseClient';
import { guardedWrite, isOffline, MSG_READ_FAIL_INVITE_T, MSG_SAVE_FAIL, MSG_SAVE_OFFLINE } from '@/lib/messages';
import { forgetInvite, inviteUrl, rememberInvite } from '@/lib/myCards';
import { acceptJoin, JOIN, peekJoin } from '@/lib/together';
import Bar from '@/pages/cards/Bar';
import { seedHome } from '@/lib/home';
import LoginPage from '@/pages/LoginPage';

export default function JoinPage() {
  const { code = '' } = useParams(), navigate = useNavigate(), qc = useQueryClient(), { toast } = useToast();
  const [pick, setPick] = useState<string | null>(null), [none, setNone] = useState(false), [gone, setGone] = useState(false);
  const [asked, setAsked] = useState(false), once = useRef(false);
  const me = useQuery({ queryKey: ['me'], queryFn: async () => (await supabase.auth.getSession()).data.session?.user.email ?? null });
  const peek = useQuery({ queryKey: ['invite', JOIN, code, me.data ?? ''], queryFn: () => peekJoin(code), enabled: me.isSuccess, retry: false, refetchOnMount: 'always' });
  useEffect(() => { rememberInvite(`${JOIN}/${code}`); }, [code]);
  /* 登入後看到結果就不用再記著了，免得每次開 App 都跳回來 */
  useEffect(() => { if (me.data && peek.data) forgetInvite(); }, [me.data, peek.data]);

  const open = (tripId: string) => { seedHome('trip'); void qc.invalidateQueries({ queryKey: ['trips'] }); void qc.invalidateQueries({ queryKey: ['together'] }); navigate(`/trips/${tripId}`, { replace: true }); };
  const join = useMutation({
    mutationFn: guardedWrite((id: string) => acceptJoin(code, id)),
    onSuccess: (r: Awaited<ReturnType<typeof acceptJoin>>) => {
      if (r?.status === 'ok' && r.trip_id) { toast('加入了，一起記吧'); open(r.trip_id); return; }
      if (r?.status === 'taken') { toast('這個名字剛剛有人選了'); setPick(null); setAsked(true); void peek.refetch(); return; }
      setGone(true);
    },
    onError: e => { console.error(e); setAsked(true); toast(isOffline(e) ? MSG_SAVE_OFFLINE : MSG_SAVE_FAIL); },
  });
  /* 已經在裡面的、認得出是誰的，都不用再問 */
  const known = me.data ? peek.data?.me ?? null : null, inside = me.data && peek.data?.state !== 'ok' ? peek.data?.trip_id ?? null : null;
  useEffect(() => {
    if (once.current || !(inside || known)) return;
    once.current = true;
    if (inside) open(inside); else { setPick(known); join.mutate(known!); }
  }, [inside, known]);  // eslint-disable-line react-hooks/exhaustive-deps

  if (me.isError || peek.isError) return <div className="min-h-screen bg-bg"><ReadError title={MSG_READ_FAIL_INVITE_T} onRetry={() => { void me.refetch(); void peek.refetch(); }} /></div>;
  if (!me.isSuccess || !peek.data) return <div className="spin"><i /></div>;
  const { ok, trip = '', members = [] } = peek.data, owner = peek.data.owner || '開行程的人';
  const wrap = (bar: React.ReactNode, t: string, s: string, body: React.ReactNode, foot: React.ReactNode) => <div className="min-h-screen bg-bg flex flex-col">{bar}
    <main className="impmain"><h1 className="txtitle">{t}</h1><p className="txsub">{s}</p>{body}</main><div className="btnrow sticky">{foot}</div></div>;
  const plain = <div className="bar" style={{ minHeight: 64 }}><span style={{ width: 40 }} /><span className="ttl">{trip || '一起記'}</span><span style={{ width: 40 }} /></div>;
  const home = <button className="btn" onClick={() => { forgetInvite(); navigate('/', { replace: true }); }}>{me.data ? '回首頁' : '去登入頁'}</button>;

  if (!ok || gone) return wrap(plain, '這條連結不能用了', '可能超過 14 天，或已經停用了。請傳連結給你的人再傳一次。', null, home);
  if (!me.data) return <LoginPage tag={<>{gap(`${owner}邀你一起記`)}<br />{trip}</>} external={inviteUrl(code, JOIN)} />;
  if (inside || (known && !asked)) return <div className="spin"><i /></div>;
  if (none || !members.length) return wrap(members.length ? <Bar title={trip} onBack={() => setNone(false)} /> : plain,
    gap(`請${owner}先把你加進名單`), gap(`${owner}在「編輯行程」加上你的名字之後，再點一次同一條連結就可以。`), null, home);
  const name = members.find(m => m.id === pick)?.name;
  return wrap(plain, '你是哪一位？', gap(`名單是${owner}建的。你現在登入的是${me.data}。`),
    <div className="fld">{members.map((m, i) => <button key={m.id} className={`rowb pick${pick === m.id ? ' on' : ''}`} aria-pressed={pick === m.id} onClick={() => setPick(m.id)}>
      <Avatar emoji={m.emoji} name={m.name} index={m.sort_order ?? i} /><span className="mid"><span className="t">{m.name}</span></span></button>)}</div>,
    <><button className="btn gh" onClick={() => setNone(true)}>上面沒有我</button>
      <button className="btn" disabled={!name || join.isPending} onClick={() => join.mutate(pick!)}>{join.isPending ? '加入中…' : name ? gap(`我是${name}`) : '先選一位'}</button></>);
}
