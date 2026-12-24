/* 一本帳：旅遊、副卡帳單、家用共用同一套列法。含「刪掉的」與救回來。 */
import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useParams } from 'react-router-dom';
import { useToast } from '@/contexts/ToastContext';
import { calc, toSharedExpense } from '@/lib/summary';
import { memberLabel } from '@/lib/format';
import { familySettlementView, PAGE_STATE_LABEL } from '@/lib/admin/settlementView';
import { payLabel } from '@/lib/admin/audit';
import { ago, boundUserId, fmtTime, involves, recorderOf, sortForOverview } from '@/lib/admin/model';
import type { ExpenseWithSplits } from '@/types/database';
import { useAudit, useErrors, useRestore, type DeletedExpense } from './data';
import { kindOf, type Book, type Model } from './model';
import { errorLine } from './TodoPage';
import { AuditList, AuditStart, fnum, Head, Kv, Line, money, None, Sec } from './ui';

const memberNameIn = (b: Book) => (id: string) =>
  b.members.find(m => m.id === id)?.name ?? '（已不在行程裡的成員）';
const day = (iso: string) => `${+iso.slice(5, 7)}/${+iso.slice(8, 10)}`;

/** 台幣金額，跟家人畫面同一個算法；外幣原始金額另外帶 */
function amountOf(e: ExpenseWithSplits, b: Book) {
  const c = calc(e, b.trip, b.members);
  return {
    calc: c,
    twd: c.twdPending ? '？' : money(c.twdTotal),
    foreign: Number.isFinite(e.foreign_amount as number) && b.trip.currency !== 'TWD'
      ? `${b.trip.currency} ${fnum(e.foreign_amount!)}${c.twdFromRate ? '，用匯率換算' : ''}` : null,
  };
}

// ── 行程列表 ──────────────────────────────────────────────────────────────────

export function TripLine({ model, b }: { model: Model; b: Book }) {
  const go = useNavigate();
  const gone = b.trip.deleted_expense_count ?? 0;
  return (
    <Line title={b.trip.name} onClick={() => go(`/admin/trips/${b.trip.id}`)}
      sub={<>
        {b.statusLabel} · {b.expenses.length ? `${b.expenses.length} 筆帳` : '還沒有帳'} · {model.userName(b.trip.owner_id)} 開的
        {b.problemCount > 0 && <> · <span className="bad">{b.problemCount} 個問題</span></>}
        {gone > 0 && ` · 刪掉 ${gone} 筆`} · 最後動作 {ago(b.trip.last_activity_at)}
      </>} />
  );
}

export function TripsPage({ model }: { model: Model }) {
  /* 只照看得到的「幾個問題」排；近期出錯幾次這裡不顯示，就不拿來排 */
  const list = sortForOverview(model.byKind.trip.map(b => ({ ...b, anomalyCount: b.problemCount })));
  if (!list.length) return <None title="還沒有任何行程" />;
  return <><Sec title={`全部 ${list.length} 趟`} />{list.map(b => <TripLine key={b.trip.id} model={model} b={b} />)}</>;
}

// ── 帳目 ──────────────────────────────────────────────────────────────────────

function ExpenseLine({ model, b, e, explain }: { model: Model; b: Book; e: ExpenseWithSplits; explain: boolean }) {
  const name = memberNameIn(b);
  const { calc: c, twd, foreign } = amountOf(e, b);
  const parts = toSharedExpense(e, b.members).parts ?? [];
  const card = e.card_id ? model.cardById.get(e.card_id) : undefined;
  const issues = b.health.filter(i => i.expenseId === e.id && i.level === 'problem');
  const tags = [
    e.settled_on_spot && '當場就清了', e.is_sponsor && '贊助',
    e.expense_type === 'personal' && '自己的', e.expense_type === 'individual' && '各付各的',
    e.individual_member_id && '只算一個人',
  ].filter(Boolean).join(' · ');
  return (
    <Line icon={e.category_emoji} title={e.title || '（沒有品項名稱）'} right={twd}
      sub={[day(e.expense_date), `${name(e.payer_member_id)} 付的`,
        card ? `${card.nickname}${card.last4 ? ` ${card.last4}` : ''}` : payLabel(e.payment_method, e.payment_label), foreign].filter(Boolean).join(' · ')}
      extra={<>
        <span className="s">
          分給 {parts.length} 人：{parts.length === 0 ? '（沒有人）'
            : parts.map(id => `${name(id)} ${c.shares[id] == null ? '？' : money(c.shares[id]!)}`).join('、')}
          {tags && ` · ${tags}`}
        </span>
        <span className="s">
          {model.userName(recorderOf(e, b.trip, model.knownUser))} 記於 {fmtTime(e.created_at)}
          {e.updated_at && e.updated_at !== e.created_at && ` · 改過 ${fmtTime(e.updated_at)}`}
        </span>
        {/* 行程頁最上面已經逐條寫了，這裡只標是哪一列；帳單與家用沒有那一段，直接寫原因 */}
        {explain ? issues.map((i, k) => <span key={k} className="s bad">{i.text}</span>)
          : issues.length > 0 && <span className="s bad">{issues.length} 個問題</span>}
      </>} />
  );
}

