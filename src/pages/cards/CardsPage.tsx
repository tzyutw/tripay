/* 內容在下一張單做；這裡先讓設定頁的入口有地方去 */
import { useNavigate } from 'react-router-dom';
import Bar from './Bar';
import { MSG_NO_CARD_B, MSG_NO_CARD_T } from '@/lib/messages';

export default function CardsPage() {
  const navigate = useNavigate();
  return (
    <div className="min-h-screen bg-bg flex flex-col">
      <Bar title="卡片管理" onBack={() => navigate(-1)} />
      <div className="empty"><p>{MSG_NO_CARD_T}</p><p>{MSG_NO_CARD_B}</p></div>
    </div>
  );
}
