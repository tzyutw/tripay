/* 帳單 → 你自己的正卡：帳單上每一筆記在哪裡。金額只是對照，不會再加一次。 */
import { useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import ReadError from '@/components/shared/ReadError';
import { BottomSheet, Dialog } from '@/components/household/BottomSheet';
import { twd } from '@/components/household/bits';
import { PrimaryList, sumItems, type Item } from '@/components/primary/PrimaryList';
import Bar from './Bar';
import { isClosed, useCards, useStatements, ymOf } from '@/lib/cards';
import { useHousehold } from '@/lib/household/api';
import { isSettled, scopeOf } from '@/lib/household/ledger';
import { errorText } from '@/lib/household/messages';
import type { HEntry } from '@/lib/household/types';
import { md } from '@/lib/format';
import { dropPrimary, fetchSeenTrips, newEntry, refreshPrimary, rowToDaily, usePrimaryRows } from '@/lib/primaryCard/api';
import { guess, type PrimaryRow } from '@/lib/primaryCard/match';
import { useToast } from '@/contexts/ToastContext';

const TITLE = '你自己的正卡';
export const MSG_DELETED = '後來刪掉了，沒有算到';

export default function PrimaryPage() {
  const { id } = useParams(), navigate = useNavigate(), qc = useQueryClient(), { toast } = useToast();
  const qR = usePrimaryRows(), qS = useStatements(), qC = useCards(), qH = useHousehold(), qT = useQuery({ queryKey: ['seen-trips'], queryFn: fetchSeenTrips, staleTime: 0 });
  const [open, setOpen] = useState<string | null>(null), [drop, setDrop] = useState(false), [busy, setBusy] = useState(false), entryId = useRef<Record<string, string>>({});
  const back = () => navigate(-1), qs = [qR, qS, qC, qH, qT];
  const st = qS.data?.find(s => s.id === id), H = qH.data, card = qC.data?.find(c => c.id === st?.card_id);
  if (qs.some(q => q.isError) || qS.data && qC.data && !(st && card)) return <div className="min-h-screen bg-bg"><Bar title={TITLE} onBack={back} /><ReadError title="現在讀不到你的正卡紀錄" onRetry={() => { for (const q of qs) void q.refetch(); }} /></div>;
  if (!qR.data || !st || !H || !card || !qT.data) return <div className="spin"><i /></div>;
  const ym = ymOf(st), rows = qR.data.filter(r => r.card_id === card.id && r.ym === ym);
  const entryOf = (r: PrimaryRow): HEntry | undefined => H.entries.find(x => x.id === r.refs[0]);
  const booked = new Set([...qT.data, ...qS.data!].flatMap(t => t.expenses.filter(e => !e.deleted_at).map(e => e.id)));
  const alive = (r: PrimaryRow) => r.refs.every(x => r.kind === 'trip' || r.kind === 'bill' ? booked.has(x) : H.entries.some(e => e.id === x));
  const items: Item[] = rows.map(r => {
    const base = { key: r.id, title: r.title, date: r.bill_date, amount: r.amount, foreign: r.frn };
    if (r.kind === 'skip' || r.kind === 'pay') return { ...base, kind: r.kind };
    /* 後來在那邊刪掉的：這筆錢現在哪裡都沒算，要說出來 */
    if (!alive(r)) return { ...base, kind: 'skip', where: `${r.kind === 'daily' ? '日常那筆' : r.place}${MSG_DELETED}` };
    if (r.kind !== 'daily') return { ...base, kind: r.kind, where: r.place };
    const e = entryOf(r)!;
    /* 在日常改過的，照現在的樣子寫 */
    return { ...base, kind: 'daily', title: e.title, date: e.entry_date, category: e.category, emoji: e.category_emoji, scope: scopeOf(e, H.me), where: e.amount === r.amount ? undefined : `日常改成 ${twd(e.amount)}` };
  });
  const row = rows.find(r => r.id === open), item = items.find(i => i.key === open);
  const goTo = (r: PrimaryRow) => navigate(r.trip_id ? `/trips/${r.trip_id}?expense=${r.refs[0]}` : `/daily/e/${r.refs[0]}`);
  const tap = (i: Item) => { const r = rows.find(x => x.id === i.key)!; if (i.kind === 'daily' || r.added && i.kind === 'trip') goTo(r); else setOpen(i.key); };
  /** 補過台幣的那趟改不動時，說要去哪裡改 */
  const stuck = (r: PrimaryRow) => { const t = qT.data!.find(x => x.id === r.trip_id); return t && isClosed(t) ? `「${t.name}」已經結算了，先重新打開行程再改` : '那筆裡的代購是照台幣算的，先到行程裡改'; };
  async function toDaily(r: PrimaryRow) {
    if (busy) return;
    setBusy(true);
    const g = guess(r.raw, qR.data!, H!.entries, H!.categories, H!.me), e = newEntry({ title: r.title, category: g?.name ?? null, emoji: g?.emoji ?? '', scope: g?.scope ?? 'personal' });
    try {
      await rowToDaily(r.id, { ...e, id: entryId.current[r.id] ??= e.id });       // 沒等到回應再按一次，還是同一筆
      await refreshPrimary(qc); setOpen(null); toast('記進日常了');
    } catch (x) {
      const code = (x as { code?: string }).code;
      if (code === 'HH001') await refreshPrimary(qc);
      toast(code === 'HH005' ? stuck(r) : errorText(x));
    } finally { setBusy(false); }
  }
  const mine = rows.filter(r => r.kind === 'daily' && alive(r));
  /* 後來跟家人分、別人付、結清過的，不能從這裡拿掉（跟 drop_primary_bill 同一條） */
  const keep = mine.filter(r => { const e = entryOf(r)!; return e.split_mode !== 'self' || e.payer_member_id !== H.me || isSettled(e); }).length, n = mine.length - keep;
  async function dropAll() {
    if (busy) return;
    setBusy(true);
    try { await dropPrimary(card!.id, ym); await refreshPrimary(qc); toast('從日常拿掉了'); navigate(-1); }
    catch (x) { setBusy(false); setDrop(false); toast(errorText(x)); }
  }
  return (
    <div className="hh min-h-screen bg-bg flex flex-col mainpage">
      <Bar title={TITLE} onBack={back} />
      <main className="impmain">
        <div className="statcard"><div className="tot"><span>{st.name}上的正卡</span><span className="totright"><b className="money">{twd(sumItems(rows))}</b></span></div></div>
        <PrimaryList items={items} onTap={tap} />
        {n > 0 && <div className="fld maindrop"><button className="rowb" onClick={() => setDrop(true)}><span className="mid"><span className="t">把這期從日常拿掉</span></span></button></div>}
      </main>
      {row && item && <BottomSheet label={row.title} title={row.title} onClose={() => setOpen(null)} onScrim={() => setOpen(null)}
        footer={<><button className="btn gh" disabled={busy || row.amount === 0} onClick={() => void toDaily(row)}>{item.kind === 'skip' ? '記進日常' : '不是同一筆，記進日常'}</button>
          {item.kind !== 'skip' && <button className="btn" onClick={() => goTo(row)}>看那一筆</button>}</>}>
        <div className="fld eff mainwhere"><div><span>帳單上</span><b>{md(row.bill_date)}{row.frn ? `　${row.frn}` : ''}　{twd(row.amount)}</b></div>
          {item.kind !== 'skip' ? <div><span>算在</span><b>{row.place}</b></div> : <div><span>現在</span><b>{item.where || '沒有記進日常'}</b></div>}</div>
      </BottomSheet>}
      {drop && <Dialog label="從日常拿掉？"><p className="dlgt">把這期從日常拿掉？</p>
        <p className="dlgs">會拿掉匯入時記進日常的 {n} 筆。{keep > 0 && `跟家人分的、結清過的 ${keep} 筆會留著。`}你自己記的、旅遊裡的都不動，之後還可以再匯入。</p>
        <div className="dlgrow"><button className="btn qt" onClick={() => setDrop(false)}>算了</button><button className="btn dg" disabled={busy} onClick={() => void dropAll()}>拿掉</button></div></Dialog>}
    </div>
  );
}