/** 總額＋每一筆＋刪掉的 */
export function BookRows({ model, b, filterable }: { model: Model; b: Book; filterable?: boolean }) {
  const [who, setWho] = useState<string | null>(null);
  const [ask, setAsk] = useState<DeletedExpense | null>(null);
  const view = useMemo(() => familySettlementView(b.trip, b.expenses, b.confirmed), [b]);
  const kind = kindOf(b);
  const list = useMemo(() => {
    const m = who ? b.members.find(x => x.id === who) : undefined;
    return (m ? b.expenses.filter(e => involves(e, m.id, boundUserId(m, b.trip))) : [...b.expenses])
      .sort((x, y) => y.expense_date.localeCompare(x.expense_date) || y.created_at.localeCompare(x.created_at));
  }, [b, who]);
  const gone = model.deletedByBook.get(b.trip.id) ?? [];
  return (
    <>
      <div className="statcard">
        <div className="tot">
          <span>{{ trip: '總花費', card: '這期刷了', home: '實際付了' }[kind]}</span>
          <span className="totright"><b className="money">{money(view.total)}</b></span>
        </div>
        {view.unsettledCount > 0 && <div className="warnline">還有 {view.unsettledCount} 筆沒算進去</div>}
      </div>
      <Sec title={`帳 · ${list.length} 筆`} />
      {filterable && b.members.length > 1 && (
        <div className="chips px-[14px] pt-2" role="group" aria-label="依成員篩選">
          <button className={`chip${who == null ? ' on' : ''}`} aria-pressed={who == null} onClick={() => setWho(null)}>全部</button>
          {b.members.map(m => (
            <button key={m.id} className={`chip${who === m.id ? ' on' : ''}`} aria-pressed={who === m.id}
                    onClick={() => setWho(who === m.id ? null : m.id)}>{m.name}</button>
          ))}
        </div>
      )}
      {list.length === 0 && <None title="還沒有帳" />}
      {list.map(e => <ExpenseLine key={e.id} model={model} b={b} e={e} explain={!filterable} />)}
      {gone.length > 0 && <Sec title={`刪掉的 · ${gone.length} 筆`} />}
      {gone.map(e => (
        <Line key={e.id} icon={e.category_emoji} title={e.title || '（沒有品項名稱）'} titleClass="gone"
          sub={`${amountOf(e, b).twd} · ${e.deleted_by ? `${model.userName(e.deleted_by)}在 ` : ''}${fmtTime(e.deleted_at)} 刪掉`}
          action={<button className="clearbtn" aria-label={`救回${e.title || '沒有品項名稱的那筆'}`} onClick={() => setAsk(e)}>救回來</button>} />
      ))}
      {ask && <RestoreDialog model={model} b={b} e={ask} onClose={() => setAsk(null)} />}
    </>
  );
}

function RestoreDialog({ model, b, e, onClose }: { model: Model; b: Book; e: DeletedExpense; onClose: () => void }) {
  const restore = useRestore();
  const { toast } = useToast();
  const settled = b.trip.status === 'settled' || b.trip.status === 'archived';
  const go = () => restore.mutate(e.id, {
    onSuccess: n => { toast(n === 1 ? '救回來了' : '這筆已經在帳裡了'); onClose(); },
    onError: () => toast('沒有救回來，等一下再按一次'),
  });
  return createPortal(
    <>
      <div className="scrim" onClick={onClose} />
      <div className="dlgwrap">
        <div className="dlg" role="dialog" aria-modal="true" aria-label="救回來" style={{ overflowWrap: 'anywhere', width: 'min(394px, calc(100% - 36px))' }}>
          <p className="dlgt">救回「{e.title || '沒有品項名稱的那筆'}」？</p>
          <p className="dlgs">{amountOf(e, b).twd} 會回到{model.userName(b.trip.owner_id)}的「{b.trip.name}」。</p>
          {!!e.lost_members?.length && (
            <p className="dlgs" style={{ color: 'var(--out)' }}>
              {e.lost_members.join('、')}後來被移出這一趟，救回來不會有{e.lost_members.length > 1 ? '他們' : '這個人'}的份，金額可能對不起來。
            </p>
          )}
          {settled && <p className="dlgs" style={{ color: 'var(--out)' }}>這趟已經結算過，救回來之後誰給誰多少會變，記得跟大家說一聲。</p>}
          <div className="dlgrow">
            <button className="btn qt" onClick={onClose}>取消</button>
            <button className="btn" disabled={restore.isPending} onClick={go}>救回來</button>
          </div>
        </div>
      </div>
    </>,
    document.body,
  );
}

// ── 一趟行程 ──────────────────────────────────────────────────────────────────

