/* 「哪一位是你？」。行程和通訊錄都推不出來才會出現（見 lib/self.ts） */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Avatar from '@/components/shared/Avatar';
import { useToast } from '@/contexts/ToastContext';
import { answerSelf, type SelfChoice } from '@/lib/self';
import { guardedWrite, isOffline, MSG_SAVE_FAIL, MSG_SAVE_OFFLINE } from '@/lib/messages';

export const WHO_T = '哪一位是你？';
/** 名單本身。行程頁放在彈窗裡，標題由彈窗給 */
export function SelfChips({ ask, onNone }: { ask: SelfChoice[]; onNone?: () => void }) {
  const qc = useQueryClient(), { toast } = useToast();
  const pick = useMutation({
    mutationFn: guardedWrite((c: SelfChoice) => answerSelf(c, qc)),
    onError: e => { console.error(e); toast(isOffline(e) ? MSG_SAVE_OFFLINE : MSG_SAVE_FAIL); },
  });
  return <>
    <div className="chips tapgap">{ask.map((c, i) => (
      <button className="chip tapchip" key={c.members[0].id} disabled={pick.isPending} onClick={() => pick.mutate(c)}>
        <span className="mtag"><Avatar emoji={c.emoji} name={c.name} index={i} size={20} /><span className="cn">{c.name}</span></span></button>))}</div>
    {onNone && <button className="btn qt" style={{ marginTop: 14 }} disabled={pick.isPending} onClick={onNone}>都不是我</button>}
  </>;
}

export default function WhoAreYou({ ask, why, onNone }: { ask: SelfChoice[]; /** 為什麼要問 */ why: string; onNone?: () => void }) {
  return <>
    <h1 className="txtitle">{WHO_T}</h1>
    <p className="txsub">{why}</p>
    <div className="fld"><SelfChips ask={ask} onNone={onNone} /></div>
  </>;
}
