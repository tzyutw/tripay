/* 實作-B-6　S-06 分享頁（15 項）。
 *
 * ⚠️ 資料來源是 `get_shared_trip()` RPC，**不要改回直接查表**——
 * migration 013 已經把 anon 對 trips／expenses 的直接讀取收掉了，
 * 直接查表在正式站會拿到空資料（而且不會報錯，只是整頁空白）。
 *
 * 統計卡與消費列表用 A-4 的共用元件，結果是「外幣格與人均消失」（S-06-5／6 標為移除）、
 * 消費明細改日期分組、列上不寫日期、待填列補左邊框。**這是預期的，不要補回去。**
 */
import { useQuery } from '@tanstack/react-query';
import { useParams, useSearchParams } from 'react-router-dom';
import { supabase } from '@/lib/supabaseClient';
import TripCover from '@/components/map/TripCover';
import { deriveDisplayStatus } from '@/lib/deriveStatus';
import { tripSummary, settleTrip } from '@/lib/summary';
import ExpenseGroups from '@/components/shared/ExpenseGroups';
import MemberLedger from '@/components/shared/MemberLedger';
import SettleBreakdown from '@/components/shared/SettleBreakdown';
import ReadError from '@/components/shared/ReadError';
import { MSG_READ_FAIL_EXP_T, MSG_SETTLE_CHANGED } from '@/lib/messages';
import { pastFor, settlementView } from '@/lib/settlementView';
import { buysOf, viewerOf } from '@/lib/proxyView';
import { breakdownFor, SettleProxies } from '@/pages/SettlementPage';
import { Icon } from '@/components/Icon';
import TransferView from '@/components/shared/TransferView';
import { dateRange } from '@/lib/format';
import NotFound from '@/components/shared/NotFound';
import { StatCardTotal, StatCardPerList, StatCardFoot } from '@/components/shared/StatCard';
import { useTopOnOpen } from '@/hooks/useTopOnOpen';
import { useState } from 'react';
import type { Trip, TripMember, ExpenseProxyItem, ExpenseWithSplits } from '@/types/database';

interface SharedPayload {
  trip: Trip;
  members: TripMember[];
  expenses: Omit<ExpenseWithSplits, 'expense_splits'>[];
  splits: ExpenseWithSplits['expense_splits'];
  /* RPC 回的是**這趟全部的結算**：superseded／draft／confirmed 都在裡面 */
  settlements: { id: string; trip_id: string; status: string; settled_at: string | null; created_at?: string; carries?: boolean }[];
  /* 代購件（060 起）。幫誰買只到「同行的誰」或「別人」，名字資料庫就不給 */
  proxies?: Omit<ExpenseProxyItem, 'expense_proxy_names'>[];
  settlement_items: {
    id: string; settlement_id: string;
    from_member_id: string; to_member_id: string; amount: number;
    is_cleared?: boolean;
  }[];
}

/**
 * 從一趟的全部結算裡挑出**唯一該顯示的那一次**。
 *
 * ⚠️ `get_shared_trip()` 回的是這趟**所有**結算（實測北海道那趟有 12 筆：
 * 10 superseded ＋ 1 confirmed ＋ 1 draft），不挑就會把同樣三筆轉帳畫 12 遍。
 * 挑法與 `SettlementPage` 一致：只認 `confirmed`，多筆時取 `settled_at` 最新的
 * （`settled_at` 為 null 視為最舊）。
 */
export function pickConfirmed(
  settlements: SharedPayload['settlements'],
): SharedPayload['settlements'][number] | null {
  const done = settlements.filter(x => x.status === 'confirmed');
  if (!done.length) return null;
  return done.reduce((a, b) =>
    (b.settled_at ?? '') > (a.settled_at ?? '') ? b : a);
}

