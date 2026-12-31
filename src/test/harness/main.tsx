/* 實作-C-3　版面回歸的量測靶。
 *
 * **為什麼需要它**：橫向捲動、文字貼邊、可點區這幾件事 **jsdom 量不出來**
 * （CLAUDE.md：「真實瀏覽器量測，不用 jsdom」），而真正的 App 進得去要先過 Google 登入。
 * 所以把十個畫面用**真實元件 ＋ 真實 CSS ＋ 真實資料形狀**掛在一頁上，
 * 由 Chrome 量。這一頁只在測試時建置，不會進 production bundle。
 *
 * `?screen=s03` 一次只掛一個畫面，量測時彼此不互相影響。
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Routes, Route, useLocation, useNavigate } from 'react-router-dom';
import { ToastProvider } from '@/contexts/ToastContext';
import '@/index.css';
import '@/map-theme.css';

import { trip, expenses, members, settlementItems, allSettlementItems, settlements, CONFIRMED_ID, M, TRIP_ID } from './fixtures';

/* 樁必須在任何畫面模組被 evaluate 之前掛上 window——
   所以它住在獨立的模組裡，並且排在所有畫面 import 之前。 */
import './installStub';
import './gmailStart';
import { pcBill } from './primaryStub';
import { pxPeople } from './proxyStub';

import PageSlide from '@/components/PageSlide';
import LoginPage from '@/pages/LoginPage';
import HomePage from '@/pages/HomePage';
import { rememberHome, type Home } from '@/lib/home';
import TripListPage from '@/pages/TripListPage';
import TripFormSheet from '@/components/TripFormSheet';
import ExpenseListPage from '@/pages/ExpenseListPage';
import ExpenseFormSheet from '@/components/ExpenseFormSheet';
import SettlementPage from '@/pages/SettlementPage';
import SharePage from '@/pages/SharePage';
import SettingsPage from '@/pages/SettingsPage';
import PrivacyPage from '@/pages/PrivacyPage';
import TermsPage from '@/pages/TermsPage';
import PeoplePage from '@/pages/cards/PeoplePage';
import CardsPage from '@/pages/cards/CardsPage';
import BillsPage from '@/pages/cards/BillsPage';
import MyCardsPage from '@/pages/cards/MyCardsPage';
import InvitePage from '@/pages/cards/InvitePage';
import PersonAccountPage from '@/pages/cards/PersonAccountPage';
import JoinPage from '@/pages/together/JoinPage';
import TripInvitePage from '@/pages/together/TripInvitePage';
import TripLogPage from '@/pages/together/TripLogPage';
import OwedPage from '@/pages/owed/OwedPage';
import PrimaryPage from '@/pages/cards/PrimaryPage';
import DailyPage from '@/pages/daily/DailyPage';
import ImportPage from '@/pages/cards/ImportPage';

/* ⚠️ **要跟 `src/App.tsx` 的設定一樣**（`retry: 1, staleTime: 30_000`）。
   先前是 `retry:false, gcTime:0`——快取等於不存在，
   於是「改完立刻重開會讀到舊資料」這種**快取 key 的 bug 在量測靶上重現不出來**
   （V-1 的金絲雀因此不會紅）。`retry` 留 false 是為了讓失敗立刻顯示，不影響快取行為。 */
const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });
/* 🔴 實作-掛-2　把 QueryClient 露出來給複驗用。
   由來：`verify_V` 的 0／0b／1b 三條對照組原本靠一份**保存下來的舊建置**當「未修版」，
   那是常設 C11 禁止的做法——舊建置會跟現在的程式脫節，實際上那三條已經跑不動好幾輪。
   露出 `qc` 之後就能在**同一份建置**上把 `invalidateQueries` 換成空函式，
   當場重現「存了但畫面沒更新」，用它證明 V-1 那條斷言驗的是真東西。
   ⚠️ 只掛在量測靶的 `main.tsx`，`src/main.tsx`（正式進入點）一個字都不准動。 */
(window as unknown as { __QC__: unknown }).__QC__ = qc;

/* MemoryRouter 不會動到 window.location，所以「按了之後網址有沒有變」量不到。
   把 router 的 pathname 露出來——實作-O-8 的 bug 正是「網址對了但畫面沒東西」，
   兩件事都要驗，只驗一件會漏。 */
