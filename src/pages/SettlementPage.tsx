/* 實作-B-5　S-05 結算（30 項）。版面與文案逐字對齊原型的 renderS05()。
 *
 * **hub 模式的兩段式呈現（S-05-26）留到實作-C**，本節只做 direct——
 * 不過 `settleTrip()` 與 `TransferView` 兩邊本來就都含 hub 分支，
 * 硬把它們拆一半反而會製造第二份路徑。這裡照原型整套搬，C-2 負責驗與接引導。 */
import { useTopOnOpen } from '@/hooks/useTopOnOpen';
import CatEmoji from '@/components/shared/CatEmoji';
import { useState, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useToast } from '@/contexts/ToastContext';
import { supabase } from '@/lib/supabaseClient';
import { deriveDisplayStatus } from '@/lib/deriveStatus';
import { tripSummary, settleTrip, prepaidShare, calc, isSelfPaid, toSharedExpense, type Tx } from '@/lib/summary';
import { gap, money, memberLabel } from '@/lib/format';
import { isOffline, MSG_SETTLE_OFFLINE, MSG_SETTLE_FAIL, MSG_READ_FAIL_SETTLE_T, MSG_SETTLE_CHANGED, MSG_SETTLED_STALE, MSG_SETTLE_RACE, MSG_SAVE_FAIL, MSG_SAVE_OFFLINE, msgDailyPaid, msgDailyUndone, msgSettledMate, msgWaitSettle, guardedWrite } from '@/lib/messages';
import { clearItem, freshWhen, useRole } from '@/lib/together';
import { partIdsOf, pastFor, settlementView, skipIdsOf } from '@/lib/settlementView';
import { spaced } from '@/lib/household/ledger';
import ReadError from '@/components/shared/ReadError';
import { Icon } from '@/components/Icon';
import { billsBack } from '@/lib/cards';
import { call } from '@/lib/myCards';
import TransferView from '@/components/shared/TransferView';
import TripMap from '@/components/map/TripMap';
import { placeOf } from '@/lib/map/places';
import SettleBreakdown from '@/components/shared/SettleBreakdown';
import ExpenseFormSheet from '@/components/ExpenseFormSheet';
import { EXPENSE_ROW } from '@/types/database';
import type { TripWithMembers, ExpenseWithSplits } from '@/types/database';
import { settlementsOf } from '@/lib/settlements';
import { proxyShare, viewerOf } from '@/lib/proxyView';
import type { Paid } from '@/lib/proxy';
import { ProxyDues } from '@/components/ProxyNotes';
import Avatar from '@/components/shared/Avatar';

// ── Types ─────────────────────────────────────────────────────────────────────

interface MemberBalance {
  member_id: string; name: string; emoji: string;
  payout: number; cost: number; net_balance: number;
}

interface CalcData {
  settlement_id: string;
  member_balances?: MemberBalance[];
}

// ── Main page ─────────────────────────────────────────────────────────────────

/** 一位成員的「應分攤怎麼來的」四行。實作-T-4 起用，實作-AB-2 拆成四行。 */
export interface Breakdown {
  shared: number; sharedN: number;   // 一起分的
  self: number;   selfN: number;     // 自己買給自己的（不進結算）
  each: number;   eachN: number;     // 各付各的
  paid: number;   paidN: number;     // 他付出去的**全部**（含自己買給自己的）
  /* 🔴 實作-AC-2　「他**幫大家**先付的」＝ `paid` 扣掉他自己買給自己的那幾筆。
     實測正式資料：Mei 的「他先付出去的 3 筆 −$2,299」**整筆都是她自己買的**，
     她一毛錢都沒幫大家墊——那個數字現在正在誤導使用者。 */
  fronted: number; frontedN: number;
  /* 🔴 贊助折抵（Rozi 2026-09-08）：「贊助的項目應該獨立出來，不要放在一起分的
     名目裡面」。她的「一起分的 1 筆 −$12,500」其實是贊助，畫面上看不出來。
     **正數**（那是替你抵掉的錢，不是你要付的）；行為本身不改，只是拆出來看得見。 */
  sponsor: number; sponsorN: number;
  /* 🔴 實作-AD-2（Rozi 拍板 B 案）：**收贊助的那個人拆兩行**。
     贊助折抵是「他被抵掉的那一份」（正）；這一個是「贊助給他、他要發出去的」（負）。
     併成一行的話 Ning 顯示 −$37,500，看不出那 5 萬是代收的。
     不是付款人時為 0，整行不顯示。 */
  sponsorHeld: number; sponsorHeldN: number;
  /** 前幾次結算已經付清的。正的＝他付出去的。只有代購的行程才會扣 */
  settled?: number;
  due: number;                       // 應分攤 ＝ shared + self + each
  /* 🔴 實-12　每一行是哪幾筆（計算依據點開的明細）。**在累加金額的同一個地方記下**，
     所以「清單加總＝那一行」是結構上保證的，不是事後對出來的。 */
  items: BreakdownItems;
}
/** 明細的一筆。`amount` 就是那一行**累加進去的同一個數**（未加正負號），畫面再照那一行的格式顯示 */
export interface BreakdownItem {
  id: string; title: string; date: string; created: number;
  payer: string | null; n: number; amount: number;
}
export interface BreakdownItems {
  fronted: BreakdownItem[]; shared: BreakdownItem[]; each: BreakdownItem[];
  sponsor: BreakdownItem[]; sponsorHeld: BreakdownItem[]; self: BreakdownItem[];
}
const emptyItems = (): BreakdownItems =>
  ({ fronted: [], shared: [], each: [], sponsor: [], sponsorHeld: [], self: [] });
export const EMPTY_BREAKDOWN: Breakdown = {
  shared: 0, sharedN: 0, self: 0, selfN: 0, each: 0, eachN: 0,
  paid: 0, paidN: 0, fronted: 0, frontedN: 0,
  sponsor: 0, sponsorN: 0, sponsorHeld: 0, sponsorHeldN: 0, due: 0,
  items: emptyItems(),
};

