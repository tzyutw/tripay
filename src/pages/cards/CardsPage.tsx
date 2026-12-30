/* S-09 卡片管理：列表、加主卡、加副卡、編輯、刪除。照 Tripay_原型.html 的 renderS09()。
   右上的 ＋ 只加主卡；副卡在自己的主卡底下加，才不會選錯主卡。 */
import { useTopOnOpen } from '@/hooks/useTopOnOpen';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Icon } from '@/components/Icon';
import Bar from './Bar';
import ReadError from '@/components/shared/ReadError';
import { CardName, PersonAvatar } from '@/components/shared/PersonBits';
import { useToast } from '@/contexts/ToastContext';
import {
  cardDeleteStats, cardFormError, deleteCard, isClosed, primaryCards, refreshCards, rehomeUnfinished, saveCard, subCardsOf,
  useCards, usePeople, useStatements, type CardForm,
} from '@/lib/cards';
import { dueText } from '@/lib/statement';
import {
  guardedWrite, isOffline, MSG_DELETE_FAIL, MSG_NO_CARD_B, MSG_NO_CARD_T, MSG_READ_FAIL_CARDS_T, MSG_REHOME_HALF, MSG_REHOME_ROW, MSG_SAVE_FAIL, MSG_SAVE_OFFLINE,
} from '@/lib/messages';
import type { Card } from '@/types/database';

/** card＝編輯中的卡（新增時是 null）；parentId＝新增副卡時的主卡 */
interface Editing extends CardForm { card: Card | null; parentId: string | null; err: string }

/* 改結帳日要把那張卡的帳一筆筆搬到新的月份，比一般存檔久 */
const SAVE_MS = 90_000;