function RouteProbe() {
  const loc = useLocation();
  (window as unknown as { __ROUTE__: string }).__ROUTE__ = loc.pathname;
  /* 換一個身分接著走同一趟時，不能重新載入（假資料會回到原樣） */
  (window as unknown as { __GO__: (to: string) => void }).__GO__ = useNavigate();
  return null;
}

/** 同一個元件掛在多條路徑上時要全部註冊——少一條，導過去就是空白畫面 */
const TRIP_PATHS = ['/trips/:id', '/trips/:id/more', '/trips/:id/edit',
                    '/trips/:id/share', '/trips/:id/copy', '/trips/:id/delete'];
/* 實作-X　`?tripid=` 換一趟：初始路徑要跟著換，不然 `useParams().id` 還是 t1，
   「開關的記憶以 trip id 為 key」那一條就驗不到。 */
const T = `/trips/${TRIP_ID}`;

interface ScreenDef {
  route: string; path?: string; paths?: string[]; el?: React.ReactNode;
  /** 一個畫面掛多個不同元件時用（S-05 會導回 S-03） */
  routes?: { path: string; el: React.ReactNode }[];
}
const P2_ROUTES = [
  { path: '/settings', el: <SettingsPage /> }, { path: '/people', el: <PeoplePage /> },
  { path: '/people/:id/account', el: <PersonAccountPage /> }, { path: '/my-cards', el: <MyCardsPage /> }, { path: '/card-invite/:code', el: <InvitePage /> },
  { path: '/cards', el: <CardsPage /> }, { path: '/bills', el: <BillsPage /> }, { path: '/bills/import', el: <ImportPage /> },
  { path: '/trips/:id/main', el: <PrimaryPage /> }, ...(new URLSearchParams(location.search).get('pc') ? [{ path: '/daily/*', el: <DailyPage /> }] : []),
  ...TRIP_PATHS.map(path => ({ path, el: <ExpenseListPage /> })),
];
/* 多人一起記：從邀請、加入到結算都互相連得到 */
const TG_ROUTES = [{ path: '/', el: <TripListPage /> }, { path: '/join/:code', el: <JoinPage /> }, { path: '/trips/:id/invite', el: <TripInvitePage /> },
  { path: '/trips/:id/log', el: <TripLogPage /> }, { path: '/trips/:id/settlement', el: <SettlementPage /> }, ...TRIP_PATHS.map(path => ({ path, el: <ExpenseListPage /> }))];
const Q0 = new URLSearchParams(location.search);

/* `?line=1`：假裝在 LINE 的內建瀏覽器裡 */
if (Q0.get('line')) Object.defineProperty(navigator, 'userAgent', { value: `${navigator.userAgent} Line/14.19.0` });
/* `?draft=1`：上次「記一筆」記到一半。沒給就清掉，免得上一個畫面打的字留到下一個 */
if (Q0.get('draft')) localStorage.setItem(`tripay.draft.${TRIP_ID}`, JSON.stringify({ id: 'd1', sent: false, f: { title: '晚餐', twdAmt: '1,200' } }));
else localStorage.removeItem(`tripay.draft.${TRIP_ID}`);
/* `?twin=`：正要記的這一筆，小美已經記過了（黑豬肉晚餐）。配 `tg=1`，畫面在 togetherStub */
if (Q0.get('twin')) localStorage.setItem(`tripay.draft.${TRIP_ID}`, JSON.stringify({ id: 'd2', sent: null,
  f: { title: '晚餐吃烤肉', date: '2026-03-14', payer: M[2], ...(Q0.get('twin') === 'for' ? { forAmt: '108,000' } : { twdAmt: '2,480' }) } }));

if (Q0.get('screen') === 'home') { const h = Q0.get('home'); if (h) rememberHome(h as Home); else localStorage.removeItem('tripay.home.local'); }

