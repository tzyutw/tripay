/* 你這邊：讓持卡人自己看副卡。 */
import { useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import AccountLink from '@/components/shared/AccountLink';
import ReadError from '@/components/shared/ReadError';
import { PersonAvatar } from '@/components/shared/PersonBits';
import { usePeople } from '@/lib/cards';
import { MSG_READ_FAIL_LINK_T } from '@/lib/messages';
import { inviteUrl, newInvite, unlinkPerson, usePersonLink } from '@/lib/myCards';
import Bar from './Bar';

export default function PersonAccountPage() {
  const { id = '' } = useParams(), navigate = useNavigate(), qc = useQueryClient(), back = () => navigate(-1);
  const people = usePeople(), link = usePersonLink(id), p = people.data?.find(x => x.id === id);
  if (people.isError || link.isError || !p || !link.data) return <div className="min-h-screen bg-bg flex flex-col"><Bar title={p ? `${p.name}的帳號` : '帳號'} onBack={back} /><main className="impmain">
    {people.isError || link.isError ? <ReadError title={MSG_READ_FAIL_LINK_T} onRetry={() => { people.refetch(); link.refetch(); }} /> : <div className="spin"><i /></div>}</main></div>;
  return <AccountLink name={p.name} face={<PersonAvatar id={p.id} people={people.data ?? []} />} linked={link.data.linked} email={link.data.email} onBack={back}
    say={{
      invite: [`把連結傳給${p.name}`, `${p.name}用自己的帳號登入後，就能看到自己的副卡每個月刷了什麼、整年刷了多少。`],
      linked: [`${p.name}已經連上了`, `${p.name}用這個帳號看自己的副卡。不是${p.name}的帳號，就解除連結，再重新傳一次。`],
      cut: ['已經解除連結', `${p.name}現在看不到這張副卡了，你記的帳都還在。要重新連，再傳一次連結給${p.name}。`],
      rules: [[`${p.name}看得到`, `自己的副卡，還有你分給${p.name}的那幾筆`], [`${p.name}看不到`, '你的正卡、別人的卡、其他人要還多少'], [`${p.name}不能改`, '記錯了要請你改']],
    }}
    onInvite={async () => { const c = await newInvite(id); if (!c) throw new Error('沒有拿到邀請代碼'); return inviteUrl(c); }}
    onUnlink={async () => { await unlinkPerson(id); void qc.invalidateQueries({ queryKey: ['person-link', id] }); }} />;
}
