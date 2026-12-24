/* S-10 帳單。內容跟首頁「帳單」分段同一份，這裡多了金額和誰要還多少。 */
import { useNavigate } from 'react-router-dom';
import Bar from './Bar';
import BillList from './BillList';

export default function BillsPage() {
  const navigate = useNavigate();
  return (
    <div className="min-h-screen bg-bg flex flex-col">
      <Bar title="帳單" onBack={() => navigate(-1)} />
      <BillList />
    </div>
  );
}