const SCREENS: Record<string, ScreenDef> = {
  s00:  { route: '/login',    el: <LoginPage /> },
  /* 🔴 實作-登-4　新開的兩頁**一定要掛進量測靶**。
     由來：`standing_C6.cjs` 的畫面清單從 `s01` 開始，**登入頁 `s00` 從來沒被掃過**。
     新頁不掛上來就是同一個錯再犯一次。
     ⚠️ 但「未登入直接開得起來」**這裡驗不到**——量測靶是 MemoryRouter ＋ 單一畫面掛載，
        根本沒有 AuthLayout。那兩條要用正式模式建置驗（見 `_停點.md`）。 */
  s08:  { route: '/privacy',  el: <PrivacyPage /> },
  s09:  { route: '/terms',    el: <TermsPage /> },
  /* 首頁真正的入口：`&home=daily` 之類＝上次用的是哪一個，不帶＝第一次打開 */
  home: { route: '/', routes: [{ path: '/', el: <HomePage /> }, { path: '/daily', el: <div>日常</div> }, ...P2_ROUTES] },
  s01:  { route: '/',         routes: [{ path: '/', el: <TripListPage /> }, ...P2_ROUTES] },
  s02:  { route: '/',         el: <TripFormSheet onClose={() => {}} onCreated={() => {}} /> },
  s02b: { route: '/',         el: <TripFormSheet tripId={TRIP_ID} onClose={() => {}} onCreated={() => {}} /> },
  s03:  { route: T, routes: [...TRIP_PATHS.map(path => ({ path, el: <ExpenseListPage /> })), { path: '/owed/*', el: <OwedPage /> }] },
  /* 還沒結的帳（代購）。`&who=p-ming` 直接開那一位 */
  owed: { route: Q0.get('who') ? `/owed/${Q0.get('who')}` : '/owed', routes: [{ path: '/owed/*', el: <OwedPage /> }, { path: '/trips/:id/settlement', el: <SettlementPage /> },
    ...TRIP_PATHS.map(path => ({ path, el: <ExpenseListPage /> })), { path: '/', el: <TripListPage /> }] },
  s03d: { route: T, path: '/trips/:id', el: <ExpenseListPage /> },
  s04:  { route: T, path: '/trips/:id',
          el: <ExpenseFormSheet tripId={TRIP_ID} trip={trip as never}
                expenseId={new URLSearchParams(location.search).get('exp') ?? undefined}
                onClose={() => {}} /> },
  /* S-05 的「先去看一下」與警示層那一列會導回 `/trips/:id`（實作-Q-3），
     所以兩邊的路徑都要註冊——少一條就是導過去一片空白，看起來像功能壞掉。 */
  s05:  { route: `${T}/settlement`,
          routes: [{ path: '/trips/:id/settlement', el: <SettlementPage /> },
                   ...TRIP_PATHS.map(pt => ({ path: pt, el: <ExpenseListPage /> }))] },
  s06:  { route: `/share/${new URLSearchParams(location.search).get('token') ?? 'tok'}`, path: '/share/:token', el: <SharePage /> },
  s07:  { route: '/settings', routes: P2_ROUTES },
  /* 副卡記帳。編號 s08／s09 被隱私權與條款用掉了，這三頁用名字。
     四頁互相連得到，所以路徑一起註冊；資料要加 `&p2=1` 才有 */
  people: { route: '/people', routes: P2_ROUTES },
  cards:  { route: '/cards',  routes: P2_ROUTES },
  bills:  { route: '/bills',  routes: P2_ROUTES },
  import: { route: '/bills/import', routes: P2_ROUTES },
  /* 帳單 → 你自己的正卡。資料要加 `&p2=1&pc=done` */
  primary: { route: `/trips/${pcBill}/main`, routes: P2_ROUTES }, pcdaily: { route: Q0.get('go') ?? '/daily', routes: P2_ROUTES },
  mine:    { route: '/my-cards', routes: [{ path: '/', el: <TripListPage /> }, ...P2_ROUTES] },
  account: { route: '/people/p-mei/account', routes: P2_ROUTES },
  invite:  { route: '/card-invite/demo', routes: [{ path: '/', el: <TripListPage /> }, ...P2_ROUTES] },
  bill:   { route: `/trips/${new URLSearchParams(location.search).get('st') ?? (Q0.get('pc') ? pcBill : 'st-c-main-2026-09')}`, routes: P2_ROUTES },
  tghome:   { route: '/', routes: TG_ROUTES },
  tgtrip:   { route: T, routes: TG_ROUTES },
  tgmore:   { route: `${T}/more`, routes: TG_ROUTES },
  tginvite: { route: `${T}/invite`, routes: TG_ROUTES },
  tglog:    { route: `${T}/log`, routes: TG_ROUTES },
  tgsettle: { route: `${T}/settlement`, routes: TG_ROUTES },
  join:     { route: '/join/demo-trip-code-1234567890', routes: TG_ROUTES },
  /* 實作-L-4　「⋯」改成獨立頁面之後要能單獨量它 */
  s03more: { route: `${T}/more`, paths: TRIP_PATHS, el: <ExpenseListPage /> },
};

