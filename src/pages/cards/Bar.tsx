/** 副卡各頁的導覽列：返回／標題／右邊可放一顆按鈕 */
import { Icon } from '@/components/Icon';

export default function Bar({ title, onBack, right, close }: {
  title: string; onBack: () => void; right?: React.ReactNode; close?: boolean;
}) {
  return (
    <div className="bar">
      <button className="ic2" aria-label={close ? '關閉表單' : '返回'} onClick={onBack}><Icon name={close ? 'close' : 'back'} size={20} /></button>
      <span className="ttl">{title}</span>
      {right ?? <span style={{ width: 40 }} />}
    </div>
  );
}
