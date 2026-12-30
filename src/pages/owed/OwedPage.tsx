/* 還沒結的帳：我幫別人代購、還沒收的。不用有日常帳本；對方也在日常裡的，跟日常一起結。 */
import { Route, Routes, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Icon } from '@/components/Icon';
import ReadError from '@/components/shared/ReadError';
import { gap } from '@/lib/format';
import { mateBuysQuery, proxyDues, proxyPast, unknownDues, type ProxyDue, type ProxyPast } from '@/lib/proxyDues';
import { saidNone, useSelf } from '@/lib/self';
import { duesNet, owedPeople, owedText, type OwedPerson } from '@/lib/proxyLedger';
import { duesWith, netAll, openWith, pendingWith, proxiesWith } from '@/lib/household/ledger';
import type { Household } from '@/lib/household/types';
import { useHousehold } from '@/lib/household/api';
import { useBack } from '@/lib/household/hooks';
import { MSG_PROXY_FAIL } from '@/lib/household/messages';
import { OwedRow, TitleBar } from '@/components/household/bits';
import OwedPersonPage from './OwedPersonPage';
import '@/household.css';

export default function OwedPage() {
  /* 先把每一趟「哪一位是自己」補上再查，不然沒標到的那趟會少算，看起來像都結清了。
     補不了的列出來讓人進去選；連讀都讀不到就說讀不到 */
  const self = useSelf();
  const dues = useQuery({ ...proxyDues(), enabled: !self.isPending }), past = useQuery(proxyPast()), back = useBack('/');
  const left = (self.data?.left ?? []).filter(t => !saidNone(t)), lost = useQuery(unknownDues(left));
  const D = dues.data, P = past.data, U = left.length ? lost.data : [];
  if (!self.data || !D || !P || !U) {
    const bad = self.isError || dues.isError || past.isError || lost.isError;
    return <div className="hh hhpage"><TitleBar title="還沒結的帳" onBack={back} />
      {bad ? <ReadError title={MSG_PROXY_FAIL} onRetry={() => { void self.refetch(); if (self.data) void dues.refetch(); void past.refetch(); if (left.length) void lost.refetch(); }} /> : <div className="spin"><i /></div>}</div>;
  }
  return (
    <Routes>
      <Route index element={<List D={D} P={P} U={U} busy={self.isFetching} />} />
      <Route path=":person" element={<OwedPersonPage D={D} P={P} />} />
    </Routes>
  );
}

/** 也在日常裡的那一位，日常、旅遊、副卡一起算，數字才跟點進去看到的一樣 */
function sumOf(p: OwedPerson, H: Household | undefined) {
  if (!p.member_id || !H) return { net: duesNet(p.open), open: p.open.length, pend: p.open.filter(d => d.left == null).length };
  const L = openWith(H.entries, H.me, p.member_id), T = duesWith(H, p.member_id), X = proxiesWith(H, p.member_id), pend = pendingWith(H, p.member_id).length;
  return { net: netAll(L, T, H.me, p.member_id, X), open: L.length + T.length + X.length + pend, pend };
}

function List({ D, P, U, busy }: { D: ProxyDue[]; P: ProxyPast[]; U: { id: string; name: string }[]; /** 還在認哪一位是自己 */ busy: boolean }) {
  const navigate = useNavigate(), back = useBack('/'), people = owedPeople(D, P), mates = useQuery(mateBuysQuery());
  /* 有人也在日常裡，才需要讀日常那本 */
  const home = useHousehold(people.some(p => p.member_id));
  if (people.some(p => p.member_id) && home.isLoading) return <div className="hh hhpage"><TitleBar title="還沒結的帳" onBack={back} /><div className="spin"><i /></div></div>;
  return (
    <div className="hh hhpage">
      <TitleBar title="還沒結的帳" onBack={back} />
      {U.map(t => <button className="owerow" key={t.id} onClick={() => navigate(`/trips/${t.id}`)}>
        <span className="mid"><b>{gap(`${t.name}・先選哪一位是你`)}</b><span>選了才看得到要跟誰收多少</span></span><Icon name="next" size={16} /></button>)}
      {people.length > 0 && <div className="listhd"><span>沒同行</span></div>}
      {people.map((p, i) => { const s = sumOf(p, home.data); return (
        <OwedRow key={p.key} emoji={p.emoji} name={p.name} index={i} net={s.net} text={owedText(s.net, s.open, s.pend)}
          onClick={() => navigate(p.member_id ? `/daily/family/${p.member_id}` : `/owed/${p.person_id}`)} />); })}
      {mates.data && mates.data.length > 0 && <div className="listhd"><span>有同行，跟著行程結算</span></div>}
      {mates.data?.map(b => (
        <OwedRow key={`${b.trip_id}|${b.member}`} emoji={b.emoji} name={b.name} index={b.index} net={b.amount} onClick={() => navigate(`/trips/${b.trip_id}/settlement`)}
          text={`${gap(`幫${b.name}買的，已經算在${b.trip}的結算裡`)}${b.pending ? `，${b.pending} 筆台幣還沒填` : ''}`} />
      ))}
      {!people.length && !mates.data?.length && !U.length && (busy ? <div className="spin"><i /></div> : <div className="empty"><p>都結清了</p><p>幫別人代購、還沒收的錢會出現在這裡。</p></div>)}
    </div>
  );
}
