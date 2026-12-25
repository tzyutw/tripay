/* 日常記帳（家用＋個人）的入口：先把整本帳讀好，再交給各頁。 */
import { useState } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import ReadError from '@/components/shared/ReadError';
import WhoAreYou from '@/components/shared/WhoAreYou';
import { useSelf } from '@/lib/self';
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

/* 說過「都不是我」就不再問 */
const NONE = 'tripay.self.none';
const saidNone = () => { try { return localStorage.getItem(NONE) !== null; } catch { return false; } };

export default function DailyPage() {
  /* 先弄清楚哪一位是自己，才打開日常：第一次打開會照通訊錄建家人名單，不知道的話會多出另一個自己。
     查不到不擋：已經在記日常的人，這一步失敗還是要能用 */
  const self = useSelf(), [none, setNone] = useState(saidNone);
  const ask = !none && self.data?.ask.length ? self.data.ask : null;
  const { data: H, isError, refetch } = useHousehold(!self.isPending && !ask);
  if (ask && !H) return <div className="hh hhpage"><HomeTop /><main className="impmain">
    <WhoAreYou ask={ask} why="知道哪一位是你，旅遊才算得出你的那一份，跟家人的帳才對得起來。"
      onNone={() => { try { localStorage.setItem(NONE, '1'); } catch { /* 存不了就下次再問 */ } setNone(true); }} /></main></div>;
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