export default function CardsPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { toast } = useToast();
  const qPeople = usePeople(), qCards = useCards(), qSts = useStatements();
  const people = qPeople.data ?? [], cards = qCards.data ?? [], sts = qSts.data ?? [];
  const [f, setF] = useState<Editing | null>(null);
  useTopOnOpen(f && 'form');
  const [del, setDel] = useState<string | null>(null);       // 刪除框裡打的字；null＝沒打開

  const patch = (p: Partial<Editing>) => setF(x => x && { ...x, ...p, err: '' });
  const close = () => { setDel(null); setF(null); };
  const fail = (msg: string) => (e: unknown) => {
    console.error(e);
    refreshCards(qc);          // 做到一半斷線時，畫面要照資料庫真正的樣子
    toast(isOffline(e) && msg !== MSG_REHOME_HALF ? MSG_SAVE_OFFLINE : msg);
  };
  const save = useMutation<void, unknown, Editing>({
    mutationFn: guardedWrite((x: Editing) => saveCard(x.card, x.parentId, x), SAVE_MS),
    onSuccess: (_, x: Editing) => {
      refreshCards(qc); close();
      const kept = sts.filter(st => st.card_id === x.card?.id && isClosed(st)).length;
      if (x.card && kept && x.card.statement_day !== (x.day.trim() ? +x.day : 31)) toast(`存好了。結算過的 ${kept} 個月維持原樣`);
    },
    onError: (e, x: Editing) => fail(x.card && rehomeUnfinished(x.card.id) ? MSG_REHOME_HALF : MSG_SAVE_FAIL)(e),
  });
  const remove = useMutation({
    mutationFn: guardedWrite((c: Card) => deleteCard(c), SAVE_MS),
    onSuccess: () => { refreshCards(qc); close(); toast('刪掉了'); },
    onError: fail(MSG_DELETE_FAIL),
  });

  const add = (parentId: string | null) => setF({
    card: null, parentId, nickname: '', last4: '', day: '', err: '',
    /* 主卡多半是同一個人的；副卡一定要自己選 */
    holderId: parentId ? null : primaryCards(cards)[0]?.holder_person_id ?? null,
  });
  const edit = (c: Card) => setF({
    card: c, parentId: c.parent_card_id, nickname: c.nickname, last4: c.last4 ?? '', holderId: c.holder_person_id,
    day: c.parent_card_id || c.statement_day >= 31 ? '' : String(c.statement_day), err: '',
  });

  if (qPeople.isError || qCards.isError || qSts.isError) return (
    <div className="min-h-screen bg-bg flex flex-col">
      <Bar title="卡片管理" onBack={() => navigate(-1)} />
      <ReadError title={MSG_READ_FAIL_CARDS_T} onRetry={() => { qPeople.refetch(); qCards.refetch(); qSts.refetch(); }} />
    </div>
  );
  if (qPeople.isLoading || qCards.isLoading || qSts.isLoading) return <div className="spin"><i /></div>;

  if (f) {
    const parent = cards.find(c => c.id === f.parentId);
    const k = f.card && cardDeleteStats(f.card, cards, sts);
    return (
      <div className="min-h-screen bg-bg flex flex-col">
        <Bar title={f.card ? '編輯卡片' : parent ? '新增副卡' : '新增主卡'} onBack={() => { if (!save.isPending) close(); }} close />
        {parent && <div className="sec cardsec">主卡：<CardName card={parent} /></div>}
        <div style={{ paddingTop: 12 }}>
          <div className="fld">
            <label className="fieldrow"><span className="lbl">暱稱</span>
              <input type="text" value={f.nickname} autoComplete="off"
                placeholder={parent ? '例如：小美的副卡' : '例如：玉山主卡'}
                onChange={e => patch({ nickname: e.target.value })} /></label>
          </div>
          <div className="fld">
            <span className="lbl">誰的卡？</span>
            {people.length ? (
              <div className="chips tapgap">
                {people.map(p => (
                  <button key={p.id} className={`chip tapchip${f.holderId === p.id ? ' on' : ''}`} aria-pressed={f.holderId === p.id}
                    onClick={() => patch({ holderId: p.id })}>
                    <span className="mtag"><PersonAvatar id={p.id} people={people} size={20} /><span className="cn">{p.name}</span></span>
                  </button>
                ))}
              </div>
            ) : (
              <button className="rowb" onClick={() => navigate('/people')}>
                <span className="flex-1 text-body">通訊錄還沒有人，先去加</span><Icon name="next" size={16} />
              </button>
            )}
          </div>
          {!f.parentId && (
            <div className="fld">
              <label className="fieldrow"><span className="lbl">結帳日</span>
                <input type="text" inputMode="numeric" value={f.day} placeholder="月底" autoComplete="off"
                  onChange={e => patch({ day: e.target.value })} /><span className="unit">號</span></label>
              <p className="hint">銀行每個月哪一天結帳？例如 15 號，那 8/16–9/15 刷的都算 9 月帳單</p>
            </div>
          )}
          <div className="fld">
            <label className="fieldrow"><span className="lbl">末四碼</span>
              <input type="text" inputMode="numeric" value={f.last4} placeholder="選填" autoComplete="off"
                onChange={e => patch({ last4: e.target.value })} /></label>
            {f.err && <p className="err" role="alert">{f.err}</p>}
          </div>
        </div>
        <div className="btnrow">
          <button className="btn gh" disabled={save.isPending} onClick={close}>取消</button>
          <button className="btn" disabled={save.isPending} onClick={() => {
            const err = cardFormError(f, Boolean(f.parentId));
            if (err) setF({ ...f, err }); else save.mutate(f);
          }}>{save.isPending ? '存檔中…' : '存起來'}</button>
        </div>
        {f.card && (
          <div className="delrow">
            <button className="tapx" style={{ color: 'inherit' }} onClick={() => setDel('')}><span>刪除這張卡</span></button>
          </div>
        )}
        {del !== null && f.card && k && createPortal(
          <div className="fixed inset-0" style={{ zIndex: 70 }}>
            <div className="scrim" onClick={() => setDel(null)} />
            <div className="dlgwrap">
              <div className="dlg" role="dialog" aria-label="刪除卡片">
                <p className="dlgt cn">刪除「{f.card.nickname}」？</p>
                <p className="dlgs">刪掉就<b>救不回來</b>，會一起刪掉：</p>
                <ul className="dlglist">
                  {f.card.parent_card_id
                    ? <li>這張卡在 <b>{k.months}</b> 個月裡的 <b>{k.count}</b> 筆消費</li>
                    : <>
                      <li><b>{k.months}</b> 個月的帳單、<b>{k.count}</b> 筆消費</li>
                      {k.subs > 0 && <li>底下 <b>{k.subs}</b> 張副卡</li>}
                    </>}
                </ul>
                <p className="dlgs">請輸入「刪除」兩個字</p>
                <input type="text" className="dlginput" value={del} placeholder="刪除" autoComplete="off"
                  aria-label="輸入刪除兩個字" onChange={e => setDel(e.target.value)} />
                <div className="dlgrow">
                  <button className="btn qt" onClick={() => setDel(null)}>算了，留著</button>
                  <button className="btn dg" disabled={del.trim() !== '刪除' || remove.isPending}
                    onClick={() => remove.mutate(f.card as Card)}>{remove.isPending ? '刪除中…' : '刪除'}</button>
                </div>
              </div>
            </div>
          </div>, document.body)}
      </div>
    );
  }

  const row = (c: Card) => (
    <button key={c.id} className="rowb" onClick={() => edit(c)}>
      <PersonAvatar id={c.holder_person_id} people={people} />
      <span className="flex-1 min-w-0">
        <span className="cardline"><CardName card={c} /></span>
        <span className="s">
          {c.parent_card_id ? `副卡 · ${people.find(p => p.id === c.holder_person_id)?.name ?? '還沒選是誰的'}` : `主卡 · ${dueText(c.statement_day)}`}
        </span>
        {rehomeUnfinished(c.id) && <span className="s" style={{ color: 'var(--out)' }}>{MSG_REHOME_ROW}</span>}
      </span>
      <Icon name="next" size={16} />
    </button>
  );
  const ps = primaryCards(cards);
  return (
    <div className="min-h-screen bg-bg flex flex-col">
      <Bar title="卡片管理" onBack={() => navigate(-1)}
        right={<button className="ic2" aria-label="加一張主卡" onClick={() => add(null)}><Icon name="add" size={20} /></button>} />
      {!ps.length ? <div className="empty"><p>{MSG_NO_CARD_T}</p><p>{MSG_NO_CARD_B}</p></div> : (
        <div style={{ paddingTop: 12 }}>
          {ps.map(p => (
            <div className="cardgrp" key={p.id}>
              {row(p)}
              <div className="subs">
                {subCardsOf(cards, p.id).map(row)}
                <button className="rowb addsub" onClick={() => add(p.id)}><Icon name="add" size={16} /> 加副卡</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