/**
 * 🔴 實作-T-4　把「應分攤」拆成組成。
 *
 * Rozi：「應該要看得到怎麼算出來的細節，例如第一段四人均分的費用，
 * 第二段是幫人代墊、被代墊的費用」。
 *
 * ⚠️ **不准改任何計算**——這裡只是把 `calc()` 已經算好的 `shares[id]` 分堆，
 * 加起來一定等於原本的應分攤。「他先付出去的」就是原本那張表的「實際付出」。
 *
 * 🔴 實作-AB-2　原本「指名算他的」把兩種東西併成一行。用正式資料量：
 * Ning 那一行 $41,131 裡有 $39,278 是他**自己買給自己的**——那筆錢他自己付、
 * 也算他自己，跟「他先付出去的」左右抵消，**對結算完全沒有影響**。
 * 真正影響結算的只有 $1,853，差二十幾倍，會被讀成「我要分攤這麼多」。
 * ⚠️ 判定**直接接 `summary.ts` 的 `isSelfPaid()`**（「只看共同的帳」開關用的
 *    就是這一個）。在這裡另寫一套，同一個概念在兩個畫面會給出不同答案。
 *
 * **模組層級的純函式**，單元測試直接打——`breakdownOf` 只負責快取。
 */
export function breakdownFor(
  expenses: ExpenseWithSplits[],
  trip: TripWithMembers,
  id: string,
  paidBefore: Paid[] = [],
): Breakdown {
  let shared = 0, sharedN = 0, self = 0, selfN = 0, each = 0, eachN = 0;
  let paid = 0, paidN = 0, fronted = 0, frontedN = 0;
  let sponsor = 0, sponsorN = 0, sponsorHeld = 0, sponsorHeldN = 0;
  const items = emptyItems();
  /* 有代購的帳：付款人自己的（自己的份、幫沒同行的人買的）不算幫大家墊；
     別人的件是指名算他的，剩下的照原本的分法 */
  function withProxies(e: ExpenseWithSplits, c: ReturnType<typeof calc>) {
    if (c.twdPending || c.twdTotal == null) return;
    const payer = e.payer_member_id, parts = c.proxy!.parts, own = e.individual_member_id != null;
    const add = (k: keyof BreakdownItems, amount: number, n: number) => items[k].push({
      id: e.id, title: e.title, date: e.expense_date, created: new Date(e.created_at).getTime(), payer, n, amount });
    const of = (m: string) => parts.reduce((a, p) => a + (p.who === m ? p.twd ?? 0 : 0), 0);
    const got = of(id), rest = (c.shares[id] ?? 0) - got, heads = own ? 1 : e.expense_splits.filter(s => s.is_participating).length || 1;
    if (payer === id) {
      const front = c.twdTotal - got - (own ? rest : 0);
      paid += c.twdTotal; paidN += 1;
      if (front) { fronted += front; frontedN += 1; add('fronted', front, heads); }
      if (own && rest) { self += rest; selfN += 1; add('self', rest, 1); }
    } else if (got) { each += got; eachN += 1; add('each', got, 1); }
    if (!own && rest) { shared += rest; sharedN += 1; add('shared', rest, heads); }
  }
  for (const e of expenses) {
    const c = calc(e, trip, trip.trip_members);
    if (c.proxy) { withProxies(e, c); continue; }
    const se = toSharedExpense(e, trip.trip_members);
    const mine = isSelfPaid(e, se);
    /** 實-12　記進明細：與累加的那一行**同一個數** */
    const it = (amount: number): BreakdownItem => ({
      id: e.id, title: e.title, date: e.expense_date, created: se.created ?? 0,
      payer: e.payer_member_id, n: (se.parts ?? []).length || 1, amount });
    /* 「他付出去的」＝**代別人墊的**。`personal`（自己的）那幾筆沒有任何人分攤，
       算進來的話 `實際付出 − 應分攤` 就對不上 `差額`（實測差 300，就是那一筆）。 */
    /* ⚠️ 贊助**不算「他付出去的」**：它的 `twd_amount` 是負數（錢是進來的，
       不是他墊出去的），算進來會讓 Alex 的「幫大家先付」變成 −21,100。
       與 `personal`／`當場就清了` 同一類：不進這一欄。 */
    if (!e.settled_on_spot && e.expense_type !== 'personal' && !e.is_sponsor
        && e.payer_member_id === id && !c.twdPending) {
      paid += c.twdTotal; paidN += 1;
      /* 🔴 AC-2　他自己買給自己的那幾筆**不算幫大家墊**——錢左手換右手，
         對誰欠誰一點影響都沒有。 */
      if (!mine) { fronted += c.twdTotal; frontedN += 1; items.fronted.push(it(c.twdTotal)); }
    }
    const share = c.shares[id];
    /* 分攤是 0 的**這一筆**不算一段——「指名算他的 1 筆 $ 0」讀起來像壞掉。
       ⚠️ 這是針對單筆，不是針對整行：整行為 0 時仍然要顯示（AB-2，Rozi 拍板）。 */
    if (share == null || share === 0 || e.settled_on_spot) continue;
    if (mine) { self += share; selfN += 1; items.self.push(it(share)); }
    /* 🔴 贊助**先攔下來**，不要併進「一起分的」，而且**拆成兩行**（AD-2，B 案）：
         ① `sponsor`     他被抵掉的那一份（`-share`，正的）
         ② `sponsorHeld` 他若是收下贊助的那個人，那筆替大家收的錢（`twdTotal`，負的）
       ⚠️ ② **不能省**：只算 ① 的話收款人那一側 50,000 憑空消失，
          四人差額加總會變成 50,000 而不是 0（實測過）。
       ⚠️ 這只是把既有的 `shares`／`twdTotal` 換一個位置呈現，**沒有改任何計算**。 */
    else if (e.is_sponsor) {
      sponsor += -share; sponsorN += 1; items.sponsor.push(it(-share));
      if (e.payer_member_id === id) { sponsorHeld += c.twdTotal; sponsorHeldN += 1; items.sponsorHeld.push(it(c.twdTotal)); }
    }
    else if (e.individual_member_id || e.expense_type === 'individual') { each += share; eachN += 1; items.each.push(it(share)); }
    else { shared += share; sharedN += 1; items.shared.push(it(share)); }
  }
  /* 排序跟行程頁消費列表一樣（`ExpenseGroups`：日期新到舊，同一天後記的在前） */
  for (const L of Object.values(items) as BreakdownItem[][])
    L.sort((a, b) => b.date.localeCompare(a.date) || b.created - a.created);
  /* 應分攤 ＝ 前三行相加。**數值與拆之前逐元相同**，這一節只換呈現不改計算。 */
  /* ⚠️ `due`（應分攤）維持原意＝一起分＋自己買＋各付各的**再加回贊助的負額**，
     這樣拆出贊助之後總額還是與拆之前逐元相同（這一節不准改計算）。 */
  return { shared, sharedN, self, selfN, each, eachN, paid, paidN, fronted, frontedN,
           sponsor, sponsorN, sponsorHeld, sponsorHeldN,
           ...(paidBefore.length ? { settled: paidBefore.reduce((a, p) => a + (p.from === id ? p.amount : p.to === id ? -p.amount : 0), 0) } : {}),
           due: shared + self + each - sponsor, items };
}

