import { useState, lazy, Suspense } from 'react';
import { pendingInvitePath } from '@/lib/myCards';
import { BrowserRouter, Routes, Route, Navigate, Outlet, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider, QueryCache, MutationCache } from '@tanstack/react-query';
import { logClientError } from '@/lib/errorLog';
import { ToastProvider } from '@/contexts/ToastContext';
import ErrorBoundary from '@/components/ErrorBoundary';
import AuthLayout from '@/components/AuthLayout';
import PrivacyPage from '@/pages/PrivacyPage';
import TermsPage from '@/pages/TermsPage';
import LoginPage from '@/pages/LoginPage';
import TripListPage from '@/pages/TripListPage';
import HomePage from '@/pages/HomePage';
import ExpenseListPage from '@/pages/ExpenseListPage';
import SettlementPage from '@/pages/SettlementPage';
import SettingsPage from '@/pages/SettingsPage';
import SharePage from '@/pages/SharePage';

/* 後台-0　後台頁**延遲載入**：家人開 app 時不會下載這一包，主程式大小不變。
   能不能看到資料由資料庫的 `admin_*` 函式決定，不是靠這裡藏起來。 */
const AdminPage = lazy(() => import('@/pages/admin/AdminPage'));

/* 副卡記帳的三頁也是點進去才下載 */
const PeoplePage = lazy(() => import('@/pages/cards/PeoplePage'));
const CardsPage  = lazy(() => import('@/pages/cards/CardsPage'));
const BillsPage  = lazy(() => import('@/pages/cards/BillsPage'));
const MyCardsPage = lazy(() => import('@/pages/cards/MyCardsPage'));
const InvitePage = lazy(() => import('@/pages/cards/InvitePage'));
const PersonAccountPage = lazy(() => import('@/pages/cards/PersonAccountPage'));
/* 多人一起記 */
const JoinPage = lazy(() => import('@/pages/together/JoinPage'));
const TripInvitePage = lazy(() => import('@/pages/together/TripInvitePage'));
const TripLogPage = lazy(() => import('@/pages/together/TripLogPage'));
const PrimaryPage = lazy(() => import('@/pages/cards/PrimaryPage'));
const ImportPage = lazy(() => import('@/pages/cards/ImportPage'));
/* 日常（家用＋個人）：自己一包，只用旅遊的人不會下載 */
const OwedPage = lazy(() => import('@/pages/owed/OwedPage'));
const DailyPage = lazy(() => import('@/pages/daily/DailyPage'));

/* 後台-D　存檔／讀取失敗時記一筆給後台看。
   掛在 React Query 的全域 cache 上——**各頁面原本的 onError 一行都沒動**，
   這裡只是多一個旁聽者。`logClientError` 同步回傳、永不拋錯，
   所以記錄失敗也不會影響原本的錯誤提示或重試。 */
const queryClient = new QueryClient({
  queryCache:    new QueryCache({    onError: e => logClientError('sync', e) }),
  mutationCache: new MutationCache({ onError: e => logClientError('save', e) }),
  defaultOptions: {
    /* `always`：沒網路時也照樣送。預設會把查詢與存檔「暫停」而不是失敗——
       讀取停在沒有資料，被畫成「還沒有行程」「大家剛好打平」；
       存檔停在「存檔中…」，等有網路才默默送出。照樣送才走得到離線暫存與錯誤提示。
       `refetchOnReconnect` 在 always 之下預設關閉，要自己打開。 */
    queries: { retry: 1, staleTime: 30_000, networkMode: 'always', refetchOnReconnect: true },
    mutations: { networkMode: 'always' },
  },
});

