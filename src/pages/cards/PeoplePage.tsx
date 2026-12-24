/* S-08 通訊錄。文案與排序照 Tripay_原型.html 的 renderS08()。
   不放刪除：持卡人被移除時卡片怎麼辦還沒有定案。 */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Icon } from '@/components/Icon';
import Bar from './Bar';
import ReadError from '@/components/shared/ReadError';
import { PersonAvatar } from '@/components/shared/PersonBits';
import { useToast } from '@/contexts/ToastContext';
import { refreshCards, savePerson, useCards, usePeople, useTripPeople } from '@/lib/cards';
import { usePersonLink } from '@/lib/myCards';
import { guardedWrite, isOffline, MSG_READ_FAIL_PEOPLE_T, MSG_SAVE_FAIL, MSG_SAVE_OFFLINE } from '@/lib/messages';
import type { Person } from '@/types/database';

/** 有副卡的人才有：讓他用自己的帳號看。讀不到狀態（資料庫還沒開）就不放 */
function AccountRow({ id, name }: { id: string; name: string }) {
  const navigate = useNavigate(), link = usePersonLink(id);
  return link.data ? <button className="rowb" onClick={() => navigate(`/people/${id}/account`)}><span className="mid"><span className="t">{link.data.linked ? `${name}的帳號` : `讓${name}自己看副卡`}</span>
    {link.data.linked && <span className="s">{link.data.email}</span>}</span><Icon name="next" size={16} /></button> : null;
}

/** 'new'＝正在加人；其他值＝正在改名的那個人 */
type Editing = { id: string; name: string; err: string } | null;

export default function PeoplePage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { toast } = useToast();
  const people = usePeople(), cards = useCards(), trips = useTripPeople();
  const [ed, setEd] = useState<Editing>(null);

  const save = useMutation({
    mutationFn: guardedWrite((v: { id: string | null; name: string }) => savePerson(v.id, v.name)),
    onSuccess: () => { setEd(null); refreshCards(qc); },
    onError: e => { console.error(e); toast(isOffline(e) ? MSG_SAVE_OFFLINE : MSG_SAVE_FAIL); },
  });

  const list = people.data ?? [];
  const stats = (p: Person) => ({
    /* 旅遊成員還沒連到通訊錄的（person_id 空的）用名字認 */
    trips: (trips.data ?? []).filter(t => t.trip_members.some(m => m.person_id ? m.person_id === p.id : m.name === p.name)).length,
    cards: (cards.data ?? []).filter(c => c.holder_person_id === p.id).length,
  });
  const sorted = list.map(p => ({ p, s: stats(p) }))
    .sort((a, b) => b.s.trips - a.s.trips || a.p.name.localeCompare(b.p.name, 'zh-Hant'));

  function submit() {
    if (!ed) return;
    const name = ed.name.trim(), id = ed.id === 'new' ? null : ed.id;
    /* 名字沒變就不擋：從舊行程帶進來的通訊錄可能本來就有兩個同名、不同圖示的人 */
    if (id && list.find(p => p.id === id)?.name === name) { setEd(null); return; }
    const err = !name ? '名字還沒填'
      : list.some(p => p.name === name && p.id !== id) ? `通訊錄裡已經有 ${name} 了` : '';
    if (err) { setEd({ ...ed, err }); return; }
    save.mutate({ id, name });
  }

  /* 加人與改名是同一塊表單，只差在哪裡出現、按鈕寫什麼 */
  const form = ed && (
    <>
      <label className="fieldrow">
        <span className="lbl">名字</span>
        <input type="text" value={ed.name} autoComplete="off"
          placeholder={ed.id === 'new' ? '例如：小美' : undefined}
          onChange={e => setEd({ ...ed, name: e.target.value, err: '' })} />
      </label>
      {ed.id !== 'new' && <p className="hint">改這裡不會改到已經記過的帳</p>}
      {ed.id !== 'new' && (cards.data ?? []).some(c => c.parent_card_id && c.holder_person_id === ed.id) && <AccountRow id={ed.id} name={list.find(p => p.id === ed.id)?.name ?? ''} />}
      {ed.err && <p className="err" role="alert">{ed.err}</p>}
      <div className="flex gap-2 mt-[10px]">
        <button className="btn qt" onClick={() => setEd(null)}>取消</button>
        <button className="btn" disabled={save.isPending} onClick={submit}>
          {save.isPending ? '存檔中…' : ed.id === 'new' ? '加進來' : '存起來'}
        </button>
      </div>
    </>
  );

  const failed = people.isError || cards.isError || trips.isError;
  const loading = people.isLoading || cards.isLoading || trips.isLoading;
  return (
    <div className="min-h-screen bg-bg flex flex-col">
      <Bar title="通訊錄" onBack={() => navigate(-1)} right={
        <button className="ic2" aria-label="加人" disabled={failed || loading}
          onClick={() => setEd({ id: 'new', name: '', err: '' })}><Icon name="add" size={20} /></button>} />
      {failed ? (
        <ReadError title={MSG_READ_FAIL_PEOPLE_T} onRetry={() => { people.refetch(); cards.refetch(); trips.refetch(); }} />
      ) : loading ? <div className="spin"><i /></div> : (
        <>
          {ed?.id === 'new' && <div className="fld" style={{ paddingTop: 12 }}>{form}</div>}
          {!list.length && !ed && (
            <div className="empty"><p>通訊錄還沒有人。</p><p>按右上角把會一起用卡的人加進來</p></div>
          )}
          <div className="gap" style={{ margin: '12px 14px 18px' }}>
            {sorted.map(({ p, s }) => (
              <div key={p.id}>
                <button className="rowb" aria-expanded={ed?.id === p.id}
                  onClick={() => setEd({ id: p.id, name: p.name, err: '' })}>
                  <PersonAvatar id={p.id} people={list} />
                  <span className="flex-1 min-w-0">
                    <span className="trunc text-body font-semibold">{p.name}</span>
                    <span className="s">
                      {[s.trips ? `${s.trips} 趟旅遊` : '', s.cards ? `${s.cards} 張卡` : ''].filter(Boolean).join(' · ') || '還沒用到'}
                    </span>
                  </span>
                  <Icon name={ed?.id === p.id ? 'up' : 'next'} size={16} />
                </button>
                {ed?.id === p.id && <div style={{ padding: '6px 0 14px' }}>{form}</div>}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
