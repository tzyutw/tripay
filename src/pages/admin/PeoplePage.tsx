/* 人：點一個人，旅遊、副卡、日常各一區，每一筆都看得到 */
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import Seg from '@/components/shared/Seg';
import { accountStats, ago, fmtTime, type BookKind } from '@/lib/admin/model';
import { useAudit, useErrors } from './data';
import { dailyOf, type Model } from './model';
import { DailyBooks } from './DailyBooks';
import { BookRows, TripLine } from './BookPage';
import { errorLine } from './TodoPage';
import { AuditList, AuditStart, Head, Kv, Line, None, Sec, UserFace } from './ui';

export function PeoplePage({ model }: { model: Model }) {
  const go = useNavigate();
  const users = [...model.userById.values()].sort((a, b) => (b.last_active_at ?? '').localeCompare(a.last_active_at ?? ''));
  if (!users.length) return <None title="還沒有人登入過" />;
  return (
    <>
      <Sec title={`${users.length} 個人`} />
      {users.map(u => {
        const s = accountStats(model.byKind.trip, u.id, model.knownUser);
        const recorded = accountStats(model.books, u.id, model.knownUser).recorded;
        const cards = model.byKind.card.filter(b => b.trip.owner_id === u.id).length;
        const daily = dailyOf(model, u.id)?.live.length ?? 0;
        return (
          <Line key={u.id} icon={<UserFace model={model} id={u.id} />} title={u.display_name || u.email}
            onClick={() => go(`/admin/people/${u.id}`)}
            sub={[`開了 ${s.created.length} 趟`, cards && `${cards} 份帳單`, `記了 ${recorded} 筆`, daily && `日常 ${daily} 筆`, `最後使用 ${ago(u.last_active_at)}`].filter(Boolean).join(' · ')} />
        );
      })}
    </>
  );
}

const KINDS: { value: BookKind; label: string }[] =
  [{ value: 'trip', label: '旅遊' }, { value: 'card', label: '副卡' }, { value: 'home', label: '日常' }];

export function PersonPage({ model }: { model: Model }) {
  const { userId = '' } = useParams<{ userId: string }>();
  const [q, setQ] = useSearchParams();
  const go = useNavigate();
  const u = model.userById.get(userId);
  const audit = useAudit(!!u, { actor: userId, limit: 20 });
  const errors = useErrors(!!u, { user: userId, limit: 20 });
  if (!u) return <><Head title="人" fallback="/admin/people" /><None title="找不到這個人" /></>;

  const kind = KINDS.find(k => k.value === q.get('k'))?.value ?? 'trip';
  const mine = model.byKind[kind].filter(b => b.trip.owner_id === u.id)
    .sort((a, b) => b.trip.start_date.localeCompare(a.trip.start_date));
  const joined = kind === 'trip' ? accountStats(model.byKind.trip, u.id, model.knownUser).joined : [];
  return (
    <>
      <Head title={u.display_name || u.email || '（不明帳號）'} fallback="/admin/people" />
      <div className="kvs">
        <Kv k="帳號">{u.email ?? '—'}</Kv>
        <Kv k="最後使用">{ago(u.last_active_at)}</Kv>
        <Kv k="開始用">{fmtTime(u.created_at)}</Kv>
      </div>
      <div className="adm-tabs">
        <Seg options={KINDS} value={kind} onChange={k => setQ(k === 'trip' ? {} : { k }, { replace: true })} />
      </div>
      {kind !== 'home' && mine.length === 0 && <None title={{ trip: '沒有開過行程', card: '沒有副卡帳單' }[kind]} />}
      {kind === 'home' ? <DailyBooks key={u.id} model={model} userId={u.id} /> : kind === 'trip'
        ? mine.map(b => <TripLine key={b.trip.id} model={model} b={b} />)
        : mine.map(b => (
          <section key={b.trip.id} aria-label={b.trip.name}>
            <Sec title={b.trip.name} right={`${b.trip.start_date} – ${b.trip.end_date}`} />
            <BookRows model={model} b={b} />
          </section>
        ))}
      {joined.length > 0 && <Sec title={`別人開的，有這個人 · ${joined.length} 趟`} />}
      {joined.map(b => <TripLine key={b.trip.id} model={model} b={b} />)}
      <Sec title="最近改了什麼" />
      <AuditStart at={model.snap.audit_started_at} />
      <AuditList model={model} rows={audit.data} loading={audit.isLoading} error={audit.isError} showWhere />
      {(errors.data?.length ?? 0) > 0 && <Sec title="出錯的紀錄" />}
      {errors.data?.map(e => errorLine(model, e, go))}
    </>
  );
}
