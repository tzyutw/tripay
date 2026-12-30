/* 後台共用的小元件。樣式接全站同一套（.exprow／.listhd／.empty），見 admin.css */
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon } from '@/components/Icon';
import CatEmoji from '@/components/shared/CatEmoji';
import Avatar from '@/components/shared/Avatar';
import { fmtTime } from '@/lib/admin/model';
import { auditVerb, type AuditRow } from '@/lib/admin/audit';
import { auditEntries, whereOf, type Model } from './model';

/* 負號後面黏一個不可斷的零寬字元，窄螢幕才不會把「−」留在上一行 */
export const money = (v: number) =>
  `${v < 0 ? '−\u2060' : ''}$${Math.abs(Math.round(v)).toLocaleString('en-US')}`;
export const fnum = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 2 });

export const Sec = ({ title, right }: { title: string; right?: ReactNode }) =>
  <div className="listhd"><span>{title}</span>{right != null && <span>{right}</span>}</div>;

export const None = ({ title, sub }: { title: string; sub?: string }) =>
  <div className="empty"><p>{title}</p>{sub && <p>{sub}</p>}</div>;

export const Kv = ({ k, children }: { k: string; children: ReactNode }) =>
  <div className="kv"><span>{k}</span><b>{children}</b></div>;

/** 一列。有 onClick 才是按鈕、才有右邊的箭頭——看起來能按的就真的能按 */
export function Line({ icon, title, titleClass, sub, extra, right, action, onClick }: {
  icon?: ReactNode; title: ReactNode; titleClass?: string; sub?: ReactNode; extra?: ReactNode;
  right?: ReactNode; action?: ReactNode; onClick?: () => void;
}) {
  const body = (
    <>
      {icon != null && <span className="ic">{typeof icon === 'string' ? <CatEmoji emoji={icon} /> : icon}</span>}
      <span className="mid">
        <span className={`t${titleClass ? ' ' + titleClass : ''}`}>{title}</span>
        {sub != null && <span className="s">{sub}</span>}
        {extra}
      </span>
      {right != null && <span className="a money">{right}</span>}
      {action}
      {onClick && <Icon name="next" size={16} />}
    </>
  );
  return onClick
    ? <button className="exprow" onClick={onClick}>{body}</button>
    : <div className="exprow">{body}</div>;
}

export const UserFace = ({ model, id }: { model: Model; id: string }) =>
  <Avatar name={model.userName(id)} index={[...model.userById.keys()].indexOf(id)} />;

/** 內頁的標題列。從網址直接進來時沒有上一頁，退到指定的那一頁 */
export function Head({ title, fallback }: { title: string; fallback: string }) {
  const navigate = useNavigate();
  const back = () => ((window.history.state?.idx ?? 0) > 0 ? navigate(-1) : navigate(fallback, { replace: true }));
  return (
    <div className="bar">
      <button className="ic2" aria-label="返回" onClick={back}><Icon name="back" size={20} /></button>
      <span className="ttl">{title}</span>
      <span style={{ width: 40, flex: 'none' }} />
    </div>
  );
}

export function AuditList({ model, rows, loading, error, showWhere }: {
  model: Model; rows: AuditRow[] | undefined; loading: boolean; error: boolean; showWhere: boolean;
}) {
  if (loading) return <div className="spin"><i /></div>;
  if (error) return <None title="讀不到紀錄" sub="等一下再打開一次" />;
  const { entries, tripName } = auditEntries(model, rows);
  if (!entries.length) return <None title="還沒有紀錄" />;
  return (
    <>
      {entries.map(e => (
        <Line key={e.key}
          title={`${model.userName(e.actor)} ${auditVerb(e)}「${e.title}」`}
          sub={[fmtTime(e.at), showWhere && e.target !== '行程' && e.target !== '結算' && e.tripId
            ? whereOf(model, e.tripId, tripName(e.tripId)) : e.target === '日常' ? '日常' : ''].filter(Boolean).join(' · ')}
          extra={e.changes.map((c, i) => (
            <span key={i} className="s chg">
              {e.action === '新增' ? <>{c.field}：<b>{c.after}</b></> : <>{c.field}：{c.before} 改成 <b>{c.after}</b></>}
            </span>
          ))} />
      ))}
    </>
  );
}

export const AuditStart = ({ at }: { at: string | null }) => (
  <p className="info text-sub">
    {at ? `紀錄從 ${fmtTime(at)} 開始，之前的沒有。` : '紀錄還沒開始。'}
  </p>
);