// Animated wrapper keyed on pathname — re-triggers slide-in on route change
function PageSlide({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  return (
    <div key={location.pathname} className="animate-slide-in">
      {children}
    </div>
  );
}

/** 用到才下載的頁面 */
const Later = ({ children }: { children: React.ReactNode }) =>
  <Suspense fallback={<div className="spin"><i /></div>}>{children}</Suspense>;

function ProtectedLayout() {
  const [invite] = useState(pendingInvitePath);
  return (
    <AuthLayout>
      <PageSlide>
        {/* 從邀請點進來、剛登入完：Google 只會送回首頁，接回邀請那一頁 */}
        {invite ? <Navigate to={invite} replace /> : <Outlet />}
      </PageSlide>
    </AuthLayout>
  );
}

export default function App() {
  // import.meta.env.BASE_URL = '/tripay/' in production, '/' in dev
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <ErrorBoundary>
        <BrowserRouter basename={import.meta.env.BASE_URL}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/share/:token" element={<SharePage />} />
            {/* 🔴 實作-登-2／登-3　**掛在 ProtectedLayout 之外**：
                Google Cloud Console 的「品牌」頁面要填這兩個連結，
                而且必須在**未登入狀態**直接開得起來，否則發布不了正式版。 */}
            <Route path="/card-invite/:code" element={<Later><InvitePage /></Later>} />
            <Route path="/daily-invite/:code" element={<Later><InvitePage kind="daily" /></Later>} />
            <Route path="/join/:code" element={<Later><JoinPage /></Later>} />
            <Route path="/privacy" element={<PrivacyPage />} />
            <Route path="/terms"   element={<TermsPage />} />
            <Route element={<ProtectedLayout />}>
              {/* /trips/new auto-opens TripFormSheet in TripListPage */}
              <Route path="/"          element={<HomePage />} />
              <Route path="/trips/new" element={<TripListPage />} />
              <Route path="/trips/:id"           element={<ExpenseListPage />} />
              <Route path="/trips/:id/edit"       element={<ExpenseListPage />} />
              {/* S-03-31 的「⋯」改成獨立頁面（Rozi 2026-09-06） */}
              <Route path="/trips/:id/more"       element={<ExpenseListPage />} />
              {/* ⋯ 裡的三個入口也走 route，**不要用 state**。
                  `/trips/:id` 與 `/trips/:id/more` 是兩個各自帶 element 的 sibling Route，
                  React Router 會卸載一個、掛載另一個新的實例（即使元件型別相同）——
                  所以 `back(); setXxxOpen(true)` 是設在一個正要被卸載的實例上，
                  新實例起來時全部回到 false，按了完全沒反應。
                  「編輯行程」之所以一直是好的，正因為它走 route 不走 state。 */}
              <Route path="/trips/:id/share"      element={<ExpenseListPage />} />
              <Route path="/trips/:id/copy"       element={<ExpenseListPage />} />
              <Route path="/trips/:id/delete"     element={<ExpenseListPage />} />
              <Route path="/trips/:id/invite" element={<Later><TripInvitePage /></Later>} />
              <Route path="/trips/:id/log"    element={<Later><TripLogPage /></Later>} />
              <Route path="/trips/:id/main" element={<Later><PrimaryPage /></Later>} />
              <Route path="/trips/:id/settlement" element={<SettlementPage />} />
              <Route path="/settings"             element={<SettingsPage />} />
              <Route path="/people" element={<Later><PeoplePage /></Later>} />
              <Route path="/people/:id/account" element={<Later><PersonAccountPage /></Later>} />
              <Route path="/my-cards" element={<Later><MyCardsPage /></Later>} />
              <Route path="/cards"  element={<Later><CardsPage /></Later>} />
              <Route path="/bills"  element={<Later><BillsPage /></Later>} />
              <Route path="/bills/import" element={<Later><ImportPage /></Later>} />
              <Route path="/owed/*" element={<Later><OwedPage /></Later>} />
              <Route path="/daily/*" element={<Later><DailyPage /></Later>} />
              <Route path="/admin/*" element={
                <Suspense fallback={<div className="spin"><i /></div>}><AdminPage /></Suspense>
              } />
            </Route>
          </Routes>
        </BrowserRouter>
        </ErrorBoundary>
      </ToastProvider>
    </QueryClientProvider>
  );
}
