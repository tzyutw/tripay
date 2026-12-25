/* 最近的變動：誰記了、改了、刪了哪一筆。刪掉的可以在這裡還原。 */
import { useMemo } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Avatar from '@/components/shared/Avatar';
import NotFound from '@/components/shared/NotFound';
import ReadError from '@/components/shared/ReadError';
import { useToast } from '@/contexts/ToastContext';
import { restoreExpense } from '@/lib/expenseWrite';
import { guardedWrite, isOffline, MSG_READ_FAIL_EXP_T, MSG_RESTORE_FAIL, MSG_SAVE_OFFLINE, MSG_SETTLED_STALE, MSG_SPLITS_GONE, msgSettledMate } from '@/lib/messages';
import { supabase } from '@/lib/supabaseClient';
import { fetchChanges, isLocked, useRole } from '@/lib/together';
import { describeChanges, whenText, type LogEntry } from '@/lib/tripLog';
import { nameOfMember } from '@/lib/expenseFacts';
import Bar from '@/pages/cards/Bar';
import type { TripWithMembers } from '@/types/database';

const said = (e: LogEntry) => {
  if (e.kind === 'new') return `記了「${e.title}」${e.amount}`;
  if (e.kind === 'del') return `刪了「${e.title}」${e.amount}`;
  if (e.kind === 'back') return `還原了「${e.title}」${e.amount}`;
  if (e.kind === 'rate') return e.count > 1 ? `設了匯率，重新換算了 ${e.count} 筆` : `設了匯率，重新換算了「${e.title}」`;
  return `改了「${e.title}」，${e.changes.map(c => `${c.field}從 ${c.a} 改成 ${c.b}`).join('、')}`;
};

export default function TripLogPage() {
  const { id = '' } = useParams(), navigate = useNavigate(), qc = useQueryClient(), { toast } = useToast();
  const trip = useQuery<TripWithMembers | null>({
    queryKey: ['trip', id],
    queryFn: async () => {
      const { data, error } = await supabase.from('trips').select('*, trip_members!trip_members_trip_id_fkey(*)').eq('id', id).maybeSingle();
      if (error) throw error;
      return data as TripWithMembers | null;
    },
  });
  const role = useRole(trip.data);
  const log = useInfiniteQuery({
    queryKey: ['trip-log', id], initialPageParam: null as string | null, refetchOnMount: 'always', refetchOnWindowFocus: 'always',
    queryFn: ({ pageParam }) => fetchChanges(id, pageParam),
    getNextPageParam: p => (p?.more && p.rows.length ? p.rows.reduce((a, r) => (r.at < a ? r.at : a), p.rows[0].at) : undefined),
  });

  const members = useMemo(() => [...trip.data?.trip_members ?? []].sort((a, b) => a.sort_order - b.sort_order), [trip.data]);
  const entries = useMemo(() => {
    const pages = log.data?.pages ?? [], rows = pages.flatMap(p => p?.rows ?? []);
    return describeChanges(rows, pages[0]?.gone ?? [], {
      members: members.map(m => m.id), currency: trip.data?.currency ?? 'TWD', name: nameOfMember(members),
    }, x => (qc.getQueryData<{ id: string; title: string }[]>(['expenses', id]) ?? []).find(e => e.id === x)?.title ?? null);
  }, [log.data, members, trip.data, qc, id]);

  const restore = useMutation({
    mutationFn: guardedWrite((x: string) => restoreExpense(x)),
    onSuccess: () => toast(trip.data?.status === 'settled' ? MSG_SETTLED_STALE : '還原了'),
    onError: e => {
      console.error(e);
      toast(isOffline(e) ? MSG_SAVE_OFFLINE : /splits_gone/.test(String((e as Error).message)) ? MSG_SPLITS_GONE : isLocked(e) ? msgSettledMate(role.owner) : MSG_RESTORE_FAIL);
    },
    onSettled: () => { for (const k of ['trip-log', 'expenses', 'trip', 'expense-dates', 'trip-member-usage']) void qc.invalidateQueries({ queryKey: [k, id] }); },
  });

  const back = () => navigate(`/trips/${id}/more`, { replace: true });
  const page = (body: React.ReactNode) => <div className="min-h-screen bg-bg flex flex-col"><Bar title="最近的變動" onBack={back} /><main className="impmain">{body}</main></div>;
  if (trip.isLoadingError || log.isLoadingError) return page(<ReadError title={MSG_READ_FAIL_EXP_T} onRetry={() => { void trip.refetch(); void log.refetch(); }} />);
  if (trip.isPending || log.isPending) return page(<div className="spin"><i /></div>);
  if (!trip.data) return <NotFound onBack={() => navigate('/')} />;
  const canBook = trip.data.status !== 'archived' && !(role.mate && trip.data.status === 'settled');

  return page(<>
    {entries.map(e => {
      const i = members.findIndex(m => (e.actor === trip.data!.owner_id ? m.id === trip.data!.owner_member_id : e.actor != null && m.user_id === e.actor));
      const name = role.nameOf(e.actor) ?? members[i]?.name ?? '有人';
      return <div className="chg" key={e.key}>
        <Avatar emoji={members[i]?.emoji} name={members[i]?.name ?? name} index={Math.max(0, i)} />
        <span className="mid">{name} {said(e)}<span className="s">{whenText(e.at)}</span></span>
        {e.restorable && canBook && <button className="textact" aria-label={`還原${e.title}`} disabled={restore.isPending} onClick={() => restore.mutate(e.expenseId!)}>還原</button>}
      </div>;
    })}
    {!entries.length && !log.hasNextPage && <div className="empty"><p>還沒有變動。</p><p>誰記了、改了、刪了哪一筆，都會列在這裡</p></div>}
    {log.hasNextPage && <div className="fld"><button className="btn gh" disabled={log.isFetchingNextPage} onClick={() => void log.fetchNextPage()}>{log.isFetchingNextPage ? '讀取中…' : '看更早的'}</button></div>}
  </>);
}