export default function SharePage() {
  const { token } = useParams<{ token: string }>();
  const [statOpen, setStatOpen] = useState(false);
  /* 實作-AC-5　分享頁的「查看計算依據」。預設收合，與 S-05 一致。 */
  const [breakdownOpen, setBreakdownOpen] = useState(false);
  /* 實作-W-3　`?member=<id>` → 唯讀版的「{名字} 的帳」。
     走 query 不走 state：裝置的返回鍵才會如預期回到分享頁。 */
  const [sp, setSp] = useSearchParams();
  const memberView = sp.get('member');
  useTopOnOpen(memberView);

  const { data, isLoading, isLoadingError: isError, refetch } = useQuery<SharedPayload | null>({
    queryKey: ['share', token],
    queryFn: async () => {
      if (!token) return null;
      const { data, error } = await supabase.rpc('get_shared_trip', { p_token: token });
      if (error) throw error;
      return (data ?? null) as SharedPayload | null;
    },
    enabled: Boolean(token),
  });

  if (isLoading) return <div className="spin"><i /></div>;
  /* 與 S-03 共用同一份文案。**分享頁不放任何按鈕**——
     訪客沒有帳號，「回到我的行程」是假出口；「開一趟自己的」則已裁示延到共編階段。 */
  /* 🔴 實作-AF-4　**連不上 ≠ 連結被收回**。`isError` 原本直接併進 `NotFound`，
     旅伴在收訊差的地方打開連結會以為連結失效了。
     ⚠️ 順序不可對調：先判連不上，再判真的查不到。
     ⚠️ 分享頁**不傳 onBack、也不放「重新整理」以外的任何入口**——
        訪客沒有帳號，理由見 `NotFound.tsx` 第 17–19 行。 */
  if (isError) return (
    <div className="min-h-screen bg-bg flex flex-col">
      <ReadError title={MSG_READ_FAIL_EXP_T} onRetry={() => refetch()} />
    </div>
  );
  if (!data?.trip) return <NotFound />;

  /* RPC 把 expenses 與 splits 分兩袋回來，這裡接回成引擎吃的形狀 */
  const expenses: ExpenseWithSplits[] = data.expenses.map(e => ({
    ...e,
    expense_splits: data.splits.filter(s => s.expense_id === e.id),
    expense_proxy_items: (data.proxies ?? []).filter(p => p.expense_id === e.id).map(p => ({ ...p, expense_proxy_names: null })),
  })) as ExpenseWithSplits[];

  const trip = { ...data.trip, trip_members: data.members };
  /* 彙總用**行程真正的狀態**（「約」的判定跟著它走）；
     「這一頁不能點」是另一回事，由各元件的 readonly prop 表達。 */
  const S = tripSummary(trip as never, expenses, deriveDisplayStatus(trip as never));
  const t = S.t;

  /* 已確認的那一次（可能是重新計算前的舊結算——用不用它由 `settlementView()` 判斷） */
  const confirmed = pickConfirmed(data.settlements ?? []);
  /* null ＝ 沒有 confirmed；[] ＝ confirmed 但 0 筆轉帳（大家打平） */
  const frozenItems = confirmed
    ? data.settlement_items.filter(i => i.settlement_id === confirmed.id) : null;
  /* 付清過的要扣掉，跟結算頁同一套 */
  const done = (data.settlements ?? []).filter(x => x.status === 'confirmed').map(x => ({ created_at: x.created_at ?? x.settled_at ?? '', carries: x.carries,
    settlement_items: data.settlement_items.filter(i => i.settlement_id === x.id).map(i => ({ ...i, is_cleared: Boolean(i.is_cleared) })) }))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const live = settleTrip(S, expenses, trip as never, pastFor(data.trip.status, done));
  S.buys = Object.fromEntries(expenses.map(e => [e.id, buysOf(e, trip as never, viewerOf(trip as never, null))]));
  /* 🔴 修-11　凍結值還是即時值由 `settlementView()` 決定（結算頁同一支）。
     原本「歷史上有過 confirmed 就用凍結值」——重新計算之後照這頁轉帳會少給錢。 */
  const view = settlementView(data.trip.status, frozenItems, live, S.t.members.map(m => m.id));
  const tx = view.tx;
  /* 線的虛實跟著「付清了沒」走。只有照凍結值顯示時才對得上，重新計算之後一律當還沒付 */
  const clearedIds = view.frozen
    ? (frozenItems ?? []).filter(i => i.is_cleared).map(i => `${i.from_member_id}>${i.to_member_id}`) : [];

  /* 🔴 實作-W-3　唯讀版的「{名字} 的帳」。
     ⚠️ 這一頁**不得有任何編輯入口**（驗收案例 A9）：消費列是 `<div>`、沒有
        輸入欄位、沒有「編輯／刪除／記一筆」。三段結構與自己那邊是**同一支元件**。
     ⚠️ 文案用「{名字}付的」不用「你付的」——分享連結的觀看者不是任何一位成員，
        「你」指誰講不通。 */
  if (memberView) {
    const m = t.members.find(x => x.id === memberView);
    if (!m) return <NotFound />;
    return (
      <div className="min-h-screen bg-bg flex flex-col">
        <div className="bar">
          <button className="ic2" aria-label="返回" onClick={() => setSp({}, { replace: true })}>
            <Icon name="back" size={20} />
          </button>
          <span className="ttl">{m.name} 的帳</span>
          <span style={{ width: 40 }} />
        </div>
        <MemberLedger S={S} memberId={memberView} readonly payerName={m.name} />
        <div style={{ height: 18 }} />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-bg flex flex-col">

      {/* S-06-1／2／3　封皮與 S-03 共用；這裡沒有返回與更多，右上標「朋友檢視」 */}
      {t.bill ? (
        <div className="covbar">
          <div className="covttl">
            <div className="tt">{trip.name}</div>
            <div className="dt tnum">{dateRange(trip.start_date, trip.end_date)}</div>
          </div>
          <span className="stamp">朋友檢視</span>
        </div>
      ) : (
        <TripCover trip={trip} status={deriveDisplayStatus(trip as never)}
          right={<span className="stamp">朋友檢視</span>} />
      )}

      {/* S-06-4／14／15　與 S-03-9／27／28 共用 statCard()。
          S-06-5 外幣格與 S-06-6 人均因此消失——每人分擔列已經取代它們。 */}
      {/* 🔴 實作-W-3　成員列改成點得進去（Rozi 2026-09-07：「沒辦法點各自成員
          看他個人的消費紀錄」）。**「看某個人的帳怎麼算出來」不是編輯，是閱讀**
          ——驗收案例 A9 要守的是「不得有編輯入口」，不是「不得有任何連結」。
          `readonly` 拿掉之後 `StatCardFoot` 也會換成「點名字看這個人的帳
          是怎麼算出來的」，與 S-03 同一句。 */}
      <div className="statcard">
        <StatCardTotal S={S} open={statOpen} readonly onToggleTotal={() => setStatOpen(o => !o)} />
        {statOpen && <StatCardPerList S={S} onPickMember={id => setSp({ member: id }, { replace: true })} />}
        {statOpen && <StatCardFoot S={S} />}
      </div>

      {/* S-06-7／8　與 S-05 共用同一個 TransferView（arrows 變體）——
          兩處分開寫遲早會走鐘，理由與 statCard()／expenseGroups() 相同。 */}
      <div className="sec">誰付給誰</div>
      <TransferView t={t} tx={tx} variant="arrows" clearedIds={clearedIds} />
      <SettleProxies trip={trip as never} expenses={expenses} me={null} tx={tx} paid={live.paid} stale={view.stale} share />
      {/* 修-11　已結算之後帳又被改過：與結算頁同一句；分享頁不放按鈕（訪客沒有帳號） */}
      {view.stale && (
        <p className="note warn" style={{ margin: '0 14px 8px' }}>
          <Icon name="warn" size={14} />{' '}{MSG_SETTLE_CHANGED}
        </p>
      )}

      {/* 🔴 實作-AC-5　分享頁也要看得到計算依據。**與 S-05 同一支元件**
          （`SettleBreakdown`）——分享頁另寫一套就是「移植檢查」那條陷阱。
          唯讀：這一段裡不得出現任何按鈕或輸入框（「標記付清」「重新計算」都不准）。
          資料來源用 RPC 已經有的 `expenses`／`splits`，不改 RPC、不改資料庫。 */}
      <button className="detailtoggle" onClick={() => setBreakdownOpen(o => !o)}>
        查看計算依據 <Icon name={breakdownOpen ? 'up' : 'down'} size={16} />
      </button>
      {breakdownOpen && (
        <div className="fld">
          {/* `net` 一律即時（與 S-05 同一套理由），`tx` 已確認時用凍結值 */}
          <SettleBreakdown t={t} tx={tx} net={live.net} breakdownOf={id => breakdownFor(expenses, trip as never, id, live.paid)} />
          <p className="hint">待填的筆不進結算，所以這裡的數字可能小於總花費</p>
        </div>
      )}

      {/* S-06-9／10／11 */}
      <div className="sec">消費明細</div>
      {S.list.length
        ? <ExpenseGroups S={S} readonly />
        : <div className="empty"><p>還沒有消費紀錄。</p></div>}

      {/* S-06-12　旅伴看到帳算得清清楚楚，是 Phase 1 唯一的獲客時機——但不說沒有的事。
          #27-1 S-06-13「安裝」鈕整顆移除：它綁在瀏覽器的 PWA 安裝事件上，
          iOS Safari 不支援該事件，Tripay 使用者以 iPhone 為主，
          等於多數人看不到卻要維護一條分支。編號保留、標為移除。 */}
      <div className="sharefoot">
        <p>{t.bill ? '這份帳單是用 Tripay 記的' : '這趟帳是用 Tripay 記的'}</p>
        <a href={import.meta.env.BASE_URL} className="clearbtn">{t.bill ? '我也來記' : '開一趟自己的'}</a>
      </div>
    </div>
  );
}
