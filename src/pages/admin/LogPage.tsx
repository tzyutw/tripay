/* 紀錄：誰改了什麼／出錯的 */
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAudit, type ErrorRow, type Extras } from './data';
import type { Model } from './model';
import { errorLine, guestLine } from './TodoPage';
import { AuditList, AuditStart, None } from './ui';

export function LogPage({ model, extras, errors }: { model: Model; extras: Extras | undefined; errors: ErrorRow[] | undefined }) {
  const [q, setQ] = useSearchParams();
  const err = q.get('k') === 'err';
  return (
    <>
      <div className="chips px-[14px] pt-3" role="group" aria-label="看哪一種紀錄">
        <button className={`chip${err ? '' : ' on'}`} aria-pressed={!err} onClick={() => setQ({}, { replace: true })}>誰改了什麼</button>
        <button className={`chip${err ? ' on' : ''}`} aria-pressed={err} onClick={() => setQ({ k: 'err' }, { replace: true })}>出錯的</button>
      </div>
      {err ? <Errors model={model} extras={extras} errors={errors} /> : <Changes model={model} />}
    </>
  );
}

function Changes({ model }: { model: Model }) {
  const [limit, setLimit] = useState(200);
  const audit = useAudit(true, { limit });
  return (
    <>
      <AuditStart at={model.snap.audit_started_at} />
      <AuditList model={model} rows={audit.data} loading={audit.isLoading} error={audit.isError} showWhere />
      {(audit.data?.length ?? 0) >= limit && limit < 1000 && (
        <div className="act"><button className="btn qt" onClick={() => setLimit(l => Math.min(1000, l + 200))}>再往前看</button></div>
      )}
    </>
  );
}

function Errors({ model, extras, errors }: { model: Model; extras: Extras | undefined; errors: ErrorRow[] | undefined }) {
  const go = useNavigate();
  const all = [
    ...(errors ?? []).map(e => ({ at: e.occurred_at ?? e.at, el: errorLine(model, e, go) })),
    ...(extras?.guests ?? []).map(g => ({ at: g.last_at, el: guestLine(g, go) })),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return all.length ? <>{all.map(x => x.el)}</> : <None title="沒有出錯的紀錄" />;
}
