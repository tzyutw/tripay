/* 後台：家人說「怪怪的」時，看得出是哪一趟、哪個人、哪一筆，並把刪掉的帳救回來。
 *
 *   /admin                    要處理的（家人回報、帳有問題的行程、出錯的）
 *   /admin/case/:kind/:id     其中一件        /admin/done  處理好的
 *   /admin/trips[/:tripId]    行程（只有旅遊；副卡帳單與日常在「人」裡面分開看）
 *   /admin/people[/:userId]   人（旅遊、副卡、日常各一區）
 *   /admin/log[?k=err]        紀錄（誰改了什麼、出錯的）
 *
 * ⚠️ Rozi 2026-12-24：「只能救回刪掉的，不能改內容」。寫入只有救回與標記「處理好了」，都在 data.ts。
 * ⚠️ 安全不靠這裡：資料只能從 `admin_*` 函式拿，函式在資料庫端檢查身分。
 *    這裡的 gate 只是讓不是管理者的人直接回到行程列表，不要看到空白頁。
 */
import { useEffect, useMemo } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Icon } from '@/components/Icon';
import { useErrors, useExtras, useHouses, useIsAdmin, useSnapshot } from './data';
import { buildModel } from './model';
import { buildTodos } from './todo';
import { CasePage, DonePage, TodoPage } from './TodoPage';
import { TripDetail, TripsPage } from './BookPage';
import { PeoplePage, PersonPage } from './PeoplePage';
import { LogPage } from './LogPage';
import { None } from './ui';
import './admin.css';

export default function AdminPage() {
  const check = useIsAdmin();
  if (check.isLoading) return <div className="spin"><i /></div>;
  /* 不是管理者（或 migration 還沒套）：當作這個網址不存在，回行程列表 */
  if (!check.data) return <Navigate to="/" replace />;
  return <AdminShell />;
}

const TABS = [
  { to: '/admin', label: '要處理的' },
  { to: '/admin/trips', label: '行程' },
  { to: '/admin/people', label: '人' },
  { to: '/admin/log', label: '紀錄' },
];

function AdminShell() {
  const snap = useSnapshot(true), extras = useExtras(true), errors = useErrors(true, { limit: 200 }), houses = useHouses(true);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const model = useMemo(() => (snap.data ? buildModel(snap.data, extras.data, houses.data) : null), [snap.data, extras.data, houses.data]);
  const todos = useMemo(() => (model ? buildTodos(model, extras.data, errors.data) : null), [model, extras.data, errors.data]);
  const failed = snap.isError || extras.isError || errors.isError || houses.isError;
  const loading = !failed && (!model || !todos || extras.isLoading || errors.isLoading || houses.isLoading);
  const top = TABS.some(t => t.to === pathname.replace(/\/$/, ''));

  /* 從長列表點進內頁，要從最上面開始看 */
  useEffect(() => { document.documentElement.scrollTop = 0; }, [pathname]);

  return (
    <div className="min-h-screen bg-bg" data-admin>
      {(top || loading || failed) && (
        <div className="bar">
          <button className="ic2" aria-label="回到設定" onClick={() => navigate('/settings')}>
            <Icon name="back" size={20} />
          </button>
          <span className="ttl">後台</span>
          <span style={{ width: 40, flex: 'none' }} />
        </div>
      )}
      {top && (
        <nav className="adm-tabs" aria-label="後台分頁">
          <div className="seg">
            {TABS.map(t => {
              const on = t.to === pathname.replace(/\/$/, '');
              return (
                <button key={t.to} className={on ? 'on' : ''} aria-current={on ? 'page' : undefined}
                        onClick={() => navigate(t.to, { replace: true })}>
                  {t.label}{t.to === '/admin' && !!todos?.count && <span className="cnt">{todos.count}</span>}
                </button>
              );
            })}
          </div>
        </nav>
      )}
      {/* 讀不到要說讀不到，不能變成「目前沒有要處理的」 */}
      {failed && (
        <>
          <None title="讀不到後台的資料" sub="網路連上之後再試一次" />
          <div className="act"><button className="btn" onClick={() => { void snap.refetch(); void extras.refetch(); void errors.refetch(); void houses.refetch(); }}>再試一次</button></div>
        </>
      )}
      {loading && <div className="spin"><i /></div>}
      {!failed && !loading && model && todos && (
        <Routes>
          <Route index element={<TodoPage model={model} todos={todos} extras={extras.data} errors={errors.data} />} />
          <Route path="case/:kind/:id" element={<CasePage model={model} todos={todos} extras={extras.data} errors={errors.data} />} />
          <Route path="done" element={<DonePage model={model} todos={todos} extras={extras.data} errors={errors.data} />} />
          <Route path="trips" element={<TripsPage model={model} />} />
          <Route path="trips/:tripId" element={<TripDetail model={model} />} />
          <Route path="people" element={<PeoplePage model={model} />} />
          <Route path="people/:userId" element={<PersonPage model={model} />} />
          <Route path="log" element={<LogPage model={model} extras={extras.data} errors={errors.data} />} />
          <Route path="errors" element={<Navigate to="/admin/log?k=err" replace />} />
          <Route path="*" element={<Navigate to="/admin" replace />} />
        </Routes>
      )}
    </div>
  );
}
