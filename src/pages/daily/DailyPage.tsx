/* 日常記帳（家用＋個人）的入口：先把整本帳讀好，再交給各頁。 */
import { Navigate, Route, Routes } from 'react-router-dom';
import ReadError from '@/components/shared/ReadError';
import { useHousehold } from '@/lib/household/api';
import { MSG_READ_FAIL_T } from '@/lib/household/messages';
import DailyHome from './DailyHome';
import EntryPage from './EntryPage';
import FamilyPage from './FamilyPage';
import MemberPage from './MemberPage';
import PersonPage from './PersonPage';
import CategoryPage from './CategoryPage';
import HomeTop from './HomeTop';
import '@/household.css';

export default function DailyPage() {
  const { data: H, isError, refetch } = useHousehold();
  /* 已經有資料時，背景重讀失敗不蓋掉畫面 */
  if (!H) return <div className="hh hhpage"><HomeTop />{isError ? <ReadError title={MSG_READ_FAIL_T} onRetry={() => refetch()} /> : <div className="spin"><i /></div>}</div>;
  return (
    <Routes>
      <Route index element={<DailyHome H={H} />} />
      <Route path="new" element={<EntryPage H={H} />} />
      <Route path="e/:id" element={<EntryPage H={H} />} />
      <Route path="categories" element={<CategoryPage H={H} />} />
      <Route path="family" element={<FamilyPage H={H} />} />
      <Route path="family/:id/account" element={<MemberPage H={H} />} />
      <Route path="family/:id" element={<PersonPage H={H} />} />
      <Route path="*" element={<Navigate to="/daily" replace />} />
    </Routes>
  );
}
