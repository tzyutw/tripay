/* 「要處理的」首頁、單一件的內容、處理好的清單 */
import { useNavigate, useParams } from 'react-router-dom';
import { Icon } from '@/components/Icon';
import { useToast } from '@/contexts/ToastContext';
import { fmtTime } from '@/lib/admin/model';
import { useSetHandled, type CaseKind, type ErrorRow, type Extras, type GuestErrorRow, type ReportRow } from './data';
import { whereOf, type Model } from './model';
import type { Todos } from './todo';
import { Head, Kv, Line, None, Sec } from './ui';

const KIND_LABEL: Record<string, string> = { save: '存檔失敗', sync: '讀不到資料', other: '畫面出錯' };
const GUEST = '還沒登入的人';

interface Data { model: Model; todos: Todos; extras: Extras | undefined; errors: ErrorRow[] | undefined }

const reportLine = (model: Model, r: ReportRow, go: (p: string) => void) => (
  <Line key={r.id} icon={<Icon name="msg" size={20} />} title={r.message} onClick={() => go(`/admin/case/report/${r.id}`)}
    sub={[model.userName(r.user_id), fmtTime(r.occurred_at ?? r.at), whereOf(model, r.trip_id)].filter(Boolean).join(' · ')} />
);
export const errorLine = (model: Model, e: ErrorRow, go: (p: string) => void) => (
  <Line key={`e${e.id}`} icon={<Icon name="alert" size={20} />} title={KIND_LABEL[e.kind ?? 'other']} onClick={() => go(`/admin/case/error/${e.id}`)}
    sub={[model.userName(e.user_id), fmtTime(e.occurred_at ?? e.at), e.screen, whereOf(model, e.trip_id), e.handled_at && '處理好了'].filter(Boolean).join(' · ')} />
);
export const guestLine = (g: GuestErrorRow, go: (p: string) => void) => (
  <Line key={`g${g.id}`} icon={<Icon name="alert" size={20} />} title={KIND_LABEL[g.kind]} onClick={() => go(`/admin/case/guest/${g.id}`)}
    sub={[GUEST, fmtTime(g.last_at), g.screen, g.hits > 1 && `${g.hits} 次`, g.handled_at && '處理好了'].filter(Boolean).join(' · ')} />
);

export function TodoPage({ model, todos, extras, errors }: Data) {
  const go = useNavigate();
  const done = doneOf(extras, errors);
  const n = done.reports.length + done.errors.length + done.guests.length;
  return (
    <>
      {todos.count === 0 && <None title="目前沒有要處理的" sub="家人回報、帳有問題、存檔失敗，都會出現在這裡" />}
      {todos.reports.length > 0 && <Sec title="家人回報" />}
      {todos.reports.map(r => reportLine(model, r, go))}
      {todos.trips.length > 0 && <Sec title="帳有問題的行程" />}
      {todos.trips.map(b => (
        <Line key={b.trip.id} icon={<Icon name="warn" size={20} />} title={b.trip.name}
          onClick={() => go(`/admin/trips/${b.trip.id}`)}
          sub={<><span className="bad">{b.problemCount} 個問題</span> · {model.userName(b.trip.owner_id)} 開的</>} />
      ))}
      {todos.errors.length + todos.guests.length > 0 && <Sec title="出錯的紀錄" />}
      {todos.errors.map(e => errorLine(model, e, go))}
      {todos.guests.map(g => guestLine(g, go))}
      {n > 0 && <div className="act"><button className="btn qt" onClick={() => go('/admin/done')}>看處理好的 {n} 件</button></div>}
    </>
  );
}

function doneOf(extras: Extras | undefined, errors: ErrorRow[] | undefined) {
  const f = <T extends { handled_at?: string | null }>(l: T[] | undefined) => (l ?? []).filter(x => x.handled_at);
  return { reports: f(extras?.reports), errors: f(errors), guests: f(extras?.guests) };
}

export function DonePage({ model, extras, errors }: Data) {
  const go = useNavigate();
  const d = doneOf(extras, errors);
  return (
    <>
      <Head title="處理好的" fallback="/admin" />
      {d.reports.length + d.errors.length + d.guests.length === 0 && <None title="還沒有處理好的" />}
      {d.reports.map(r => reportLine(model, r, go))}
      {d.errors.map(e => errorLine(model, e, go))}
      {d.guests.map(g => guestLine(g, go))}
    </>
  );
}

export function CasePage({ model, extras, errors }: Data) {
  const { kind, id } = useParams<{ kind: CaseKind; id: string }>();
  const go = useNavigate();
  const { toast } = useToast();
  const set = useSetHandled();
  const r = kind === 'report' ? extras?.reports.find(x => x.id === id) : undefined;
  const e = kind === 'error' ? errors?.find(x => String(x.id) === id) : undefined;
  const g = kind === 'guest' ? extras?.guests.find(x => String(x.id) === id) : undefined;
  const c = r ?? e ?? g;
  const title = kind === 'report' ? '家人回報' : '出錯的紀錄';
  if (!c || !kind) return <><Head title={title} fallback="/admin" /><None title="找不到這一件" /></>;

  const who = r?.user_id ?? e?.user_id ?? null;
  const tripId = r?.trip_id ?? e?.trip_id ?? null;
  const at = r?.occurred_at ?? r?.at ?? e?.occurred_at ?? e?.at ?? g!.last_at;
  const got = r?.at ?? e?.at;
  const late = got && Math.abs(Date.parse(got) - Date.parse(at)) > 120_000;
  const handled = !!c.handled_at;
  const mark = () => set.mutate({ kind, id: id!, handled: !handled }, {
    onSuccess: () => { toast(handled ? '改回還沒處理' : '處理好了'); go('/admin', { replace: true }); },
    onError: () => toast('沒有存進去，等一下再按一次'),
  });

  return (
    <>
      <Head title={title} fallback="/admin" />
      <div className="info">
        <p className="q">{r ? r.message : KIND_LABEL[(e?.kind ?? g?.kind) ?? 'other']}</p>
        {!r && <p>{e?.message ?? g?.message}</p>}
      </div>
      <div className="kvs">
        <Kv k="誰">{who ? model.userName(who) : GUEST}</Kv>
        <Kv k="時間">{fmtTime(at)}{late ? `，當時離線，${fmtTime(got)} 才送到` : ''}</Kv>
        {g && g.hits > 1 && <Kv k="次數">{g.hits} 次</Kv>}
        <Kv k="哪個畫面">{c.screen || '—'}</Kv>
        {tripId && <Kv k="哪一趟">{model.bookById.get(tripId)?.trip.name ?? '已刪除的行程'}</Kv>}
        <Kv k="版本">{c.app_version || '—'}</Kv>
      </div>
      <div className="act">
        {tripId && model.bookById.has(tripId)
          ? <button className="btn" onClick={() => go(`/admin/trips/${tripId}`)}>看這一趟的帳</button>
          : who && model.userById.has(who)
            ? <button className="btn" onClick={() => go(`/admin/people/${who}`)}>看{model.userName(who)}的帳</button> : null}
        <button className="btn qt" disabled={set.isPending} onClick={mark}>{handled ? '改回還沒處理' : '處理好了'}</button>
      </div>
    </>
  );
}