export function TripDetail({ model }: { model: Model }) {
  const { tripId } = useParams<{ tripId: string }>();
  const b = tripId ? model.bookById.get(tripId) : undefined;
  if (!b) return <><Head title="行程" fallback="/admin/trips" /><None title="找不到這趟行程" sub="可能已經整趟刪掉了" /></>;
  return <TripDetailBody model={model} b={b} />;
}

function TripDetailBody({ model, b }: { model: Model; b: Book }) {
  const go = useNavigate();
  const audit = useAudit(true, { trip: b.trip.id, limit: 100 });
  const errors = useErrors(true, { trip: b.trip.id, limit: 50 });
  const t = b.trip;
  const one = !t.end_date || t.end_date === t.start_date;
  return (
    <>
      <Head title={t.name} fallback="/admin/trips" />
      <div className="kvs">
        <Kv k="誰開的">{model.userName(t.owner_id)}</Kv>
        <Kv k="日期">{t.start_date}{one ? '' : ` – ${t.end_date}`} · {b.statusLabel}</Kv>
        {t.currency !== 'TWD' && (
          <Kv k="現金匯率">{t.cash_rate_twd && t.cash_rate_foreign
            ? `${fnum(Number(t.cash_rate_twd))} 台幣 ＝ ${fnum(Number(t.cash_rate_foreign))} ${t.currency}` : '還沒設'}</Kv>
        )}
      </div>
      <HealthSection b={b} />
      <BookRows model={model} b={b} filterable />
      <SettlementSection b={b} />
      <MembersSection model={model} b={b} />
      <Sec title="誰改了什麼" />
      <AuditStart at={model.snap.audit_started_at} />
      <AuditList model={model} rows={audit.data} loading={audit.isLoading} error={audit.isError} showWhere={false} />
      {(errors.data?.length ?? 0) > 0 && <Sec title="出錯的紀錄" />}
      {errors.data?.map(e => errorLine(model, e, go))}
    </>
  );
}

function HealthSection({ b }: { b: Book }) {
  if (!b.health.length) return null;
  const sorted = [...b.health].sort((x, y) => (x.level === y.level ? 0 : x.level === 'problem' ? -1 : 1));
  return (
    <>
      <Sec title="要留意的帳" right={b.problemCount ? `${b.problemCount} 個問題` : undefined} />
      {sorted.map((i, k) => (
        <Line key={k} title={`${i.level === 'problem' ? '問題' : '提醒'} · ${i.where}`}
              titleClass={i.level === 'problem' ? 'bad' : ''} sub={i.text} />
      ))}
    </>
  );
}

function MembersSection({ model, b }: { model: Model; b: Book }) {
  return (
    <>
      <Sec title={`成員 ${b.members.length} 人`} />
      {/* 只有行程建立者能記帳，成員大多沒有帳號；沒綁帳號是正常狀態，照實寫、不算問題 */}
      {b.members.map(m => {
        const uid = boundUserId(m, b.trip);
        const u = uid ? model.userById.get(uid) : undefined;
        const n = uid ? b.expenses.filter(e => recorderOf(e, b.trip, model.knownUser) === uid).length : 0;
        return (
          <Line key={m.id} title={memberLabel(m)}
            sub={uid
              ? `${uid === b.trip.owner_id ? '行程建立者' : '有帳號'}（${u?.email ?? model.userName(uid)}） · 最後使用 ${ago(u?.last_active_at)} · 記了 ${n} 筆`
              : '沒有帳號（由建立者代記）'} />
        );
      })}
    </>
  );
}

function SettlementSection({ b }: { b: Book }) {
  const name = memberNameIn(b);
  const v = useMemo(() => familySettlementView(b.trip, b.expenses, b.confirmed), [b]);
  return (
    <section aria-label="結算">
      <Sec title="結算（跟家人手機上看到的相同）" />
      <p className="info text-sub">
        {PAGE_STATE_LABEL[v.pageState]}
        {v.confirmedAt && ` · 最近一次確認結算 ${fmtTime(v.confirmedAt)}`}
      </p>
      {v.stale && (
        <p className="info text-sub" style={{ color: 'var(--out)' }}>
          確認結算之後帳又被改過，已確認的轉帳金額跟現在的帳對不上
          {v.staleShownToFamily ? '（家人畫面上有提示）' : '（家人畫面上沒有提示）'}
        </p>
      )}
      {v.tx.length === 0 && <Line title="大家剛好打平，不用轉帳" />}
      {v.tx.map((t, k) => {
        const item = v.pageState === 'partial'
          ? v.items.find(i => i.from_member_id === t.from && i.to_member_id === t.to) : undefined;
        return (
          <Line key={k} title={`${name(t.from)} → ${name(t.to)}`} right={money(t.amount)}
                sub={item ? (item.is_cleared ? '已付清' : '還沒付') : undefined} />
        );
      })}
      <p className="info text-sub">
        照現在的帳：{b.members.map(m => {
          const n = v.net[m.id] ?? 0;
          return `${m.name}${n > 0 ? `可以拿回 ${money(n)}` : n < 0 ? `要給出 ${money(-n)}` : '打平'}`;
        }).join('、')}
      </p>
    </section>
  );
}
