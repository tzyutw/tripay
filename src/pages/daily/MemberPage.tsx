/* 開這個家的人：邀一位家人用自己的帳號一起記，或解除。 */
import { Navigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import AccountLink from '@/components/shared/AccountLink';
import ReadError from '@/components/shared/ReadError';
import { MSG_READ_FAIL_LINK_T } from '@/lib/messages';
import type { Household } from '@/lib/household/types';
import { newHomeInvite, unlinkMember, useMemberLink } from '@/lib/household/invite';
import { spaced } from '@/lib/household/ledger';
import { useBack } from '@/lib/household/hooks';
import { Face, memberOf, TitleBar } from '@/components/household/bits';

export default function MemberPage({ H }: { H: Household }) {
  const { id = '' } = useParams(), qc = useQueryClient(), back = useBack('/daily/family'), link = useMemberLink(id);
  if (H.owner !== H.me || id === H.me || !H.members.some(m => m.id === id)) return <Navigate to="/daily/family" replace />;
  const { name } = memberOf(H, id), nm = spaced(name).trim();
  if (!link.data) return <div className="hh hhpage"><TitleBar title={`${name}的帳號`} onBack={back} />
    {link.isPending ? <div className="spin"><i /></div> : <ReadError title={MSG_READ_FAIL_LINK_T} onRetry={() => link.refetch()} />}</div>;
  return <AccountLink name={name} face={<Face H={H} id={id} />} linked={link.data.linked} email={link.data.email} onBack={back}
    say={{
      invite: [`邀${spaced(name)}一起記`.trim(), `${nm}用自己的帳號登入後，跟${nm}分的帳兩邊都看得到，誰付的誰記就好。`],
      linked: [`${nm}已經加入了`, `${nm}用這個帳號跟你一起記。不是${nm}的帳號，就解除連結，再重新傳一次。`],
      cut: ['已經解除連結', `跟${nm}分的帳都還在你這裡，${nm}看不到了。只有${nm}自己看得到的帳，跟著${nm}的帳號走。`],
      rules: [[`${nm}看得到`, `跟${nm}有關的每一筆，其他家人記的也算，還有家人的名字`], [`${nm}看不到`, '你的收入、個人花費，和你跟別人分的帳'], [`${nm}可以改`, `跟${nm}有關的帳，你付的也可以；你付的刪不掉`]],
    }}
    onInvite={() => newHomeInvite(id)}
    onUnlink={async () => { await unlinkMember(id); void qc.invalidateQueries({ queryKey: ['household'] }); void qc.invalidateQueries({ queryKey: ['household-link', id] }); }} />;
}
