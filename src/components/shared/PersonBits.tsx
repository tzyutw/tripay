/* 副卡各畫面共用的兩個小零件：人的頭像、卡片的名字。 */
import Avatar from './Avatar';
import { cardLabel } from '@/lib/statement';
import type { Card, Person } from '@/types/database';

/** 通訊錄裡的人。沒有 emoji 時的底色看「第幾位」，所以同一個人在每個月都同色 */
export function PersonAvatar({ id, people, size = 28 }: { id: string | null; people: Person[]; size?: 28 | 20 }) {
  const i = people.findIndex(p => p.id === id);
  return <Avatar emoji={people[i]?.emoji} name={people[i]?.name || '？'} index={Math.max(0, i)} size={size} />;
}

/** 卡片＝暱稱＋末四碼。沒有末四碼就只有暱稱；名字太長寧可折行，不截斷 */
export function CardName({ card }: { card: Pick<Card, 'nickname' | 'last4'> }) {
  const { name, last4 } = cardLabel(card);
  return <><span className="cn">{name}</span>{last4 && <span className="l4">{last4}</span>}</>;
}