/* 🔴 實作-Y-1　`env(safe-area-inset-*)` 在無頭瀏覽器**永遠是 0**，
   所以安全區這一整批在量測靶上一條都驗不到。
   `?sat=59` 直接覆寫 `--sat`（59 是 iPhone 瀏海的高度），不帶參數維持 0。 */
{
  const sat = Q0.get('sat');
  if (sat) document.documentElement.style.setProperty('--sat', `${Number(sat)}px`);
  const sab = Q0.get('sab');
  if (sab) document.documentElement.style.setProperty('--sab', `${Number(sab)}px`);
}
const id = Q0.get('screen') ?? 's01';
const s  = SCREENS[id] ?? SCREENS.s01;
/* MemoryRouter 的 location 與 window.location 是兩回事——
   `useSearchParams()` 讀的是前者。量測靶的 `?unsettled=all` 這類參數
   要轉進 router 的初始路徑，不然元件根本收不到（第 1 項就是因此從沒被掃過）。 */
const ROUTER_PARAMS = ['unsettled', 'expense', 'member', 'tab'];
const carried = new URLSearchParams();
for (const k of ROUTER_PARAMS) { const v = Q0.get(k); if (v != null) carried.set(k, v); }
/* `?member=<索引>` 寫索引比寫 uuid 好記；元件收到的仍是成員 id */
if (/^\d+$/.test(carried.get('member') ?? '')) carried.set('member', M[Number(carried.get('member'))] ?? M[0]);
const initialEntry = carried.toString() ? `${s.route}?${carried}` : s.route;
(window as unknown as { __SCREEN__: string }).__SCREEN__ = id;
(window as unknown as { __HUB__: string }).__HUB__ = M[1];
/* 把當次真正掛上去的假資料露出來給驗收程式查。
   沒有這個出口，「分享頁只畫一組轉帳」是**真的挑對了**還是
   **`settlements=many` 根本沒實作、本來就只有一組**，在斷言的輸出裡長得一模一樣
   ——#29 那條假通過的斷言就是這樣過關的。 */
const served = (window as unknown as { __SERVED__: { trip: unknown; expenses: unknown[]; members: unknown[] } }).__SERVED__;
(window as unknown as { __HARNESS_FIXTURE__: unknown }).__HARNESS_FIXTURE__ = {
  screen: id,
  /* 掛**真正被端出去的那一份**（樁已套用各種 `?` 開關），不是 fixtures 的原始清單 */
  trip: served.trip, members: served.members, expenses: served.expenses,
  people: pxPeople,
  settlements, settlement_items: allSettlementItems,
  confirmed_id: CONFIRMED_ID,
  confirmed_items: settlementItems,
};
void trip; void members; void expenses;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <RouteProbe />
          {/* `?anim=1`：把畫面包進 production 真正用的 `.animate-slide-in`
              （`App.tsx` 的 `PageSlide`）。實作-T-8 的「動畫期間會不會撐寬文件」
              要在這個包裝下才量得到——量測靶原本沒有它，所以那個閃爍從沒被掃過。
              預設不包，才不會動到既有的版面基準。 */}
          {Q0.get('anim') === '1'
            ? <PageSlide>{renderScreen(s)}</PageSlide>
            : renderScreen(s)}
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);

/* `實作_讀帳單測試.cjs` 用：在真的瀏覽器裡讀檔（要畫圖、要認字，jsdom 做不到） */
(window as unknown as { __bill: unknown }).__bill = async () => ({ ...await import('@/lib/billImport/reader'), ...await import('@/lib/billImport/engine') });

function renderScreen(s: ScreenDef) {
  return (
    <>
          {s.routes
            ? <Routes>{s.routes.map(r => <Route key={r.path} path={r.path} element={r.el} />)}</Routes>
            : s.paths
              ? <Routes>{s.paths.map(pt => <Route key={pt} path={pt} element={s.el} />)}</Routes>
              : s.path
                ? <Routes><Route path={s.path} element={s.el} /></Routes>
                : s.el}
    </>
  );
}