/** `inTab`：掛在行程頁的「結算」分頁裡。上面已經有那張地圖，這裡就不再放第二張 */
export default function SettlementPage({ inTab = false }: { inTab?: boolean }) {
  const { id: tripId } = useParams<{ id: string }>();
  const navigate        = useNavigate();
  const qc              = useQueryClient();

  const [calcData,      setCalcData]      = useState<CalcData | null>(null);
  const [showDetails,   setShowDetails]   = useState(false);
  const { toast: showToast } = useToast();
  const [showWarnSheet, setShowWarnSheet] = useState(false);
  useTopOnOpen(showWarnSheet ? 'warn' : null);
  /* 實-12　計算依據明細點某一筆 → 打開那一筆的編輯（與行程頁同一個 `ExpenseFormSheet`） */
  const [editExpenseId, setEditExpenseId] = useState<string | null>(null);

  // ── Queries ──────────────────────────────────────────────────────────────────

  const { data: trip, isLoadingError: tripError, refetch: refetchTrip } = useQuery<TripWithMembers | null>({
    queryKey: ['trip', tripId],
    queryFn: async () => {
      if (!tripId) return null;
      const { data, error } = await supabase
        .from('trips').select('*, trip_members!trip_members_trip_id_fkey(*)')
        /* 同 ExpenseListPage：查不到要回 null，不要拋 406 */
        .eq('id', tripId).maybeSingle();
      if (error) throw error;
      return data as TripWithMembers;
    },
    enabled: Boolean(tripId),
  });
  const role = useRole(trip), fresh = freshWhen(role.shared);

  /* 要整列（含 expense_splits）——預覽的淨額與轉帳是前端用同一支引擎算的 */
  const { data: expenses = [], isLoadingError: expError,
          refetch: refetchExpenses } = useQuery<ExpenseWithSplits[]>({
    queryKey: ['expenses', tripId],
    queryFn: async () => {
      if (!tripId) return [];
      const { data, error } = await supabase
        .from('expenses').select(EXPENSE_ROW)
        .eq('trip_id', tripId).is('deleted_at', null);
      /* 🔴 實作-AF-2　這裡原本**整個把 `error` 丟掉**，讀不到就回 `[]`，
         於是結算頁拿一份空帳算出「大家剛好打平」——**讀不到卻端出關於錢的結論**。
         使用者看到會以為不用付錢。要拋出來，上面才判得到 `isError`。 */
      if (error) throw error;
      return (data ?? []) as ExpenseWithSplits[];
    },
    enabled: Boolean(tripId), ...fresh,
  });

  /* 帳單（副卡）用同一頁，只換掉旅遊的說法 */
  const bill = trip?.kind === 'statement';

  const { data: settlements, isLoadingError: settleError, refetch: refetchSettlement } = useQuery({ ...settlementsOf(tripId), ...fresh });
  const settlement = settlements && (settlements[0] ?? null);

  /* 051　有人在「日常」跟家人一起結過這一趟。讀不到就不顯示，不擋結算。
     跟著那一次結算走：重算之後、或重讀失敗，都不能沿用舊的答案，不然會把還沒付的說成不用轉 */
  const { data: dailyRows, isError: dailyFailed } = useQuery<DailyPaid[] | null>({
    queryKey: ['trip-household-paid', tripId, settlement?.id ?? null], retry: false,
    queryFn: () => call<DailyPaid[] | null>('trip_household_paid', { p_trip: tripId }),
    enabled: Boolean(tripId) && settlements !== undefined, ...fresh,
  });
  const dailyPaid = dailyFailed ? undefined : dailyRows;

  // UX-2：從已確認的 settlement_items 反推每人淨額。
  // 原本的「計算依據」只吃「算清楚」那次 mutation 的暫存回應，重整後就空了，
  // 使用者回頭想看「我到底該收多少」只剩轉帳明細要自己加總。
  const netFromItems = useMemo(() => {
    const items = settlement?.settlement_items ?? [];
    if (!items.length || !trip) return [];
    const net: Record<string, number> = {};
    for (const m of trip.trip_members) net[m.id] = 0;
    for (const i of items) {
      net[i.from_member_id] = (net[i.from_member_id] ?? 0) - i.amount;
      net[i.to_member_id]   = (net[i.to_member_id]   ?? 0) + i.amount;
    }
    return [...trip.trip_members]
      .sort((a, b) => a.sort_order - b.sort_order)
      .map(m => ({ id: m.id, emoji: m.emoji, name: m.name, net: net[m.id] ?? 0 }));
  }, [settlement, trip]);

  // ── Derived state ─────────────────────────────────────────────────────────────

  /* 跟日常剛好抵掉、不用轉的那幾筆：沒有要做的事，不算進「還沒付清」，不然整趟永遠停在差一筆 */
  const skip = useMemo(() => skipIdsOf(dailyPaid), [dailyPaid]);
  const toPay = useMemo(() => (settlement?.settlement_items ?? []).filter(i => i.is_cleared || !skip.includes(`${i.from_member_id}>${i.to_member_id}`)), [settlement, skip]);

  const pageState = useMemo<'pending' | 'partial' | 'done'>(() => {
    if (!trip) return 'pending';
    const display = deriveDisplayStatus(trip);
    if (display !== 'settled') return 'pending';
    if (!settlement) return 'pending';
    return toPay.every(i => i.is_cleared) ? 'done' : 'partial';
  }, [trip, settlement, toPay]);

  const progress = useMemo(() => ({ cleared: toPay.filter(i => i.is_cleared).length, total: toPay.length }), [toPay]);

  /* G-08 回顧卡（S-05-17）：數字帶符號，標籤純文字 */
  const highlights = useMemo(() => {
    if (!trip) return null;
    const days = Math.floor(
      (Date.parse(trip.end_date) - Date.parse(trip.start_date)) / 86_400_000) + 1;
    const active = expenses.filter(e => !e.twd_pending && e.twd_amount !== null);
    return {
      days,
      count: active.length,
      maxAmount: active.reduce((m, e) => Math.max(m, e.twd_amount ?? 0), 0),
    };
  }, [trip, expenses]);

  /* 前端預覽用的彙總與轉帳。已確認之後改讀 settlement_items（後端才是權威）。 */
  const S = useMemo(
    () => trip ? tripSummary(trip, expenses, deriveDisplayStatus(trip)) : null,
    [trip, expenses]);
  const preview = useMemo(
    () => (trip && S) ? settleTrip(S, expenses, trip, pastFor(trip.status, settlements ?? [])) : null,
    [S, expenses, trip, settlements]);
  const prepaid = useMemo(
    () => trip ? prepaidShare(expenses, trip) : null,
    [expenses, trip]);
  /* 🔴 收尾-AI-3　改成 hub 之後要轉幾次。`settleTrip` 已經支援 hub，
     所以不是另外算——是拿同一份彙總、把模式換掉再跑一次，取 `tx.length`。
     中心人用 `prepaid.top`（先付最多的那個），因為這句建議就是在叫使用者設成他。 */
  const hubTxCount = useMemo(() => {
    if (!trip || !S || !prepaid?.top) return null;
    return settleTrip(S, expenses,
      { ...trip, settlement_mode: 'hub' as const, hub_member_id: prepaid.top }, pastFor(trip.status, settlements ?? [])).tx.length;
  }, [trip, S, expenses, prepaid, settlements]);

  /* #22-6b 只引導，不在這裡提供設定。代墊比例 > 70% 且目前是 direct 才出現。
     🔴 收尾-AI-3（甲案）　**筆數一樣就整句不顯示**——沒有差別的建議只是雜訊，
     真的有差時才出現，使用者才會當一回事。 */
  const suggestHub = Boolean(
    trip && prepaid && trip.settlement_mode !== 'hub' && prepaid.top && prepaid.ratio > 0.7
    && preview && hubTxCount !== null && preview.tx.length !== hubTxCount);

  const memberMap = useMemo(
    () => Object.fromEntries((trip?.trip_members ?? []).map(m => [m.id, m])),
    [trip]
  );

  /** 負數要寫成「−$ 9,605」，不要讓 `money()` 吐出「$ -9,605」——
   *  減號跑到貨幣符號後面，掃過去會看成一個奇怪的數字。 */
  const signed = (v: number) => (v < 0 ? `−${money(-v)}` : money(v));

  const breakdownOf = useMemo(() => {
    const cache = new Map<string, Breakdown>();
    return (id: string) => {
      const hit = cache.get(id);
      if (hit) return hit;
      const out = trip ? breakdownFor(expenses, trip, id, preview?.paid) : EMPTY_BREAKDOWN;
      cache.set(id, out);
      return out;
    };
  }, [expenses, trip, preview]);

  // ── Mutations ─────────────────────────────────────────────────────────────────

  const calculateMutation = useMutation({
    mutationFn: guardedWrite(async () => {
      const { data: cd, error: calcErr } = await supabase.functions.invoke(
        'calculate-settlement', { body: { trip_id: tripId } }
      );
      if (calcErr) throw new Error(calcErr.message ?? '結算計算失敗');

      const { error: confirmErr } = await supabase.functions.invoke(
        'confirm-settlement', { body: { settlement_id: (cd as CalcData).settlement_id } }
      );
      if (confirmErr) {
        /* 錯在哪裡寫在回應的內容裡，message 只有「不是 2xx」 */
        const why = await (confirmErr as { context?: Response }).context?.json?.().catch(() => null) as { error?: string } | null | undefined;
        throw new Error(why?.error === 'settlement_superseded' ? why.error : confirmErr.message ?? '確認結算失敗');
      }

      return cd as CalcData;
    }),
    onSuccess: (data: CalcData) => {
      setCalcData(data);
      setShowWarnSheet(false);
      qc.invalidateQueries({ queryKey: ['statements'] });
      qc.invalidateQueries({ queryKey: ['household'] });
      qc.invalidateQueries({ queryKey: ['trip-household-paid'] });
      qc.invalidateQueries({ queryKey: ['bill-left'] });
      qc.invalidateQueries({ queryKey: ['trip', tripId] });
      qc.invalidateQueries({ queryKey: ['settlement', tripId] });
    },
    onError: (err: Error) => {
      const msg = err.message ?? '';
      if (msg === 'settlement_superseded') {
        showToast(role.shared ? MSG_SETTLE_RACE : MSG_SETTLE_FAIL);
        void refetchExpenses();
      }
      else if (msg.includes('archived'))             showToast(bill ? '帳單已封存，請先解除封存再結算' : '行程已封存，請先解除封存再結算');
      else if (msg.includes('invalid_amount'))  showToast('有消費金額有誤，請確認後再試');
      else if (msg.includes('invalid_expense')) showToast('有費用未設定分攤成員');
      /* 🔴 實作-文-1　只改這個 fallback；上面三個分支已經有具體資訊，不動。 */
      else { console.error(err); showToast(isOffline(err) ? MSG_SETTLE_OFFLINE : MSG_SETTLE_FAIL); }
    },
  });

  const clearItemMutation = useMutation({
    mutationFn: async (itemId: string) => {
      if (role.mate) { if (!await clearItem(itemId)) throw new Error('標記沒有生效'); return; }
      const { error } = await supabase
        .from('settlement_items')
        .update({ is_cleared: true, cleared_at: new Date().toISOString() })
        .eq('id', itemId);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['statements'] });
      qc.invalidateQueries({ queryKey: ['household'] });
      qc.invalidateQueries({ queryKey: ['trip-household-paid'] });
      qc.invalidateQueries({ queryKey: ['bill-left'] });
      refetchSettlement();
    },
    onError: (e: Error) => { console.error(e); showToast(isOffline(e) ? MSG_SAVE_OFFLINE : MSG_SAVE_FAIL); void refetchSettlement(); },
  });

  const reopenMutation = useMutation({
    mutationFn: async (mode: 'reopen' | 'unarchive') => {
      const { error } = await supabase.functions.invoke(
        'reopen-settlement', { body: { trip_id: tripId, mode } }
      );
      if (error) throw new Error(error.message);
    },
    onSuccess: (_, mode) => {
      if (mode === 'unarchive') showToast('重新開啟了，繼續記吧');
      qc.invalidateQueries({ queryKey: ['statements'] });
      qc.invalidateQueries({ queryKey: ['household'] });
      qc.invalidateQueries({ queryKey: ['trip-household-paid'] });
      qc.invalidateQueries({ queryKey: ['bill-left'] });
      qc.invalidateQueries({ queryKey: ['trip', tripId] });
      qc.invalidateQueries({ queryKey: ['settlement', tripId] });
    },
  });

  const archiveMutation = useMutation({
    mutationFn: async () => {
      const { error } = await supabase
        .from('trips').update({ status: 'archived' }).eq('id', tripId!);
      if (error) throw error;
    },
    onSuccess: () => {
      showToast(bill ? '這個月封存了' : '這趟封存了。下次再出發！');
      qc.invalidateQueries({ queryKey: ['trips'] });
      qc.invalidateQueries({ queryKey: ['statements'] });
      qc.invalidateQueries({ queryKey: ['household'] });
      qc.invalidateQueries({ queryKey: ['trip-household-paid'] });
      qc.invalidateQueries({ queryKey: ['bill-left'] });
      qc.invalidateQueries({ queryKey: ['trip', tripId] });
      setTimeout(() => navigate(bill ? billsBack() : '/'), 1500);
    },
  });

  /* 🔴 實作-AF-2　讀不到的時候**不准算、不准顯示任何金額或結論**。
     ⚠️ 要排在下面那個 spinner 之前：`!trip` 在讀取失敗時也會成立，
        排在後面的話畫面會永遠轉圈。 */
  if (tripError || expError || settleError) return (
    <div className="min-h-screen bg-bg flex flex-col">
      {/* `Nav` 定義在後面，這裡自己畫一條一樣的返回列（同 `.bar` ＋ 同一顆 `.ic2`） */}
      <div className="bar">
        <button className="ic2" aria-label="返回" onClick={() => navigate(-1)}>
          <Icon name="back" size={20} />
        </button>
        <span className="ttl">結算</span>
        <span style={{ width: 40 }} />
      </div>
      <ReadError title={MSG_READ_FAIL_SETTLE_T}
        onRetry={() => { refetchTrip(); refetchExpenses(); refetchSettlement(); }} />
    </div>
  );

  if (!trip || !S || !preview) {
    return <div className="spin"><i /></div>;
  }

  const { net, tx } = preview;
  const t        = S.t;
  const nUn      = S.unsettledList.length;
  const items    = settlement?.settlement_items ?? [];
  const clearedIds = items.filter(i => i.is_cleared)
    .map(i => `${i.from_member_id}>${i.to_member_id}`);
  const itemOf = (from: string, to: string) =>
    items.find(i => i.from_member_id === from && i.to_member_id === to);

  /* 🔴 實作-AB-1　「查看計算依據」原本**只在已結算狀態出現**，
     Rozi 在還沒結算那一頁只看得到三個結果數字，沒有一句話說明它們怎麼來的。
     抽成變數讓三個狀態掛**同一顆按鈕、同一個展開區塊、同一個 `breakdownOf`**——
     為未結算另寫一份就是「移植檢查」那條陷阱，兩套遲早分岔。 */
  const DetailsToggle = (
    <button className="detailtoggle" onClick={() => setShowDetails(o => !o)}>
      查看計算依據 <Icon name={showDetails ? 'up' : 'down'} size={16} />
    </button>
  );

  /* 🔴 實作-AC-4　**未結算一律用即時值**（`settleTrip` 的 `net`／`tx`），
     不准吃 `netFromItems`。Rozi 看到「Ziyu 要給出 $24,192」與上面「大家給 Ning
     $24,209」打架，就是因為差額讀的是**上一次已確認結算**存的凍結值，
     而「實際付出」「應分攤」是即時的。已結算則維持凍結值（那才是對的）。 */
  /* 🔴 修-11　凍結值還是即時值由 `settlementView()` 決定（分享頁同一支）。
     原本是「有凍結的 items 就用凍結值」——「重新計算」之後行程回到 active，
     那筆 confirmed 還在，於是「給誰多少」一直停在舊結算。 */
  const view = settlementView(trip.status, settlement ? items : null, preview, t.members.map(m => m.id));
  const txNow = view.tx;
  /* 已結算之後帳又被改過：即時淨額與凍結值任一人差 > 1 元就算有變動。
     只提示不自動重算；重算都走同一顆「重新計算」。 */
  const staleSettlement = view.stale;
  /* 實-12　判斷與行程頁 `ExpenseListPage` 同一支（`deriveDisplayStatus`） */
  const displayNow   = deriveDisplayStatus(trip);
  const isArchived   = displayNow === 'archived';
  const isSettledNow = displayNow === 'settled';

  const DetailsBlock = showDetails ? (
    <div className="fld">
      {/* ⚠️ `net` 一律傳**即時值**：卡片上的「要給出／可以拿回」必須跟卡片裡
          三行算出來的差額是同一個數字——Rozi 抱怨的就是同一張畫面兩個數字打架。
          `tx`（給誰多少）已結算時仍用凍結值，那是真的要照著轉的金額；
          兩者若對不上，上面的 `staleSettlement` 提示會說明。 */}
      {/* 🔴 實-12　明細點一筆 → 那一筆的編輯。已封存唯讀（同 `ExpenseListPage` 的 `openEdit()`），
          不傳 `onOpenExpense`，明細就不是按鈕、沒有可點的樣子 */}
      <SettleBreakdown t={t} tx={txNow} net={net} breakdownOf={breakdownOf}
        onOpenExpense={isArchived ? undefined
          : role.mate && isSettledNow ? () => showToast(msgSettledMate(role.owner)) : setEditExpenseId} />
      {/* S-05-14。S-05-12（Excel 正負號提醒）已移除 */}
      <p className="hint">待填的筆不進結算，所以這裡的數字可能小於總花費</p>
      {/* 實-12　同行程頁的掛法（`ExpenseListPage` 的 `ExpenseFormSheet`）。關掉或存檔後
          留在結算頁：展開狀態在 `SettleBreakdown` 裡，不會因重抓資料被重設 */}
      {editExpenseId && (
        <ExpenseFormSheet
          tripId={tripId!}
          trip={trip}
          expenseId={editExpenseId}
          onClose={(saved?: boolean) => {
            setEditExpenseId(null);
            /* 已結算的行程改了帳，結算數字就過期了——同行程頁，講出來但不自動重算 */
            if (saved && isSettledNow && !role.mate) showToast(MSG_SETTLED_STALE);
          }}
        />
      )}
    </div>
  ) : null;

  const ProxyLines = bill ? null : <SettleProxies trip={trip} expenses={expenses} me={role.mate ? role.me : trip.owner_member_id} tx={txNow} paid={preview.paid} stale={view.stale} />;
  const DailyNote = <DailyPaidNote rows={dailyPaid} open={txNow.filter(x => !clearedIds.includes(`${x.from}>${x.to}`))} nameOf={id => memberMap[id]?.name ?? ''} />;

  const StaleNote = staleSettlement ? (
    <p className="note warn" style={{ margin: '0 14px 8px' }}>
      <Icon name="warn" size={14} />{' '}{MSG_SETTLE_CHANGED}
    </p>
  ) : null;
  const Recalc = (
    <button className="btn qt" disabled={reopenMutation.isPending}
      onClick={() => reopenMutation.mutate('reopen')}>重新計算</button>
  );

  const Nav = (
    <div className="bar">
      <button className="ic2" aria-label="返回" onClick={() => navigate(-1)}>
        <Icon name="back" size={20} />
      </button>
      <span className="ttl">結算</span>
      <span style={{ width: 40 }} />
    </div>
  );

  /* S-05-31　代墊集中時的引導：**只給連結不給設定**，
     設定的唯一入口是 S-02b-13（一個設定只有一個入口）。 */
  /* 帳單每一筆都是主卡人先付的，本來就都轉給他一個人，不用建議 */
  const HubHint = !bill && !role.mate && suggestHub && prepaid?.top ? (
    <div className="fld" style={{ paddingTop: 12 }}>
      {/* 實作-V-3　圖示與內文之間包一層：不包的話圖示與文字是兩個 flex item，
          文字放不下時**整個 item 換行**，圖示就孤零零留在上一行（Rozi 截圖到的）。
          `.note.warn` 只有圖示＋文字，光靠 CSS 的 nowrap 就夠；
          這裡多一顆「去設定」，要讓它跟著內文一起流，所以包起來。 */}
      <div className="note calm">
        <Icon name="warn" size={14} />
        <span className="notebody">
          這趟有 {Math.round(prepaid.ratio * 100)}% 是{' '}
          {memberLabel(t.members.find(m => m.id === prepaid.top)!)} 先付的。
          現在要轉 {tx.length} 次；改成「都轉給同一個人」會變成 {hubTxCount} 次。
          <button className="ratelink" onClick={() => navigate(`/trips/${tripId}/edit`)}>
            去設定 <Icon name="next" size={13} />
          </button>
        </span>
      </div>
    </div>
  ) : null;

  // ── §6　結算前檢查層（S-05-4／30）─────────────────────────────────────────────
  // 這是**提醒不是禁止**：「就這樣結算」一定要能真的結算。
  if (showWarnSheet) {
    return (
      <div className="min-h-screen bg-bg flex flex-col">
        {Nav}
        <div className="fld" style={{ paddingTop: 16 }}>
          <div className="text-strong font-semibold mb-[5px]">有 {nUn} 筆還沒算清楚</div>
          <div className="text-body text-md mb-3">結算之後金額就固定了。要先去看一下嗎？</div>
          <div className="gap">
            {/* 🔴 實作-Q-3　點這一列**直接開那一筆的編輯表單**。
                原本是 `navigate('/trips/:id')`——它有反應，但回到的是整個消費列表，
                而她本來就是從那裡過來的、那一筆也沒有被標出來，
                所以看起來就像什麼都沒發生。 */}
            {S.unsettledList.map(({ e, c }) => (
              <button key={e.id} className="rowb"
                onClick={() => navigate(`/trips/${tripId}?expense=${e.id}`)}>
                <span className="text-title"><CatEmoji emoji={e.emoji} /></span>
                <span className="flex-1 text-left">{e.title}</span>
                <span className="text-sub text-gr">
                  {c.twdPending ? '金額還沒填' : `${c.blanks.length} 人還沒填`}
                </span>
              </button>
            ))}
          </div>
        </div>
        <div className="btnrow">
          <button className="btn qt" disabled={calculateMutation.isPending}
            onClick={() => calculateMutation.mutate()}>就這樣結算</button>
          {/* 帶到「還沒算清楚」的篩選清單（S-03d），不是整個消費列表 */}
          <button className="btn" onClick={() => navigate(`/trips/${tripId}?unsettled=all`)}>先去看一下</button>
        </div>
      </div>
    );
  }

  // ── 狀態 1　未結算：完整轉帳預覽（S-05-28）────────────────────────────────────
  if (pageState === 'pending') {
    return (
      <div className="min-h-screen bg-bg flex flex-col">
        {Nav}
        {/* #24-2 預覽直接給轉帳明細。統計卡展開看的是「分攤多少」，
            這裡是「該收該付多少」，兩者是不同的數字。 */}
        <div style={{ paddingTop: 14 }}>
          <div className="txtitle">現在的狀況</div>
          <div className="txsub">還會變 —— 之後記帳會影響這裡</div>
          <TransferView t={t} tx={txNow} approx={nUn > 0} />
        </div>
        {StaleNote}
        {ProxyLines}
        {DailyNote}
        {HubHint}
        {/* 實作-AB-1　位置：轉帳卡片下面、「結算行程」按鈕上面 */}
        {DetailsToggle}
        {DetailsBlock}
        {role.mate ? <p className="hint midhint" style={{ paddingTop: 14 }}>{msgWaitSettle(role.owner)}</p>
        : <div className="btnrow" style={{ flexDirection: 'column', gap: 6 }}>
          <button className="btn" disabled={calculateMutation.isPending}
            onClick={() => (nUn > 0 ? setShowWarnSheet(true) : calculateMutation.mutate())}>
            {calculateMutation.isPending ? '計算中…' : bill ? '結算這個月' : '結算行程'}
          </button>
          <p className="hint" style={{ textAlign: 'center', margin: 0 }}>
            結算後金額固定，可以逐筆標記付清
          </p>
        </div>}
      </div>
    );
  }

  // ── 狀態 3　全員付清：摺紙 signature（S-05-16）＋ 回顧卡 ──────────────────────
  if (pageState === 'done') {
    const place = bill ? null : placeOf(trip);
    const DoneText = (
      <>
        <div className="donetitle">帳算清楚了</div>
        {!bill && <div className="donesub">下次去哪？</div>}
      </>
    );
    return (
      <div className="min-h-screen bg-bg flex flex-col">
        {Nav}
        {place && !inTab ? (
          <>
            <div className="doneplate" style={{ paddingTop: 16 }}>{DoneText}</div>
            <div className="donemap">
              <TripMap place={place} H={140} at={[0.67, 72]} zoom={1.4} />
            </div>
          </>
        ) : inTab ? <div className="doneplate" style={{ paddingTop: 16 }}>{DoneText}</div> : (
          <div className="empty" style={{ padding: '30px 22px' }}>
            <FoldSignature />
            <div style={{ marginTop: 10 }}>{DoneText}</div>
          </div>
        )}

        {/* S-05-17　G-08 回顧卡：數字帶符號，標籤純文字 */}
        {highlights && (
          <div className="fld">
            <div className="recap">
              {([
                bill ? [String(t.members.length), '人', '一起分'] : [String(highlights.days), '天', '出遊'],
                [String(highlights.count), '筆', '共記了'],
                [money(highlights.maxAmount), '', '最大手筆'],
              ] as const).map(([n, u, l]) => (
                <div key={l}>
                  <div className="tnum n">{n}<span className="u">{u}</span></div>
                  <div className="l">{l}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="sec">誰付給誰</div>
        {/* 付清的是當時算好的那幾筆。之後又改了帳（例如補了代購），新的金額還沒有人付，不能標成付清 */}
        {toPay.length < items.length
          ? <TransferView t={t} tx={txNow} withClear clearedIds={clearedIds} partIds={partIdsOf(dailyPaid)} skipIds={skip} />
          : <TransferView t={t} tx={txNow} clearedIds={txNow.map(x => `${x.from}>${x.to}`)} />}
        {StaleNote}
        {staleSettlement && !role.mate && <div className="btnrow">{Recalc}</div>}
        {ProxyLines}
        {DailyNote}

        {DetailsToggle}
        {DetailsBlock}

        {/* S-05-29　分享 CTA 升為主要動作，「建立新行程／封存行程」降為次級 */}
        <div className="btnrow" style={{ flexDirection: 'column', gap: 6 }}>
          {/* 🔴 修-8　原本導回行程頁本身，等於「按了畫面跳走、看不到分享」（Rozi 手機實測）。
              分享 sheet 的路由是 `/trips/:id/share`（`ExpenseListPage` 靠 pathname 結尾決定要不要開），
              **接既有的那一個，不另寫分享畫面**。 */}
          <button className="btn" onClick={() => navigate(`/trips/${tripId}/share`)}>分享給大家</button>
          <div className="flex gap-2 w-full">
            {!bill && <button className="btn qt" onClick={() => navigate('/')}>建立新行程</button>}
            {!role.mate && <button className="btn qt" disabled={archiveMutation.isPending}
              onClick={() => archiveMutation.mutate()}>{bill ? '封存帳單' : '封存行程'}</button>}
          </div>
        </div>
      </div>
    );
  }

  // ── 狀態 2　已結算、逐筆標記付清 ──────────────────────────────────────────────
  return (
    <div className="min-h-screen bg-bg flex flex-col">
      {Nav}
      {HubHint}

      {/* S-05-6　進度 */}
      <div className="fld" style={{ paddingTop: 12 }}>
        <div className="progbox">
          <div className="progtxt">{progress.cleared} / {Math.max(1, progress.total)} 筆已確認</div>
          <div className="progbar">
            <div style={{ width: `${progress.total ? progress.cleared * 100 / progress.total : 0}%` }} />
          </div>
        </div>
      </div>

      {/* S-05-7　與 S-05-28 共用同一份 transferView */}
      <TransferView
        t={t}
        tx={txNow}
        withClear
        clearedIds={clearedIds}
        partIds={partIdsOf(dailyPaid)}
        skipIds={skip}
        /* 只算差額的那種，要先知道日常那邊有沒有改回還沒；還沒讀到就先不給標，不然會標到不用轉的 */
        canClear={x => !(settlement?.carries && !Array.isArray(dailyPaid)) && (!role.mate || x.to === role.me)}
        onClear={x => {
          const it = itemOf(x.from, x.to);
          if (it) clearItemMutation.mutate(it.id);
        }}
      />
      {ProxyLines}
      {DailyNote}

      {DetailsToggle}
      {DetailsBlock}

      {/* 🔴 實作-AC-4　已結算之後帳又被改過。凍結值本身是對的（錢就是照它轉的），
          但使用者會拿它跟現在的帳對，對不起來又沒人說一聲。
          **只提示，指向下面既有的「重新計算」**，不新做按鈕。 */}
      {StaleNote}

      {role.mate ? <div style={{ height: 18 }} /> : <div className="btnrow">
        {Recalc}
        <button className="btn" disabled={archiveMutation.isPending}
          onClick={() => archiveMutation.mutate()}>{bill ? '封存帳單' : '封存行程'}</button>
      </div>}
    </div>
  );
}

/** 轉帳下面跟代購有關的：這筆錢裡有多少是代購、之前付清過哪些、還缺什麼 */
export function SettleProxies({ trip, expenses, me, tx, paid, stale, share = false }: { /** 上面是結算當時的金額、帳後來改過：不能拿現在的代購說那筆錢「含」多少 */ stale: boolean; /** 分享頁：不列要跟誰收錢 */ share?: boolean; trip: TripWithMembers; expenses: ExpenseWithSplits[]; me: string | null; tx: Tx[]; paid: Paid[] }) {
  if (!paid.length && !expenses.some(e => e.expense_proxy_items?.length)) return null;
  const v = viewerOf(trip, me), px = proxyShare(expenses, trip), noTwd = expenses.filter(e => !e.settled_on_spot && e.twd_amount == null).length;
  const you = (id: string) => (id === me ? '你' : v.name(id)), pair = (a: string, b: string) => spaced(`${v.name(a)} 給 ${v.name(b)}`);
  const froms = [...new Set(tx.map(x => x.from))].filter(id => px.bought[id] || px.agent[id]);
  return <>
    {paid.length > 0 && tx.length > 0 && <p className="hint pxline">付清後的差額</p>}
    {!paid.length && !stale && froms.map(id => <div className="pxline" key={id} data-pxline={id}>
      <b>{gap(`${v.name(id)}要給的`)}</b>
      {px.bought[id] ? <span>{gap(`含幫${you(id)}買的`)} {money(px.bought[id])}</span> : null}
      {px.agent[id] ? <span>{gap(`含${you(id)}的代購`)} {money(px.agent[id])}</span> : null}
    </div>)}
    {px.unknown > 0 && <p className="hint pxline">還有 {px.unknown} 筆代購金額沒填，填了才會算到幫忙買的人身上。</p>}
    {noTwd > 0 && <p className="hint pxline">還有 {noTwd} 筆台幣沒填，上面少算了它。</p>}
    {paid.length > 0 && <><div className="listhd"><span>已經付清</span></div>
      {paid.map(p => <div className="pxline paidline" key={`${p.from}>${p.to}`}><span>{pair(p.from, p.to)}</span><span className="money">{money(p.amount)}</span></div>)}</>}
    {!share && <ProxyDues trip={trip} expenses={expenses} />}
  </>;
}

/** 正＝from 給 to。left 空的＝這一趟重新打開了、還沒再結算。undone＝日常結過、後來改回還沒 */
interface DailyPaid { from: string; to: string; paid: number; left: number | null; undone?: boolean }
/** 只有會讓人多付或少付時才說：還差錢、重新打開後上面寫的是全額，或日常那次改回還沒了。`open`＝上面列著、還沒付的 */
export function DailyPaidNote({ rows, open, nameOf }: { rows: DailyPaid[] | null | undefined; open: Tx[]; nameOf: (id: string) => string }) {
  if (!Array.isArray(rows)) return null;
  const listed = (r: DailyPaid) => open.some(x => (x.from === r.from && x.to === r.to) || (x.from === r.to && x.to === r.from));
  const L = rows.filter(r => r.undone ? r.left !== 0 || listed(r) : r.left === null ? r.paid !== 0 : r.left !== 0);
  return <>{L.map(r => {
    const flip = (r.left ?? r.paid) < 0, [from, to] = (flip ? [r.to, r.from] : [r.from, r.to]).map(nameOf).map(spaced);
    const left = r.left === null ? null : money(Math.abs(r.left));
    return (
      <p className="note calm" key={`${r.from}>${r.to}`} style={{ margin: '10px 14px 0' }}>
        <Icon name="warn" size={14} />{' '}
        <span className="notebody">{(r.undone ? msgDailyUndone(from, to, r.left === 0 ? '' : left, listed(r)) : msgDailyPaid(from, to, money(Math.abs(r.paid)), left)).trim()}</span>
      </p>
    );
  })}</>;
}

/* S-05-16　摺紙 signature：三拍、總長 1.4s、**只播一次**、forwards 停在最終畫面。
   `prefers-reduced-motion: reduce` 直接給最終畫面（CSS 負責，見 index.css 的 .fold）。 */
function FoldSignature() {
  return (
    <svg className="anim fold" viewBox="0 -6 102 82" style={{ width: 86, height: 69 }}
      aria-label="一疊帳摺起來寄出去">
      <g className="sheetline">
        <path d="M14 10 h54 l18 18 v40 h-72 z" fill="#fff" stroke="var(--line)"
          strokeWidth="1.6" strokeLinejoin="round" />
        <path d="M68 10 v18 h18" fill="none" stroke="var(--line)"
          strokeWidth="1.6" strokeLinejoin="round" />
        <g className="lines">
          <path d="M26 26 h30 M26 36 h38 M26 46 h22" stroke="var(--fl)"
            strokeWidth="1.4" strokeLinecap="round" />
        </g>
      </g>
      {/* 軌跡在 .plane 之外：飛機飛走之後它要留在原地，那才叫殘影 */}
      <path className="trail" d="M48 46 L84 22" fill="none" stroke="var(--now)"
        strokeWidth="1" strokeDasharray="3 3" />
      <g className="plane">
        <path pathLength={100} d="M18 44 L84 22 L56 60 L48 46 Z" fill="none"
          stroke="var(--line)" strokeWidth="1.8" strokeLinejoin="round" />
      </g>
    </svg>
  );
}
