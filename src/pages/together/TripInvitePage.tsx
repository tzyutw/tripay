/* 找旅伴一起記：開行程的人複製一條連結丟群組，看得到誰加入了、可以把人移出。
   一條連結大家共用，點開的人自己選是哪一位。只有開行程的人進得來。 */
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Avatar from '@/components/shared/Avatar';
import Dialog from '@/components/shared/Dialog';
import NotFound from '@/components/shared/NotFound';
import ReadError from '@/components/shared/ReadError';
import { useToast } from '@/contexts/ToastContext';
import { guardedWrite, isOffline, MSG_COPY_MANUAL, MSG_READ_FAIL_EXP_T, MSG_SAVE_FAIL, MSG_SAVE_OFFLINE } from '@/lib/messages';
import { inviteUrl } from '@/lib/myCards';
import { JOIN, newTripInvite, removeCompanion, stopTripInvites, useCompanions } from '@/lib/together';
import StickyFoot from '@/components/shared/StickyFoot';
import WhoAreYou from '@/components/shared/WhoAreYou';
import { gap } from '@/lib/format';
import { useSelf } from '@/lib/self';
import { supabase } from '@/lib/supabaseClient';
import Bar from '@/pages/cards/Bar';
import type { TripMember, TripWithMembers } from '@/types/database';

export default function TripInvitePage() {
  const { id = '' } = useParams(), navigate = useNavigate(), qc = useQueryClient(), { toast } = useToast();
  const [url, setUrl] = useState(''), [say, setSay] = useState<'' | 'copied' | 'manual' | 'dead'>('');
  const [kick, setKick] = useState<TripMember | null>(null), [stopToo, setStopToo] = useState(false);
  const trip = useQuery<TripWithMembers | null>({
    queryKey: ['trip', id],
    queryFn: async () => {
      const { data, error } = await supabase.from('trips').select('*, trip_members!trip_members_trip_id_fkey(*)').eq('id', id).maybeSingle();
      if (error) throw error;
      return data as TripWithMembers | null;
    },
  });
  const mates = useCompanions(id), self = useSelf();

  const onError = (e: unknown) => { console.error(e); toast(isOffline(e) ? MSG_SAVE_OFFLINE : MSG_SAVE_FAIL); };
  const changed = () => { void mates.refetch(); void qc.invalidateQueries({ queryKey: ['together'] }); };
  const copy = async (u: string) => { try { await navigator.clipboard.writeText(u); setSay('copied'); } catch { setSay('manual'); } };
  const invite = useMutation({
    mutationFn: guardedWrite(async () => inviteUrl(await newTripInvite(id), JOIN)),
    onSuccess: (u: string) => { setUrl(u); void copy(u); changed(); }, onError,
  });
  const stop = useMutation({ mutationFn: guardedWrite(() => stopTripInvites(id)), onSuccess: () => { setUrl(''); setSay('dead'); changed(); }, onError });
  const remove = useMutation({
    mutationFn: guardedWrite(async () => { if (!await removeCompanion(kick!.id, stopToo)) throw new Error('移出沒有生效'); }),
    onSuccess: () => {
      if (stopToo) { setUrl(''); setSay('dead'); }
      setKick(null); changed(); void qc.invalidateQueries({ queryKey: ['trip', id] });
    },
    onError,
  });

  const back = () => navigate(`/trips/${id}/more`, { replace: true });
  if (trip.isLoadingError || mates.isLoadingError) return <div className="min-h-screen bg-bg flex flex-col"><Bar title="找旅伴一起記" onBack={back} />
    <ReadError title={MSG_READ_FAIL_EXP_T} onRetry={() => { void trip.refetch(); void mates.refetch(); }} /></div>;
  if (trip.isPending || mates.isPending || self.isPending) return <div className="spin"><i /></div>;
  if (!trip.data || !mates.data) return <NotFound onBack={() => navigate('/')} />;

  const members = [...trip.data.trip_members].sort((a, b) => a.sort_order - b.sort_order);
  /* 不知道哪一位是你，旅伴點開連結會選得到你的名字 */
  const ask = trip.data.owner_member_id ? [] : (self.data?.ask ?? []).filter(c => c.members.some(m => m.trip === id));
  if (ask.length) return <div className="min-h-screen bg-bg flex flex-col"><Bar title="找旅伴一起記" onBack={back} />
    <main className="impmain"><WhoAreYou ask={ask} why="旅伴加入時要選自己是哪一位，先把你那一位留下來。" /></main></div>;
  const joined = new Map(mates.data.joined.map(j => [j.member_id, j.email]));
  const live = Boolean(mates.data.live);
  return <div className="min-h-screen bg-bg flex flex-col">
    <Bar title="找旅伴一起記" onBack={back} />
    <main className="impmain">
      <h1 className="txtitle">把連結傳到你們的群組</h1>
      <p className="txsub">旅伴用自己的帳號登入，選自己是哪一位，就能一起記這趟的帳。</p>
      <div className="fld">{members.map((m, i) => <div className="rowb" key={m.id}>
        <Avatar emoji={m.emoji} name={m.name} index={i} />
        <span className="mid"><span className="t">{m.name}</span><span className="s">
          {m.id === trip.data!.owner_member_id ? '你' : joined.has(m.id) ? `已加入 · ${joined.get(m.id) ?? ''}` : '還沒加入'}</span></span>
        {joined.has(m.id) && <button className="textact" aria-label={`移出${m.name}`} onClick={() => { setStopToo(false); setKick(m); }}>移出</button>}
      </div>)}</div>
    </main>
    <StickyFoot note={<><p className="hint" role="status">{say === 'dead' ? '舊的連結已經不能用了，加入的人不受影響。' : say === 'manual' ? MSG_COPY_MANUAL : say === 'copied' ? '複製好了，貼到群組就可以。'
      : '加入的人看得到這趟每一筆，包含備註。連結 14 天內有效。'}</p>{url && say === 'manual' && <p className="inviteurl">{url}</p>}</>}>
      {live && <button className="btn gh" disabled={stop.isPending} onClick={() => stop.mutate()}>{stop.isPending ? '停用中…' : '停用連結'}</button>}
      <button className="btn" disabled={invite.isPending} onClick={() => url ? void copy(url) : invite.mutate()}>
        {invite.isPending ? '準備中…' : say === 'dead' ? '產生新的連結' : '複製邀請連結'}</button>
    </StickyFoot>

    {kick && <Dialog title={gap(`把${kick.name}移出這趟？`)} sub={gap(`${kick.name}的帳號會馬上看不到這趟，記過的帳都會留著。`)} onClose={() => setKick(null)}
      actions={<><button className="btn gh" onClick={() => setKick(null)}>先不要</button>
        <button className="btn" disabled={remove.isPending} onClick={() => remove.mutate()}>{remove.isPending ? '移出中…' : '移出'}</button></>}>
      <button className={`rowb${stopToo ? ' on' : ''}`} style={{ marginBottom: 14 }} role="checkbox" aria-checked={stopToo} onClick={() => setStopToo(v => !v)}>
        <span className="mid"><span className="t">之前傳出去的連結也停用</span><span className="s">邀請和分享的都算。不停用的話，拿著舊連結還是看得到、加得回來</span></span>
        <span className={`chkchip ${stopToo ? 'on' : ''}`} aria-hidden="true" />
      </button>
    </Dialog>}
  </div>;
}
