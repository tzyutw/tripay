/* 實作-B-4　S-04 記一筆（39 項）。
 *
 * 金額與幣別的判定行為**一律以 `規格_金額未定案與幣別.md` 為準**（R1–R10）。
 * 版面與文案逐字對齊 `Tripay_原型.html` 的 renderS04()／paintS04()／cmpRow()。
 *
 * 🔴 S-04-8 與 S-04-29 是一組，不能只做一半：
 *    拿掉「之後再填」toggle（空欄一律放行存檔）之後，**必須同時**在空欄時自動寫
 *    pending 旗標。分開做的中間狀態是 `twd_amount = null` 且 `twd_pending = false`，
 *    結算整趟會回 422。
 */
import CatEmoji from '@/components/shared/CatEmoji';
import { useState, useMemo, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQueryClient, useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabaseClient';
import { emojiForTitle } from '@/lib/titleEmoji';
import { getCurrencySymbol } from '@/lib/currencies';
import { gap, md, weekday, firstGrapheme } from '@/lib/format';
import { localToday } from '@/lib/tripDays';
import { writeExpense, ExpenseClash, type CurrentExpense } from '@/lib/expenseWrite';
import { amountOf, nameOfMember, diffFacts, facts, type Diff } from '@/lib/expenseFacts';
import { amountsOf, findTwins, type Twin } from '@/lib/sameExpense';
import { freshWhen, isLocked, myId, useRole } from '@/lib/together';
import { useNearbyElsewhere } from '@/lib/household/api';
import { useAfterRead, useInert } from '@/lib/household/hooks';
import { findDuplicate, surelyDifferent, type Candidate, type Payer } from '@/lib/household/ledger';
import { DUP_APART, DUP_SAME, DUP_T, dupText } from '@/lib/household/messages';
import {
  newId, loadDraft, saveDraft, clearDraft, worthKeeping, snapshot, draftSaved, onExpenseSaved, isAnother,
} from '@/lib/expenseDraft';
import { parseAmount, formatAmount, caretAfterFormat, roundWholeAmount } from '@/lib/amount';
import { decimalsFor } from '@/lib/currencyTable';
import { calc, tripRate } from '@/lib/summary';
import ProxyBlock from '@/components/ProxyBlock';
import { dropHidden, fromProxies, NO_PROXY, proxyError, proxyItems, proxyRows, renewIds, withProxy, withSpare, type ProxyForm } from '@/lib/proxyForm';
import { settlePeople } from '@/lib/proxyPeople';
import { refreshDues } from '@/lib/proxyDues';
import type { ExpenseCalc } from '@/lib/summary';
import {
  MSG_NO_RATE,
  MSG_CARDS_UNREAD,
  MSG_TWD_PENDING,
  MSG_NO_PARTS, LABEL_TO_SINGLE,
  MSG_DRAFT_BACK, LABEL_DRAFT_CLEAR, MSG_SAVED_LATE,
  MSG_FILL_ONE,
  msgNeedForTotal,
  msgNoForTotal,
  msgSavedNoForTotal,
  isOffline,
  MSG_SAVE_OFFLINE,
  MSG_SAVE_FAIL,
  MSG_DELETE_FAIL,
  guardedWrite,
  msgRateByOwner,
  msgSettledMate,
} from '@/lib/messages';
import { useToast } from '@/contexts/ToastContext';
import { Icon } from '@/components/Icon';
import TripMap from '@/components/map/TripMap';
import DayPick from '@/components/map/DayPick';
import { placeOf } from '@/lib/map/places';
import Seg from '@/components/shared/Seg';
import { useInlineEdit } from '@/components/shared/useInlineEdit';
import Avatar from '@/components/shared/Avatar';
import Dialog from '@/components/shared/Dialog';
import { CardName, PersonAvatar } from '@/components/shared/PersonBits';
import { fetchCards, fetchPeople, isClosed, primaryCards, primaryOf, refreshCards, subCardsOf, useStatements, ymOf } from '@/lib/cards';
import { asPeople, billFor, everyone, fromCardExpense, membersFor, NO_BILL, noBill, pickCard, placeRows, toCardRows, type CardBook } from '@/lib/cardExpense';
import { billName, periodFor } from '@/lib/statement';
import type {
  TripWithMembers, ExpenseWithSplits, ExpenseType, PaymentMethod, SplitFillCurrency, ExpenseProxyItem,
} from '@/types/database';
import { EXPENSE_ROW } from '@/types/database';

/* #27-6b 由標題推斷類別。使用者一旦自己改過就不再套用（category_emoji_manual）。
 *
 * 字典**由具體到通用**，先命中的先回。大小寫不敏感。
 * 這一份是拿 Rozi production 的 404 筆真實消費標題挑出來的——
 * 原本只有五條規則（餐／車／住／票／買），「帽子」「烤肉」「加油」全部落到 ➕。
 * ⚠️ **不要無限擴充**，其餘留給手動改；已經存在資料庫的 `category_emoji` 也不回頭重算。
 * ⚠️ 原型的 `emojiForTitle`（`Tripay_原型.html`）必須是**同一份**。 */
export { emojiForTitle };

/**
 * 「記一筆」的預設日期。**只影響新增**；載入既有消費一律沿用那筆自己的日期。
 *
 * 1. 今天在行程期間內 → 今天（旅遊中即時記帳，每天第一筆自然就是對的）
 * 2. 今天早於出發日 → 今天，**不夾**（機票、旅平險本來就該落在「出發前」）
 * 3. 今天晚於回程日（＝事後補記）→ **這趟最後建立的那一筆的日期**；
 *    這趟還沒有任何消費 → 回程日
 *
 * 🔴 第 3 條是實作-S-4 新增的。原本一律夾到回程日，所以 Rozi 在 9 月補記
 * 2 月的濟州島時**每一筆都預設回程日**，每筆都要手動改。
 *
 * ⚠️ 用 **`created_at` 最大的那一筆**（最後被建立的），**不是 `expense_date` 最大的**。
 * 她是照天數順序往下補——用「日期最大」的話，她回頭補第 1 天之後，
 * 下一筆又會跳回最後一天，等於沒修。
 */
export function defaultExpDate(
  trip: { end_date?: string | null },
  expenses: { expense_date: string; created_at: string; deleted_at?: string | null }[] = [],
): string {
  const d = localToday();
  if (!trip.end_date || d <= trip.end_date) return d;
  const live = expenses.filter(e => !e.deleted_at);
  if (!live.length) return trip.end_date;
  const last = live.reduce((a, b) => (b.created_at > a.created_at ? b : a));
  return last.expense_date;
}

/** 這趟的支付方式清單。**沒有任何寫死的常數**——空清單時才退回單一「現金」。 */
export function paymentsOf(trip: { payment_methods: unknown }): string[] {
  const p = trip.payment_methods;
  /* 欄位在 schema 是 jsonb，讀出來什麼形狀都可能——不是陣列就當沒設定 */
  const list = Array.isArray(p) ? p.filter((x): x is string => typeof x === 'string') : [];
  return list.length ? list : ['現金'];
}

/** 規格 §4：存檔後四種提示。
 *  整筆金額未填時**只顯示第一句**，不再依人數顯示其他提示。 */
export function saveToastFor(
  { pending, blanks, noForTotal, cur }:
  { pending: boolean; blanks: string[]; noForTotal?: boolean; cur?: string },
): string {
  if (pending)            return '已存。這筆金額還沒填，之後補上就會算進總花費。';
  /* 🔴 實作-U-7-c　**排在人數分支之前**：下面那兩句寫「先照均分算」，
     在「外幣總額空白」這個狀態下是假的——根本沒有均分，是算不出來。 */
  if (noForTotal && blanks.length) return msgSavedNoForTotal(blanks, cur ?? '');
  if (blanks.length === 1) return `已存。${blanks[0]} 的金額由總額推算。`;
  if (blanks.length === 2) return `已存。${blanks[0]} 和 ${blanks[1]} 的金額還沒填，先照均分算。`;
  if (blanks.length >= 3)  return `已存。還有 ${blanks.length} 人的金額還沒填，先照均分算。`;
  return '記下來了';
}

/** 類別 emoji 的識別圓圈尺寸。**未編輯與編輯中共用同一個**，否則切換時整列會跳。 */
const EMOJI_BOX = { width: 28, height: 28 } as const;

/** 一串金額有幾個字寬（em）。S-04 的大數字靠它自己縮小（`map-theme.css` 的 `.amtline input`）。
 *  Onest 600 在瀏覽器量到數字最寬 0.662、逗號 0.288，各留一點餘裕。 */
export function digitsEm(s: string): number {
  const marks = (s.match(/[.,]/g) ?? []).length;
  return Math.max(1, Math.round(((s.length - marks) * 0.68 + marks * 0.29) * 100) / 100);
}

/**
 * 實作-Q-2　帶千分位的金額輸入框。
 *
 * ⚠️ **必須定義在模組層級**——定義在元件內部的話，每次父層 render 都是一個
 * 全新的函式參考，React 視為不同的元件型別 → 卸載舊 DOM、掛新的 →
 * `<input>` 被銷毀重建 → 焦點消失 → iOS 鍵盤收起來（`CashRate` 咬過一次）。
 *
 * `type="text"` 不能改成 `type=number`：後者放不進逗號，
 * 而且不支援 selection API（`setSelectionRange` 拋錯後游標歸 0、字元倒序，#13）。
 */
function AmountInput({ id, value, decimals, className, placeholder, onChange, ariaLabel }: {
  id?: string; value: string; decimals: 0 | 2; className?: string;
  placeholder?: string; onChange: (v: string) => void; ariaLabel?: string;
}) {
  return (
    <input
      id={id} type="text" inputMode="decimal" className={className}
      value={value} placeholder={placeholder} aria-label={ariaLabel}
      style={{ '--em': digitsEm(value || placeholder || '') } as React.CSSProperties}
      onChange={e => {
        const el = e.target;
        const caret = el.selectionStart ?? el.value.length;
        const next = formatAmount(el.value, decimals);
        onChange(next);
        /* 游標保位：不還原的話每打一個字就跳到最後，「308500」會打成倒序 */
        const pos = caretAfterFormat(el.value, caret, next);
        requestAnimationFrame(() => {
          if (document.activeElement === el) { try { el.setSelectionRange(pos, pos); } catch { /* 不支援就算了 */ } }
        });
      }}
      /* 🔴 修-12　整數欄離開時四捨五入（`150.5`→`151`）。打字當下不動，數字才不會併進整數 */
      onBlur={() => {
        if (decimals !== 0 || !value.includes('.')) return;
        onChange(roundWholeAmount(value));
      }}
    />
  );
}

interface Props {
  tripId: string;
  trip: TripWithMembers;
  expenseId?: string;
  /** `saved`＝這次關閉是因為**真的寫進去了**（存檔或刪除）。
   *  已結算的行程改了帳，結算數字就過期，由呼叫端決定要不要提醒。 */
  onClose: (saved?: boolean) => void;
}

type SplitKind = 'shared' | 'individual' | 'single';

export interface FormState {
  title: string;
  emoji: string;
  emojiManual: boolean;
  date: string;
  forAmt: string;
  twdAmt: string;
  pay: string;
  payer: string | null;
  kind: SplitKind;
  parts: string[];              // 一起分的參與者／只算一個人時就是那一位
  single: string | null;        // 只算一個人選的人（individual_member_id）
  indiv: Record<string, string>;
  fillCur: SplitFillCurrency;
  /* 🔴 實作-AA-1　**兩個填寫模式各自保有一份值**，各帶一個「這一份是誰填的」旗標。
     切幣別原本只是換一個單位去解讀同一串數字（12,000 韓元變成 12,000 台幣），
     Rozi 的那筆因此從 `₩ 30,000／₩ 30,000 ✓` 變成 `差 $ 29,310`。
     `indivAlt` 是**另一個模式**的那一份；`indivOwn`／`indivAltOwn` 記「是使用者
     自己打的（true）還是系統換算填進去的（false）」——使用者自己打的不准被覆蓋。

     ⚠️ 三個都是**選填**：`save-rows.test.ts` 直接手搓 `FormState`，而那個檔不在
     這一節的白名單裡。`blankForm()`／`fromExpense()` 一律會給值，
     只有測試 fixture 會省略——所以讀的地方要能吃 undefined。 */
  indivAlt?: Record<string, string>;
  indivOwn?: boolean;
  indivAltOwn?: boolean;
  partsOpen: boolean;           // 「要排除誰？」是否展開
  onSpot: boolean;
  sponsor: boolean;
  /** S-04 的備註。**只有這裡看得到**——S-03／S-05／S-06 都不顯示。不參與任何計算 */
  note: string;
  /** 只有帳單會用：哪張卡刷的 */
  cardId?: string | null;
  /** 只有帳單會用：這筆是退款（資料庫存負數，畫面填正數） */
  refund?: boolean;
  /** 代購。帳單沒有 */
  px?: ProxyForm;
}

/** 這一筆有誰參與。`single`（只算一個人）就是那一位。 */
export function partsOfForm(form: FormState): string[] {
  const f = withProxy(form);
  return f.kind === 'single' ? (f.single ? [f.single] : []) : f.parts;
}

/**
 * R-10　切換分帳方式。切到「只算一個人」時**一定有人**：
 * 之前選過的那位 → 付款人 → 第一位成員。不會出現沒選人的狀態。
 * 抽成純函式，單元測試直接打。
 */
export function switchKind(
  f: FormState, k: SplitKind, members: { id: string }[],
): FormState {
  /* 0 人切到「各付各的」→ 大家勾回來（照原型 S-04 的切換規則）。
     「各付各的」畫面沒有勾選名單，留在 0 人只會變成一個改不了的死角。 */
  if (k === 'individual' && f.parts.length === 0) return { ...f, kind: k, parts: members.map(m => m.id) };
  if (k !== 'single') return { ...f, kind: k };
  return { ...f, kind: k, single: f.single ?? f.payer ?? members[0]?.id ?? null };
}

/** R-10　這一筆一個人都沒有（一起分全部取消勾選）。存檔要擋、畫面要提示。 */
export function hasNoParts(f: FormState): boolean {
  return partsOfForm(f).length === 0;
}

/** 表單狀態換成 `calc()` 吃的形狀。金額一律用未帶正負號的原值，符號在 row 那層才套。 */
export function formToExpense(form: FormState, parts: string[], cur = '') {
  const f = withProxy(form);
  return {
    expense_type: f.kind === 'individual' ? 'individual' : 'shared',
    individual_member_id: f.kind === 'single' ? f.single : null,
    /* 🔴 一律走 `parseAmount()`——欄位裡是「308,500」，`Number()` 會回 NaN，
       帳直接壞掉而且不會有任何警告。 */
    foreign_amount: parseAmount(f.forAmt),
    twd_amount:     parseAmount(f.twdAmt),
    split_fill_currency: f.fillCur,
    payer_member_id: f.payer,
    is_sponsor: f.sponsor,
    expense_splits: parts.map(id => ({
      member_id: id, is_participating: true,
      split_amount:         f.fillCur === 'FOR' ? null : parseAmount(f.indiv[id]),
      split_amount_foreign: f.fillCur === 'FOR' ? parseAmount(f.indiv[id]) : null,
    })),
    expense_proxy_items: proxyItems(f, cur),
  };
}

/**
 * 表單狀態 → **要寫進資料庫的兩組 row**。抽成純函式，因為存出去的形狀
 * 必須能被單元測試直接斷言——只驗畫面文字驗不到「存進去的是什麼」，
 * 而這一輪兩條會算錯帳的路徑，錯的都是存進去的東西，畫面上完全正常。
 *
 * 🔴 兩條路徑的共同根因：**前端把外幣當成「之後再換算」的東西，
 * 後端結算只認台幣欄位，中間沒有任何一段負責把外幣變成台幣。**
 * 這個函式就是那一段。算式一律取自 `calc()`，**不在這裡另寫一套**——
 * 畫面顯示的數字與存進去的數字若不是同一段程式算的，早晚會差一塊錢而沒人發現。
 */
/**
 * 🔴 修-12　整數欄（台幣一律是；外幣看 `decimalsFor()`）四捨五入。
 * 各自金額：填台幣 → 整數；填外幣 → 跟外幣欄同一個規則。兩位小數的欄位原樣不動。
 */
export function roundWholeFields(f: FormState, forDecimals: 0 | 2): FormState {
  const forWhole = forDecimals === 0;
  const indivWhole = f.fillCur === 'FOR' ? forWhole : true;
  const indiv: Record<string, string> = {};
  for (const [id, v] of Object.entries(f.indiv)) indiv[id] = indivWhole ? roundWholeAmount(v) : v;
  return { ...f, twdAmt: roundWholeAmount(f.twdAmt),
           forAmt: forWhole ? roundWholeAmount(f.forAmt) : f.forAmt, indiv };
}

export function buildRows(
  f: FormState,
  trip: TripWithMembers,
  members: TripWithMembers['trip_members'],
  ctx: { tripId: string },
): {
  row: Record<string, unknown>;
  splitRows: Record<string, unknown>[];
  c: ExpenseCalc;
} {
  /* 🔴 修-12　存檔前把整數欄四捨五入。游標還在欄位裡就按存檔（沒觸發離開）也一樣，
     不准把 `150.5` 當 `1505` 或 `150.5` 存進去 */
  f = roundWholeFields(withProxy(f), decimalsFor(trip.currency));
  const parts = partsOfForm(f);
  const c = calc(formToExpense(f, parts, trip.currency) as never, trip, members);
  const sign = f.sponsor ? -1 : 1;
  const forRaw = parseAmount(f.forAmt), twdRaw = parseAmount(f.twdAmt);
  const forNum = forRaw == null ? null : sign * forRaw;
  /* 🔴 只填外幣、而這趟的匯率算得出台幣 → **存檔當下就換算**。
     留 `twd_amount=null`＋`twd_pending=true` 的後果：畫面用行程匯率推算得好好的、
     金額也對，但結算引擎 `.eq("twd_pending", false)` **整筆跳過**——
     總額對不起來，而畫面上不會有任何一句話說它被跳過。
     `c.twdFromRate` 就是 `calc()` 說「這個台幣是我用匯率推出來的」。 */
  const twdNum = twdRaw != null ? sign * twdRaw
               : c.twdFromRate ? sign * c.twdTotal
               : null;

  const row: Record<string, unknown> = {
    /* 誰記的由資料庫認登入的人，這裡不送：編輯時送了，別人記的帳會變成自己記的 */
    trip_id: ctx.tripId,
    /* 「當場就清了」不用選付款人，但資料庫這一欄不能空，空著整筆存不進去。
       帶第一位成員（跟「只算一個人」沒選付款人時同一條規則）；這筆不進結算，不影響誰欠誰 */
    payer_member_id: f.payer ?? (f.onSpot && !f.sponsor ? members[0]?.id ?? null : null),
    title: f.title.trim(), category_emoji: f.emoji,
    category_emoji_manual: f.emojiManual,
    expense_date: f.date,
    foreign_amount: forNum, twd_amount: twdNum,
    /* 🔴 S-04-29　空欄就自動寫 pending。沒有這一段，S-04-8 拿掉 toggle 之後
       會存出「金額 null 但 pending false」的列，結算整趟回 422。 */
    foreign_pending: forNum == null, twd_pending: twdNum == null,
    /* 🔴 實作-Q-1d　「這個台幣是系統算的」的**唯一依據**。
       改匯率時只有 true 的會被重算——使用者自己手打的一筆都不准動。
       不要用 `exchange_rate` 有沒有值來猜：手打台幣時它也會被寫入。 */
    twd_from_rate: c.twdFromRate,
    exchange_rate: forNum && twdNum ? Math.abs(twdNum / forNum) : null,
    /* 支付方式是這趟自訂的清單，enum 塞不下 → 走 payment_label */
    payment_method: (['cash', 'credit_card', 'stored_value'].includes(f.pay)
      ? f.pay : 'cash') as PaymentMethod,
    payment_label: f.pay,
    expense_type: (f.sponsor ? 'shared'
      : f.kind === 'individual' ? 'individual' : 'shared') as ExpenseType,
    individual_member_id: f.kind === 'single' ? f.single : null,
    split_fill_currency: f.fillCur,
    settled_on_spot: f.sponsor ? false : f.onSpot,
    is_sponsor: f.sponsor,
    /* 空的時候存 **null 不是空字串**——空字串會讓「有沒有寫備註」多一個未定義分支 */
    note: f.note.trim() === '' ? null : f.note.trim(),
  };

  const splitRows = parts.map(id => {
    const v = parseAmount(f.indiv[id]);
    /* 「各自付各的」＋填的是外幣，才需要回推台幣。其餘情形照舊。 */
    const isFor = f.kind === 'individual' && f.fillCur === 'FOR';
    /* 🔴 填外幣時 `split_amount` **一定要算出來**。
       引擎的條件是 `if (!s.split_pending && s.split_amount !== null)`，
       兩個缺一該成員這一筆就是 0，差額全歸付款人——
       一筆「各自付各的」變成**其他人 0 元、付款人一個人扛整筆**。
       金額看起來是合的（總額對得上），所以對帳時很難發現。
       引擎全檔**沒有任何一處讀 `split_amount_foreign`**。
       台幣值取 `c.shares[id]`：§2.2 的比例回推（不用匯率），
       而且四捨五入的差額已經在 `shares` 裡歸給付款人了。 */
    const twdShare = isFor ? (c.shares[id] ?? null) : v;
    return {
      member_id: id, is_participating: true,
      /* P1-0：填的是外幣就存進 `split_amount_foreign`，那是使用者輸入的原始值 */
      split_amount:         twdShare,
      split_amount_foreign: isFor ? v : null,
      /* 只看「使用者填沒填」是不夠的——填了外幣但整筆台幣算不出來時，
         `split_amount` 是 null 而 pending 卻是 false，引擎就靜默算成 0。
         要看的是**台幣算不算得出來**。 */
      split_pending: f.kind === 'individual' ? twdShare == null : false,
    };
  });

  return { row, splitRows, c };
}

function blank(
  trip: TripWithMembers, members: TripWithMembers['trip_members'],
  recent: { expense_date: string; created_at: string; deleted_at?: string | null }[] = [],
): FormState {
  return {
    title: '', emoji: '➕', emojiManual: false,
    date: defaultExpDate(trip, recent), forAmt: '', twdAmt: '',
    /* #33-4 預設是清單的第一項，不寫死「現金」——使用者可能把清單改成只有信用卡 */
    pay: paymentsOf(trip)[0],
    payer: null, kind: 'shared', parts: members.map(m => m.id), single: null,
    indiv: {}, fillCur: 'TWD', indivAlt: {}, indivOwn: false, indivAltOwn: false,
    partsOpen: false, onSpot: false, sponsor: false, note: '', px: NO_PROXY,
  };
}

/** 存著的帳 → 表單。匯出給單元測試直接驗「打開再存，金額不變」 */
export function fromExpense(
  e: ExpenseWithSplits, members: TripWithMembers['trip_members'],
  trip: Pick<TripWithMembers, 'cash_rate_twd' | 'cash_rate_foreign'>, cur: string,
): FormState {
  const on = e.expense_splits.filter(s => s.is_participating).map(s => s.member_id);
  const px = fromProxies(e, cur);
  const indiv: Record<string, string> = {};
  for (const s of e.expense_splits) {
    const v = e.split_fill_currency === 'FOR' ? s.split_amount_foreign : s.split_amount;
    if (v != null) indiv[s.member_id] = formatAmount(String(v), 2);
  }
  /* 贊助存的是負數，表單裡一律正數，存檔時 `buildRows()` 才加負號。
     帶著負號打開再存會負負得正，扣抵變成支出，結算差兩倍 */
  const show = (v: number | null) => (v == null ? '' : formatAmount(String(e.is_sponsor ? Math.abs(v) : v), 2));
  const f: FormState = {
    title: e.title, emoji: e.category_emoji, emojiManual: e.category_emoji_manual,
    date: e.expense_date,                                   // 編輯既有消費沿用該筆原本的日期
    forAmt: show(e.foreign_amount),
    twdAmt: show(e.twd_amount),
    pay: e.payment_label ?? e.payment_method,
    payer: e.payer_member_id,
    kind: e.individual_member_id ? 'single' : (e.expense_type === 'individual' ? 'individual' : 'shared'),
    /* 🔴 R-10　0 人的舊帳**照實顯示 0 人**，不准自動變成全部勾選——
       那等於使用者沒動手、帳就被改掉了。`personal`（自己的）本來就沒有參與列，維持原樣。 */
    /* 代購「剩下的算我自己的」只存了付款人一位，切回「一起分」要是大家 */
    parts: !px.on || px.rest === 'all' ? (on.length || e.expense_type !== 'personal' ? on : members.map(m => m.id)) : members.map(m => m.id),
    single: e.individual_member_id,
    /* 載入既有紀錄：存的那一邊是**使用者的**（不准被切幣別覆蓋），另一邊是空的 */
    indiv, fillCur: e.split_fill_currency,
    indivAlt: {}, indivOwn: true, indivAltOwn: false,
    /* 0 人時直接展開名單，提示與可以重新勾的人一起出現 */
    partsOpen: on.length === 0 && e.expense_type !== 'personal' && !e.individual_member_id,
    onSpot: e.settled_on_spot, sponsor: e.is_sponsor,
    note: e.note ?? '', px,
  };
  /* 代購要分得出「總額沒改過」，記下打開時的兩欄 */
  const seen = (x: FormState): FormState => px.on ? { ...x, px: { ...px, sums: [x.forAmt, x.twdAmt] } } : x;
  /* 台幣是系統用匯率換算的：跟新增時一樣留空、顯示「自動」。填成使用者打的，改了外幣台幣不會跟著變，
     之後改匯率也不會重算。現在算出來的跟存著的不一樣（匯率清掉了）就照存著的，不追溯 */
  if (e.twd_from_rate && e.twd_amount != null) {
    const auto = { ...f, twdAmt: '' }, c = calc(formToExpense(auto, partsOfForm(auto)) as never, trip, members);
    if (c.twdFromRate && c.twdTotal === Math.abs(e.twd_amount)) return seen(auto);
  }
  return seen(f);
}

export default function ExpenseFormSheet(props: Props) {
  return props.trip.kind === 'statement' ? <CardForm {...props} /> : <Form {...props} />;
}

/** 從帳單列表記一筆：還不知道是哪一份帳單 */
export function NewCardExpense({ onClose }: Pick<Props, 'onClose'>) {
  const [trip] = useState(noBill);
  return <CardForm tripId={NO_BILL} trip={trip} onClose={onClose} />;
}

/** 帳單的表單要先有卡片和通訊錄，不然認不出算誰的 */
function CardForm(props: Props) {
  const { toast } = useToast();
  const cards = useQuery({ queryKey: ['cards'], queryFn: fetchCards }), people = useQuery({ queryKey: ['people'], queryFn: fetchPeople });
  const failed = (cards.isError && !cards.data) || (people.isError && !people.data), { onClose } = props;
  useEffect(() => { if (failed) { toast(MSG_CARDS_UNREAD); onClose(); } }, [failed]);  // eslint-disable-line react-hooks/exhaustive-deps
  const book = useMemo(() => cards.data && people.data ? { cards: cards.data, people: people.data } : null, [cards.data, people.data]);
  return book && <Form {...props} book={book} />;
}

function Form({ tripId, trip, expenseId, onClose, book }: Props & { book?: CardBook }) {
  const isEdit  = Boolean(expenseId);
  const qc      = useQueryClient();
  const base    = [...trip.trip_members].sort((a, b) => a.sort_order - b.sort_order);
  /* 帳單：一打開就選好這份帳單的主卡（照原型），日期不能落到別的月份 */
  const fresh = (recent?: Parameters<typeof blank>[2]): FormState => {
    const b = blank(trip, base, recent);
    if (!book) return b;
    const own = book.cards.find(c => c.id === trip.card_id) ?? primaryCards(book.cards)[0];
    const date = own && trip.end_date && periodFor(own.statement_day, b.date).end !== trip.end_date ? trip.end_date : b.date;
    return pickCard({ ...b, date }, trip, book, own?.id ?? null);
  };
  const cur     = trip.currency;
  const sym     = getCurrencySymbol(cur);
  const pays    = paymentsOf(trip);
  const { toast } = useToast();
  const role = useRole(trip);

  const { data: existing, error: loadErr } = useQuery<ExpenseWithSplits | null>({
    queryKey: ['expense', expenseId],
    queryFn: async () => {
      if (!expenseId) return null;
      const { data, error } = await supabase
        .from('expenses').select(EXPENSE_ROW).eq('id', expenseId).single();
      if (error) throw error;
      return data as ExpenseWithSplits;
    },
    enabled: isEdit,
    ...freshWhen(role.shared),
  });

  /* 🔴 修-2　**讀不到這一筆時，不准畫成空白表單。**
     這支查詢的 error 原本沒有被接住：離線時它失敗 → `existing` 是 undefined →
     表單靜靜地停在 `blank()`，看起來像「這筆什麼都沒填」。使用者改個標題按「記下來」，
     擋下他的是「先選這筆是誰付的」——從頭到尾沒有一個字提到連不上網路。
     （這與 AF-2／3／4 修的是同一個毛病：讀不到被畫成沒有資料。那一輪修了四個畫面，
     漏掉這張表單。）

     退回清單那一份：使用者就是從 S-03 的清單點進來的，那份資料**已經在快取裡**，
     欄位形狀（`*, expense_splits(*)`）與這支查詢完全相同。有它就照舊能編、能存。 */
  const cachedRow = isEdit && loadErr
    ? (qc.getQueryData<ExpenseWithSplits[]>(['expenses', tripId]) ?? [])
        .find(e => e.id === expenseId) ?? null
    : null;
  const loaded = existing ?? cachedRow;

  /* 事後補記時要跟著「最後建立的那一筆」走（S-4），所以要知道這趟已經有哪些消費。
     只讀 3 個欄位，不是整份消費——這支查詢每次開「記一筆」都會跑。 */
  const { data: recent = [] } = useQuery({
    queryKey: ['expense-dates', tripId],
    queryFn: async () => {
      const { data } = await supabase
        .from('expenses').select('expense_date, created_at, deleted_at')
        .eq('trip_id', tripId).is('deleted_at', null)
        .order('created_at', { ascending: false }).limit(1);
      return (data ?? []) as { expense_date: string; created_at: string; deleted_at: string | null }[];
    },
    enabled: !isEdit && tripId !== NO_BILL,
    staleTime: 0,
  });

  /* 沒存就關掉的內容。只有新增才有；編輯既有消費不留 */
  const [draft, setDraft] = useState(() => isEdit ? null
    : loadDraft(tripId, fresh(), book ? everyone(trip, book) : base.map(m => m.id),
        qc.getQueryData<ExpenseWithSplits[]>(['expenses', tripId]) ?? []));
  /* 這一筆將來在資料庫的編號。重按「記下來」帶同一個，才不會存成兩筆 */
  const idRef   = useRef<string>('');
  if (!idRef.current) idRef.current = draft?.id ?? newId();
  /* 送出當時的內容；null＝這張表單還沒送出過 */
  const sentRef = useRef<string | null>(draft?.sent ?? null);
  /* 這個編號可能（或確定）已經有一筆存好的帳：上次送出過又重開，或剛收到「存好了」 */
  const mayExist = useRef(Boolean(draft?.sent));
  /* 送出過不只一種內容，就不知道資料庫裡是哪一種 */
  const mixedRef = useRef(Boolean(draft?.mixed));
  const busy = useRef(false);
  /* 別人記的、問過了說不是同一筆的 */
  const apart = useRef(new Set(draft?.apart));
  const newDraftId = () => {
    idRef.current = newId(); sentRef.current = null; mayExist.current = false; mixedRef.current = false; apart.current = new Set();
  };
  const keepDraft = () => saveDraft(tripId, { id: idRef.current, sent: sentRef.current, mixed: mixedRef.current, apart: [...apart.current], f });

  /* 這張表單送過代購件：之後關掉代購再存，要說清楚是清空 */
  const pxSent = useRef(false);
  /* 存的時候才知道的、資料庫現在的代購件（別人剛改過） */
  const nowRef = useRef<ExpenseProxyItem[] | null>(null);

  const [f, setF] = useState<FormState>(() => draft?.f ?? fresh());
  const members = book ? membersFor(trip, book, f.cardId) : base;
  useEffect(() => {
    if (isEdit) return;
    if (worthKeeping(f)) keepDraft();
    else clearDraft(tripId, idRef.current);
  }, [f, isEdit, tripId]);
  /* 查詢是非同步的：初始值算的時候還沒有資料，到位之後要把日期補正一次。
     **只在使用者還沒動過日期時補**，不然會蓋掉他自己選的。 */
  const dateTouched = useRef(Boolean(draft));
  useEffect(() => {
    if (isEdit || dateTouched.current || !recent.length) return;
    setF(s2 => ({ ...s2, date: fresh(recent).date }));
  }, [recent, isEdit, trip]);  // eslint-disable-line react-hooks/exhaustive-deps
  const [showDelete, setShowDelete] = useState(false);
  /* 付款人沒選時**不能靜默失敗**——按鈕看起來按得下去、按了什麼都不說，
     使用者只會覺得 App 壞了。用與其他欄位同一套 errors 機制。 */
  const [errors, setErrors] = useState<Record<string, string>>({});
  const payerRowRef = useRef<HTMLDivElement | null>(null);
  const noPartsRef = useRef<HTMLDivElement | null>(null);
  const pxRef = useRef<HTMLDivElement | null>(null);
  /* 每次因為 0 人被擋下就 +1；當作提示的 key，讓閃一下的動畫每次都重播 */
  const [nudge, setNudge] = useState(0);

  const latest = useRef(f);
  latest.current = f;
  /* 打開時看到的那一份：第幾版、表單長怎樣。使用者已經動手改了，背景重讀到新的也不可以蓋掉他打的；
     版本也停在打開的那一版，存檔時資料庫才認得出中間別人改過 */
  const opened = useRef<{ version: number; snap: string; row: CurrentExpense } | null>(null);
  useEffect(() => {
    if (!loaded || (opened.current && snapshot(latest.current) !== opened.current.snap)) return;
    const next = book ? fromCardExpense(fromExpense(asPeople(loaded, trip), members, trip, cur), loaded, trip, book) : fromExpense(loaded, base, trip, cur);
    opened.current = { version: loaded.version, snap: snapshot(next), row: loaded as CurrentExpense };
    setF(next);
  }, [loaded]);  // eslint-disable-line react-hooks/exhaustive-deps
  /* 存的時候發現別人先改過（now 是現在那一份）或刪掉了（now 是 null） */
  const [clash, setClash] = useState<{ now: CurrentExpense | null; diff: Diff[] } | null>(null);

  /* 別人已經記了一樣的，正在問是不是同一筆 */
  const [twins, setTwins] = useState<Twin[] | null>(null);
  /* 日常、帳單或旅遊已經有一樣的 */
  const [elsewhere, setElse] = useState<Candidate | null>(null);
  const near = useNearbyElsewhere(f.date, book ? 'statement' : 'trip', !isEdit);
  const asking = useRef(false);
  asking.current = twins !== null || elsewhere !== null;
  /* 正在查別人有沒有記過：還沒真的送出，這時關掉會像存好了、其實沒有。最多幾秒，先不給關 */
  const [looking, setLooking] = useState(false);
  const tryClose = () => { if (!looking && !waiting) onClose(); };
  const gone = useRef(false);
  useEffect(() => { gone.current = false; return () => { gone.current = true; }; }, []);

  useEffect(() => isEdit ? undefined : onExpenseSaved((id, sent) => {
    /* 正在等的那次成功了會自己關掉表單；這裡只管說過「連不上」之後才存好的 */
    if (id !== idRef.current || busy.current) return;
    /* 正在問的時候前一次才存好：表單先不要清，等他回答 */
    if (snapshot(latest.current) === sent && !asking.current) { clearAll(); toast(MSG_SAVED_LATE); }
    else mayExist.current = true;
  }));

  function clearAll() {
    clearDraft(tripId, idRef.current);
    newDraftId(); dateTouched.current = false;
    setDraft(null); setErrors({}); setF(fresh(recent));
  }

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF(s => ({ ...s, [k]: v }));

  /* 🔴 修-2　連快取那份都沒有（例：直接從連結進來、又離線）時的最後一道。
     這時候表單裡是一張空白的 `blank()`，存下去等於**把原本那筆洗成空的**。
     所以不送出，並且說出真正的原因——不是讓「先選這筆是誰付的」去頂替。
     回 true 表示「這一次不要存」。 */
  function blockedByLoad(): boolean {
    if (!isEdit || loaded) return false;
    toast(isOffline(loadErr) ? MSG_SAVE_OFFLINE : MSG_SAVE_FAIL);
    return true;
  }

  /* 存檔前的檢查。**只擋真的存不下去的**——金額空白照樣放行（S-04-8）。 */
  function validate(): boolean {
    const errs: Record<string, string> = {};
    /* 「當場就清了」＝沒有人代墊，本來就不需要付款人 */
    if (book && !book.cards.some(c => c.id === f.cardId)) errs.payer = '先選是哪張卡刷的';
    /* 贊助不算當場清，要知道錢在誰手上 */
    else if ((!f.onSpot || f.sponsor) && !f.payer) errs.payer = '先選這筆是誰付的';
    /* R-10　0 人的帳存不進去（結算時錢算進付款人付出、卻沒有人分攤）。
       提示本身已經在參與者下方，這裡只負責擋住並把畫面帶過去。 */
    if (hasNoParts(f)) {
      errs.parts = MSG_NO_PARTS;
      /* 提示早就在畫面上時，擋下之後畫面毫無變化，跟「按了沒反應」分不出來——閃一下 */
      setNudge(x => x + 1);
    }
    const px = book ? '' : proxyError(f, cur, c.twdPending ? null : c.twdTotal);
    if (px) errs.px = px;
    setErrors(errs);
    /* jsdom 沒實作 scrollIntoView，真實瀏覽器有——多一個 ?. 讓測試不要噴 unhandled error */
    if (errs.payer) payerRowRef.current?.scrollIntoView?.({ block: 'center' });
    else if (errs.px) requestAnimationFrame(() => pxRef.current?.scrollIntoView?.({ block: 'center' }));
    /* 等名單展開畫好再捲——先捲的話，展開後提示會被推到「記下來」底下 */
    else if (errs.parts) requestAnimationFrame(() =>
      noPartsRef.current?.scrollIntoView?.({ block: 'center' }));
    return Object.keys(errs).length === 0;
  }

  /* S-04-3 類別 emoji 就地編輯。手動改過就寫 emojiManual，之後改標題不再覆蓋。 */
  const inline = useInlineEdit((_k, v) => setF(s => ({ ...s, emoji: v, emojiManual: true })));

  function onTitle(v: string) {
    setF(s => ({ ...s, title: v, emoji: s.emojiManual ? s.emoji : emojiForTitle(v) }));
  }

  /* 用同一支 calc() 算——表單看到的數字與 S-03 列表看到的必須是同一套邏輯，
     而且**與存進去的數字也是同一套**（`buildRows()` 走的是同一個 `formToExpense`）。 */
  const parts = partsOfForm(f);
  const c = useMemo(
    () => calc(formToExpense(f, parts, trip.currency) as never, trip, members),
    [f, parts, trip, members]);

  const rate = tripRate(trip), eff = withProxy(f);

  // ── 存檔 ──────────────────────────────────────────────────────────────────────
  /** 我改的跟資料庫現在的差在哪裡，用畫面上的說法比 */
  const factsCtx = { currency: cur, members: base.map(m => m.id), name: nameOfMember(base) };
  const factsOf = (e: CurrentExpense) => facts({ ...e }, e.expense_splits.map(s => ({ ...s })), factsCtx, e.expense_proxy_items);
  const against = (now: CurrentExpense): Diff[] => {
    const mine = buildRows(f, trip, members, { tripId });
    return diffFacts(facts(mine.row, mine.splitRows, factsCtx, book ? undefined : proxyItems(withSpare(f), cur)), factsOf(now));
  };
  /** 對方那次跟我打開時看到的一樣（只是重存一次），或改得跟我一樣：不用問 */
  const sameToMe = (now: CurrentExpense) =>
    /* 沒邀人的行程，中間改的是自己另一支手機：照舊直接存。版本一律會送，因為「有沒有旅伴」可能還沒讀到、或剛剛才加入 */
    !role.shared && (!now.updated_by || now.updated_by === trip.owner_id) || !against(now).length || Boolean(opened.current && !diffFacts(factsOf(opened.current.row), factsOf(now)).length);

  /** 日常、帳單（或旅遊）是不是已經記過這一筆：兩邊都記，家人會被要兩次錢。
      打開表單時就先讀好；還在讀就等（見 useAfterRead），讀不到就不問，不擋存檔 */
  function sameElsewhere(): Candidate | undefined {
    const { row, c: mine } = buildRows(f, trip, members, { tripId }), a = amountsOf(row, mine);
    if (!a.twd || a.twd <= 0 || row.is_sponsor) return undefined;
    /* 兩邊付的人不一樣就不問：例如日常記小美付的、帳單是主卡付的，兩邊各算各的剛好對，少記一邊反而會少要錢 */
    const holder = book && book.cards.find(x => x.id === f.cardId), main = holder && primaryOf(book.cards, holder).holder_person_id;
    const person = book?.people.find(p => p.id === main), mate = book || f.onSpot ? undefined : members.find(m => m.id === f.payer);
    /* 旅伴在別人開的行程裡：這趟連的是別人的通訊錄，只認得出是不是自己 */
    const self = near.data?.self, myself = role.mate ? role.me : trip.owner_member_id;
    const by: Payer | null = person ? { person: person.id, name: person.name, me: self ? person.id === self : undefined }
      : mate ? { person: role.mate ? null : mate.person_id, name: mate.name, me: myself ? mate.id === myself : undefined } : null;
    const L = (near.data?.list ?? []).filter(x => !apart.current.has(x.id!) && !(by && x.payer && surelyDifferent(by, x.payer)))
      /* 這筆有外幣：銀行換的台幣會差一點。日常只記台幣，要一樣才問 */
      .map(x => (a.foreign && x.where !== '日常' ? { ...x, foreign: true } : x));
    return findDuplicate(Math.round(a.twd), f.date, L);
  }

  /** 新記的這一筆，別人是不是已經記過。查不到最新的就看清單上那一份，不能因為這樣存不了 */
  async function sameByOthers(): Promise<Twin[]> {
    const me = myId();
    if (book || role.alone || !me) return [];
    const { row, c: mine } = buildRows(f, trip, members, { tripId });
    const amounts = amountsOf(row, mine);
    if (!amounts.foreign && !amounts.twd) return [];
    const ctl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined, rows: ExpenseWithSplits[] | null = null;
    setLooking(true);
    try {
      const late = new Promise<{ data: null; error: true }>(r => { timer = setTimeout(() => { ctl.abort(); r({ data: null, error: true }); }, LOOK_MS); });
      const { data, error } = await Promise.race([late, supabase.from('expenses').select(EXPENSE_ROW)
        .eq('trip_id', tripId).eq('expense_date', f.date).is('deleted_at', null).abortSignal(ctl.signal)]);
      if (!error) rows = data as ExpenseWithSplits[];
    } catch { /* 用清單上那一份 */ } finally { clearTimeout(timer); setLooking(false); }
    if (gone.current) return [];   // 整頁都離開了，沒有地方問：照存，不能悄悄不見
    rows ??= qc.getQueryData<ExpenseWithSplits[]>(['expenses', tripId]) ?? [];
    return findTwins({ id: idRef.current, date: f.date, amounts }, rows, { me, apart: apart.current, calcOf: e => calc(e, trip, members) });
  }

  const save = useMutation({
    mutationFn: guardedWrite(async () => {
      const rows = async () => {
        const r = buildRows(g, trip, members, { tripId });
        if (book) return placeRows(toCardRows(f, r, loaded ?? null), f, trip, book, loaded ?? null);
        const there = nowRef.current ?? opened.current?.row.expense_proxy_items ?? [];
        const proxies = proxyRows(await settlePeople(dropHidden(g, there), qc, there), cur);
        /* 沒有代購、以前也沒有過，就不送：這一筆跟代購無關 */
        const send = proxies.length || there.length || loaded?.expense_proxy_items?.length || mayExist.current || pxSent.current;
        pxSent.current ||= proxies.length > 0;
        return { ...r, ...(send ? { proxies } : {}) };
      };
      let g = f;
      let before: { sent: string | null; mixed: boolean } = { sent: null, mixed: false };
      if (!isEdit) {
        if (mayExist.current && sentRef.current && isAnother(sentRef.current, f)) { newDraftId(); g = renewIds(f); setF(g); }
        before = { sent: sentRef.current, mixed: mixedRef.current };
        mixedRef.current ||= sentRef.current !== null && sentRef.current !== snapshot(g);
      }
      const sent = snapshot(g);
      const eid = expenseId ?? idRef.current;
      if (!isEdit) {
        sentRef.current = sent;
        dateTouched.current = true;   // 送出後日期不可以再自己變，否則會被當成改過
        keepDraft();
        /* 送出的記號要在查之前就寫好：查的時候離開再回來改打別的，才知道這個編號用過了 */
        const same = await sameByOthers();
        if (same.length) {   // 要先問，等於這次沒有送出：記號退回去
          sentRef.current = before.sent; mixedRef.current = before.mixed;
          saveDraft(tripId, { id: eid, sent: before.sent, mixed: before.mixed, apart: [...apart.current], f: latest.current });
          throw new AskSame(same);
        }
        const other = gone.current ? undefined : sameElsewhere();   // 離開了就沒有地方問，照存
        if (other) {
          sentRef.current = before.sent; mixedRef.current = before.mixed;
          saveDraft(tripId, { id: eid, sent: before.sent, mixed: before.mixed, apart: [...apart.current], f: latest.current });
          throw new AskElsewhere(other);
        }
      }
      /* 收尾放這裡不放 onSuccess：超過 15 秒才存好的那次不會走 onSuccess，內容一樣要清掉、清單要更新 */
      try {
        let version = isEdit && !book ? opened.current?.version : undefined, kept;
        for (let i = 0; ; i++) {
          try { kept = await writeExpense(eid, { rows, sent, version }, { create: !isEdit }); break; } catch (e) {
            if (i < 2 && e instanceof ExpenseClash && e.current && e.kind === 'conflict' && sameToMe(e.current)) { version = e.current.version; nowRef.current = e.current.expense_proxy_items ?? []; continue; }
            throw e;
          }
        }
        if (!isEdit && kept !== 'deleted') draftSaved(tripId, eid, kept.sent);
      } finally {
        qc.invalidateQueries({ queryKey: ['expenses', tripId] });
        qc.invalidateQueries({ queryKey: ['expense', eid] });
        qc.invalidateQueries({ queryKey: ['trip-member-usage', tripId] });
        refreshDues(qc);
        if (book) refreshCards(qc);
      }
      return eid;
    }),
    onMutate: () => { busy.current = true; },
    onSettled: () => { busy.current = false; },
    onSuccess: (eid) => {
      /* 🔴 實作-V-1　編輯表單自己有一支 `['expense', expenseId]`（**單數**）的查詢，
         但存檔後只清了 `['expenses', tripId]`（**複數**，整份清單）。
         兩個 key 不同 → 單筆的快取沒被清 → 全站 `staleTime: 30_000`
         讓她在 30 秒內重新打開同一筆會看到**舊資料**。
         Rozi：「再重新進入該筆消費紀錄看，他更新的時間好像有時間差。」
         ⚠️ 不要改 `staleTime`（那是全站設定），也不要在關表單前 await refetch
         （她正在大量登錄，每一筆都慢一拍比偶爾看到舊資料更煩）。 */
      qc.invalidateQueries({ queryKey: ['expenses', tripId] });
      qc.invalidateQueries({ queryKey: ['expense', eid] });
      /* 事後補記的預設日期讀的是「最後建立的那一筆」，新增之後也要重取 */
      qc.invalidateQueries({ queryKey: ['expense-dates', tripId] });
      toast(bill && !bill.stay && !c.twdPending ? `記進 ${billName(bill.ym)}了` : saveToastFor({
        pending: c.twdPending,
        blanks: c.blanks.map(id => members.find(m => m.id === id)?.name ?? ''),
        noForTotal: c.noAutoReason === 'noForeignTotal', cur,
      }));
      onClose(true);
    },
    /* 🔴 實作-文-1　不再把後端原文丟到畫面上（斷網時那句是 `Failed to fetch`）。
       原文留給 console；畫面講的是「發生什麼」＋「下一步能做什麼」。 */
    onError: (e: Error) => {
      if (e instanceof AskSame) { setTwins(e.twins); return; }
      if (e instanceof AskElsewhere) { setElse(e.found); return; }
      if (e instanceof ExpenseClash && !book) {
        const now = e.kind === 'conflict' ? e.current : null;
        /* 正在問要留哪一個：背景重讀不可以把「我的」換掉 */
        if (opened.current) opened.current.snap = '';
        setClash({ now, diff: now ? against(now) : [] });
        return;
      }
      console.error(e);
      if (isLocked(e)) {
        toast(msgSettledMate(role.owner));
        void qc.invalidateQueries({ queryKey: ['trip', tripId] });
        return;
      }
      toast(isOffline(e) ? MSG_SAVE_OFFLINE : MSG_SAVE_FAIL);
    },
  });
  /* 別處的帳還在讀就先等它，讀完才比得出是不是同一筆 */
  const [waiting, wait] = useAfterRead(near.isFetching, () => { if (validate()) save.mutate(); }), panel = useInert<HTMLDivElement>(waiting);
  asking.current ||= waiting;   // 等的時候前一次才存好：表單先不要清，會用同一個編號再存，不會變兩筆
  const submit = () => {
    if (waiting || blockedByLoad() || !validate()) return;
    if (!isEdit && near.isFetching) { dateTouched.current = true; wait(); return; }   // 等的時候日期不可以自己變
    save.mutate();
  };
  /* 留對方的／不用了：我改的不要了，清單換成現在的 */
  const drop = () => { setClash(null); onClose(); };
  /* 不是同一筆：照記，這幾筆不再問 */
  const notSame = () => {
    for (const x of twins ?? []) apart.current.add(x.e.id);
    if (elsewhere) apart.current.add(elsewhere.id!);
    setTwins(null); setElse(null); save.mutate();
  };
  /* 是同一筆：我這筆不要了。先前送出過的話可能已經存進去了，要一起拿掉 */
  const isSame = useMutation({
    mutationFn: guardedWrite(async () => {
      const id = idRef.current;
      /* 問的時候才存好的那次是別的東西（品名不一樣），不能跟著刪 */
      const other = mayExist.current && sentRef.current !== null && isAnother(sentRef.current, f);
      if (sentRef.current !== null && !other) await writeExpense(id, 'deleted').catch(e => {
        if ((e as { code?: string } | null)?.code !== 'P0002') throw e;   // 本來就沒存進去
      });
      clearDraft(tripId, id);
    }),
    onSuccess: () => {
      for (const k of ['expenses', 'expense-dates', 'trip-member-usage']) void qc.invalidateQueries({ queryKey: [k, tripId] });
      refreshDues(qc);
      onClose();
    },
    onError: (e: Error) => { console.error(e); toast(isLocked(e) ? msgSettledMate(role.owner) : isOffline(e) ? MSG_SAVE_OFFLINE : MSG_SAVE_FAIL); },
  });
  /* 那筆已經刪掉，把我打的重新記成一筆 */
  const againRef = useRef<FormState | null>(null);
  const again = useMutation({
    mutationFn: guardedWrite(async () => {
      const { row, splitRows } = buildRows(f, trip, members, { tripId });
      /* 這是新的一筆：件的編號也要新的，舊的還跟著刪掉的那筆。再按一次要是同一組編號 */
      againRef.current ??= renewIds(f);
      const proxies = proxyRows(await settlePeople(dropHidden(againRef.current, []), qc, []), cur);
      await writeExpense(idRef.current, { rows: async () => ({ row, splitRows, ...(proxies.length ? { proxies } : {}) }), sent: snapshot(f) }, { create: true });
    }),
    onSuccess: () => {
      for (const k of ['expenses', 'expense-dates', 'trip-member-usage']) void qc.invalidateQueries({ queryKey: [k, tripId] });
      refreshDues(qc);
      toast('記下來了'); onClose(true);
    },
    onError: (e: Error) => { console.error(e); toast(isLocked(e) ? msgSettledMate(role.owner) : isOffline(e) ? MSG_SAVE_OFFLINE : MSG_SAVE_FAIL); },
  });

  const del = useMutation({
    mutationFn: guardedWrite(async () => {
      await writeExpense(expenseId!, 'deleted');
    }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['expenses', tripId] });
      /* 刪掉的那一筆也要把單筆快取清掉，不然 30 秒內還讀得到它 */
      qc.invalidateQueries({ queryKey: ['expense', expenseId] });
      qc.invalidateQueries({ queryKey: ['trip-member-usage', tripId] });
      qc.invalidateQueries({ queryKey: ['expense-dates', tripId] });
      refreshDues(qc);
      if (book) refreshCards(qc);
      toast('刪掉了');
      /* 刪掉一筆與改掉一筆對結算的影響一樣——都會讓已結算的數字過期 */
      onClose(true);
    },
    onError: (e: Error) => { console.error(e); toast(isLocked(e) ? msgSettledMate(role.owner) : MSG_DELETE_FAIL); },
  });

  function togglePart(id: string) {
    setF(s => ({
      ...s,
      parts: s.parts.includes(id) ? s.parts.filter(x => x !== id) : [...s.parts, id],
    }));
  }

  const n = parts.length;

  /* 帳單：這筆會記進哪個月。跟正在看的不是同一份、或那個月結算過了，都要先講 */
  const sts = useStatements(Boolean(book)).data ?? [];
  const bill = book ? billFor(f, trip, book, loaded ?? null) : null;
  const shut = bill && sts.some(s => s.card_id === bill.primary.id && ymOf(s) === bill.ym && isClosed(s));

  const place = book ? null : placeOf(trip);
  const pickDate = (d: string) => { dateTouched.current = true; set('date', d); };
  const DateField = (
    <div className="fieldrow datefield">
      <span className="lbl">記在</span>
      <span className="v tnum">{md(f.date)}（{weekday(f.date)}）</span>
      <Icon name="calendar" size={16} />
      <input type="date" value={f.date} aria-label="記在" onChange={e => pickDate(e.target.value)} />
    </div>
  );

  return createPortal(
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      <div className="absolute inset-0 bg-black/40 animate-fade-in"
        style={{ backdropFilter: 'blur(3px)' }} onClick={tryClose} />

      {/* ⚠️ 外層**不捲**，也不掛 `.sheet`——`.sheet` 是 `overflow:hidden`，
          跟同一個元素上的 `overflow-y-auto` 打架，hidden 會贏，整張就捲不動了
          （Rozi 的手機上「記下來」直接被切掉、按不到）。
          結構照 `TripFormSheet`：外層只負責高度上限與排版，
          中間一個 `flex-1 overflow-y-auto` 放內容，
          **footer 放在捲動區外面**——內容再長它都還在畫面上。 */}
      <div ref={panel} className="relative bg-bg rounded-t-panel shadow-sheet max-h-[93%] flex flex-col animate-sheet-up">
        <div className="grab flex-shrink-0" />

        {/* S-04-1 */}
        <div className="shd flex-shrink-0" style={{ paddingTop: 14 }}>
          <h3>{isEdit ? '編輯消費' : '記一筆'}</h3>
          <button className="ic2" aria-label="關閉" disabled={looking} onClick={tryClose}>
            <Icon name="close" size={20} />
          </button>
        </div>

        {/* 捲動區 */}
        <div className="sheetbody flex-1 overflow-y-auto scrollbar-hide">

        {draft && (
          <div className="fld">
            <div className="note calm">
              <Icon name="edit" size={14} /> {MSG_DRAFT_BACK}
              <button type="button" className="ratelink" style={{ marginLeft: 'auto' }}
                onClick={clearAll}>{LABEL_DRAFT_CLEAR}</button>
            </div>
          </div>
        )}

        {/* S-04-10　日期。#29-1 不是「這一筆的屬性」，是「這一批帳的共同前提」——
            一天只設一次，卻擋在每筆都要填的「誰付的」前面，所以放在標題正下方，
            不排進欄位序列。#35-2 與「去哪？」同款的欄位列（標籤與值同一列）。
            自己一列、**不疊在地圖上**，地圖在下面（跟 S-03 的標題同一個排法）。 */}
        <div className="fld">{DateField}</div>
        {place && (
          <div className="formmap">
            <TripMap place={place} H={72} at={[0.73, 34]} zoom={2.1} />
          </div>
        )}
        {!book && <DayPick start={trip.start_date} end={trip.end_date} value={f.date} onPick={pickDate} />}

        {/* S-04-2／S-04-3 */}
        <div className="fld">
          <div className="fieldrow">
            {/* S-04-3　類別 emoji：不加圓圈與底色（Rozi 2026-12-24，推翻 2026-09-06 的識別圓圈）。
                ⚠️ 兩種狀態**共用同一個尺寸**（`EMOJI_BOX`），
                切換編輯時佔的位置不變——變了整列會跳動。 */}
            {inline.editing === 'exp' ? (
              /* 實作-T-3　擴張區掛在外層（`::after` 不能掛在 `<input>` 上），
                 點 44×44 範圍內任何一處都把焦點交還給裡面那個框。 */
              <span className="avatar catico tap44" style={EMOJI_BOX}
                onMouseDown={e => { e.preventDefault(); inline.inputRef.current?.focus(); }}>
                <input ref={inline.inputRef} type="text" maxLength={4} defaultValue=""
                  aria-label="類別 emoji"
                  onBlur={e => inline.commit(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && inline.commit(e.currentTarget.value)} />
              </span>
            ) : (
              /* tap44：28×28 的位置不變，可點區用透明 ::after 撐到 44×44 */
              <button type="button" className="avatar catico tap44" style={EMOJI_BOX}
                aria-label="類別 emoji" onClick={() => inline.begin('exp')}>
                {/* 實作-T-3　`f.emoji` 是空字串時原本是一個**空圓圈**，沒有任何提示，
                    看不出那裡可以點。放一個淡色的 Feather 圖示（**不要用文字字元**）。 */}
                {!f.emoji ? <Icon name="edit" size={14} />
                  : <CatEmoji emoji={f.emoji} />}
              </button>
            )}
            <span className="lbl" style={{ width: 46 }}>花費</span>
            <input type="text" value={f.title} placeholder="例如：藥妝店" aria-label="花費"
              onChange={e => onTitle(e.target.value)} />
          </div>
        </div>

        {/* S-04-4／5／6　金額（§2.3 §2.4 §2A.3）。
            S-04-8：**沒有「之後再填」toggle**，空欄一律放行存檔。 */}
        <div className="fld">
          {/* 實作-S-5　教學句移到標題右側，**永遠都在**；下面那一行只留警示。
              兩句同時看得到（她要的），但不多佔一行；
              視覺重量差很多：警示是橘色帶 icon 的獨立一行，教學是附屬在標題上的灰字。 */}
          <div className="lblrow">
            <span className="lbl">金額</span>
            {/* 🔴 實作-U-7-a　紅框的觸發條件正是 `noAutoReason==='noForeignTotal'`
                ——**系統知道卡在哪，只是嘴上不說**。這個狀態下要說卡在哪，
                不是說「填一邊就好」（那句在這裡是誤導）。 */}
            {!book && <span className="lblnote">
              {c.noAutoReason === 'noForeignTotal' ? msgNeedForTotal(cur) : MSG_FILL_ONE}
            </span>}
          </div>
          <div className="amtstack">
            {!book && <label htmlFor="e-for"
              className={`amtline${c.noAutoReason === 'noForeignTotal' ? ' needfill' : ''}`}>
              <span className="cur">{sym} {cur}</span>
              {/* 實作-S-7　外幣欄用次階字色，一眼看得出「哪個金額在結算」。
                  台幣是結算依據，外幣是對帳用的紀錄。 */}
              <AmountInput id="e-for" value={f.forAmt} decimals={decimalsFor(cur)}
                className={`forcur${c.forTotalAuto ? ' auto' : ''}`}
                placeholder={c.forTotalAuto ? formatAmount(String(c.forTotalEff), decimalsFor(cur)) : '0'}
                onChange={v => set('forAmt', v)} />
              {/* S-04-30 外幣總額自動補入時標「自動」，仍可覆寫 */}
              {c.forTotalAuto && <span className="autotag">自動</span>}
            </label>}
            <label htmlFor="e-twd" className="amtline">
              <span className="cur">$ 台幣</span>
              <AmountInput id="e-twd" value={f.twdAmt} decimals={0}
                className={c.twdFromRate ? 'auto' : ''}
                placeholder={c.twdFromRate ? formatAmount(String(c.twdTotal), 0) : '0'}
                onChange={v => set('twdAmt', v)} />
              {c.twdFromRate && <span className="autotag">自動</span>}
            </label>
          </div>

          {/* 下面這一行只留警示，兩者都不成立時什麼都不顯示——
              教學句已經常駐在標題右側，這裡再寫一次就是同一句寫兩份。 */}
          {c.needRateLink ? (
            <div className="note warn">
              <Icon name="warn" size={14} /> {role.mate ? `先記著了。${msgRateByOwner(role.owner)}。` : MSG_NO_RATE}
            </div>
          ) : c.twdPending && c.forTotalEff != null ? (   /* 兩欄都還沒填：還沒記，不說「先記著了」 */
            <div className="note warn"><Icon name="warn" size={14} /> {MSG_TWD_PENDING}</div>
          ) : null}
        </div>

        {/* S-04-9　讀這趟的 payment_methods，順序跟著清單，預設第一項 */}
        {book ? (
          <div className="fld" ref={payerRowRef}>
            <div className="lblrow">
              <span className="lbl">哪張卡？</span>
              {bill && <span className="lblnote">記在 {billName(bill.ym)}</span>}
            </div>
            <div className="chips tapgap">
              {primaryCards(book.cards).flatMap(p => [p, ...subCardsOf(book.cards, p.id)]).map(x => (
                <button key={x.id} className={`chip cardchip tapchip${f.cardId === x.id ? ' on' : ''}`} aria-pressed={f.cardId === x.id}
                  onClick={() => { setF(s => pickCard(s, trip, book, x.id)); setErrors(e => ({ ...e, payer: '' })); }}>
                  <PersonAvatar id={x.holder_person_id} people={book.people} size={20} /> <CardName card={x} />
                </button>
              ))}
            </div>
            {errors.payer && <p className="err">{errors.payer}</p>}
            {shut && bill && <div className="note warn"><Icon name="warn" size={14} /> {billName(bill.ym)}已經結算過了。記下來之後，要重新計算才會算到這筆。</div>}
          </div>
        ) : <>
        <div className="fld">
          <span className="lbl">怎麼付的？</span>
          <div className="chips">
            {pays.map(v => (
              <button key={v} className={`chip${f.pay === v ? ' on' : ''}`}
                onClick={() => set('pay', v)}>{v}</button>
            ))}
          </div>
        </div>

        {/* S-04-21／18 */}
        <div className="fld" ref={payerRowRef}>
          <span className="lbl">誰付的？</span>
          <div className="chips">
            {members.map(m => (
              <button key={m.id} className={`chip${!f.onSpot && f.payer === m.id ? ' on' : ''}`}
                onClick={() => {
                  setF(s => ({ ...s, payer: m.id, onSpot: false }));
                  setErrors(e => ({ ...e, payer: '' }));
                }}>
                <Avatar emoji={m.emoji} name={m.name} index={members.indexOf(m)} size={20} /> {m.name}
              </button>
            ))}
            {f.px?.on ? null : <><span className="paysep" />
            {/* #17-10「當場各付各的」本來就是在回答「誰付的」——答案是沒有人代墊 */}
            <button className={`chip alt${f.onSpot ? ' on' : ''}`}
              onClick={() => {
                /* 存著的當場清，付款人可能是系統帶的第一位，不是有人選的。取消時清掉，讓使用者自己選 */
                setF(s => ({ ...s, onSpot: !s.onSpot, ...(s.onSpot && opened.current?.row.settled_on_spot ? { payer: null } : {}) }));
                setErrors(e => ({ ...e, payer: '' }));
              }}>當場就清了</button></>}
          </div>
          {errors.payer && <p className="err">{errors.payer}</p>}
        </div>
        </>}

        {/* 代購：幫誰買、多少。分帳方式只剩「剩下的怎麼分」 */}
        {!book && f.px && !f.onSpot && !f.sponsor && (
          <div className="fld" ref={pxRef}>
            <ProxyBlock px={f.px} payer={f.payer} me={role.mate ? role.me : trip.owner_member_id} members={members} currency={cur} split={c.proxy}
              onChange={px => { setF(s => ({ ...s, px: !px.on || s.px?.on ? px
                /* 原本就記好的「一起分」不能因為按了代購就變成付款人一個人的 */
                : { ...px, rest: isEdit && s.kind === 'shared' ? 'all' : px.rest }, ...(px.on && !s.px?.on && s.kind === 'single' ? { parts: members.map(m => m.id) } : {}) })); setErrors(e => ({ ...e, px: '' })); }} />
            {errors.px && <p className="err" role="alert">{errors.px}</p>}
          </div>
        )}

        {/* S-04-11　分帳方式 */}
        {!(book && f.sponsor) && !(f.px?.on && (!f.px.items.length || c.proxy?.whole) && !hasNoParts(f)) && <div className="fld">
          <span className="lbl">{f.px?.on ? '剩下的怎麼分' : '分帳方式'}</span>
          {f.px?.on ? <Seg options={[{ value: 'all' as const, label: '一起分' }, { value: 'own' as const, label: f.payer && f.payer === (role.mate ? role.me : trip.owner_member_id) ? '算我自己的' : '付的人自己' }]}
            value={f.px.rest} onChange={rest => setF(s => ({ ...s, px: { ...s.px!, rest } }))} /> : <Seg
            options={[
              { value: 'shared',     label: '一起分' },
              ...(f.refund ? [] : [{ value: 'individual' as const, label: '各付各的' }]),
              { value: 'single',     label: '只算一個人' },
            ]}
            value={f.kind}
            onChange={k => setF(s => switchKind(s, k, members))}
          />}

          {/* R2（已定案）：預設全員均分、只顯示結果；要排除人才點開 */}
          {eff.kind === 'shared' && (
            <div style={{ marginTop: 10 }}>
              <div className="sharedhead">
                <div className="shareline">
                  <span className="text-body">{n} 人均分</span>
                  <span className="sep" aria-hidden="true">·</span>
                  <span className="money">
                    {c.twdPending || n === 0 ? '每人 —' : `每人 $ ${Math.round((c.proxy ? c.proxy.rest! : c.twdTotal) / n).toLocaleString()}`}
                  </span>
                </div>
                {/* R-10　0 人時名單固定展開、不給收合鈕：人全排除了，「要排除誰？」講反了，
                    而這時唯一該做的就是把人勾回來，沒有東西可以收 */}
                {n > 0 && (
                  <button className="expandbtn" onClick={() => set('partsOpen', !f.partsOpen)}>
                    {f.partsOpen ? '收起' : '要排除誰？'}
                  </button>
                )}
              </div>
              {(f.partsOpen || n === 0) && (
                <PartsList members={members} parts={f.parts} onToggle={togglePart} />
              )}
            </div>
          )}

          {/* 「各付各的」只會從舊資料以 0 人打開（從 0 人切過來會把大家勾回來）。
              它沒有自己的勾選名單，給同一份名單，提示裡的「沒勾」才有地方勾 */}
          {eff.kind === 'individual' && n === 0 && (
            <div style={{ marginTop: 10 }}>
              <PartsList members={members} parts={f.parts} onToggle={togglePart} />
            </div>
          )}

          {/* R-10　一個人都沒勾：參與者下方立刻提示，不彈視窗；重新勾任何人就消失。
              「各付各的」吃的是同一份參與者名單，所以也會碰到 0 人，同一句提示。 */}
          {eff.kind !== 'single' && n === 0 && (
            <div key={nudge} className={`note warn${nudge ? ' nudge' : ''}`}
              ref={noPartsRef} data-testid="noparts">
              <Icon name="warn" size={14} />
              <div className="notebody">
                {MSG_NO_PARTS}
                <div className="noparts-act">
                  <button type="button" className="ratelink"
                    onClick={() => { setF(s => s.px?.on ? { ...s, px: { ...s.px, rest: 'own' } } : switchKind(s, 'single', members));
                      setErrors(e => ({ ...e, parts: '' })); }}>
                    {LABEL_TO_SINGLE}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* S-04-17　只算一個人：要能選人，存 individual_member_id */}
          {eff.kind === 'single' && !f.px?.on && (
            <div style={{ marginTop: 10 }}>
              <span className="lbl">算誰的？</span>
              {book && errors.parts && !f.single && <p className="err">先選這筆算誰的</p>}
              <div className="chips">
                {members.map(m => (
                  <button key={m.id} className={`chip${f.single === m.id ? ' on' : ''}`}
                    onClick={() => set('single', m.id)}>
                    <Avatar emoji={m.emoji} name={m.name} index={members.indexOf(m)} size={20} /> {m.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 0 人時不畫金額區：沒有人可以填，底下的比對列會顯示「$0／$0 ✓」，跟紅字提示互相矛盾 */}
          {eff.kind === 'individual' && n > 0 && (
            <EachAmounts
              f={f} c={c} cur={cur} sym={sym} twdOnly={Boolean(book)} members={members} parts={parts}
              onFillCur={v => setF(s => switchFillCur(s, v, decimalsFor(cur),
                { forTotalEff: c.forTotalEff ?? null, noAuto: c.noAutoReason != null }))}
              /* 使用者動過任何一格 → 這一份整份標成**使用者的**，切幣別時不准被覆蓋 */
              onAmt={(id, v) => setF(s => ({ ...s, indiv: { ...s.indiv, [id]: v }, indivOwn: true }))}
            />
          )}
        </div>}

        {/* S-04-19／20 */}
        {!f.px?.on && <div className="fld">
          <span className="lbl">這筆是</span>
          {/* 贊助要進結算，得知道誰代收：原本是當場清的，付款人不算有人選過 */}
          {f.refund ? <p className="hint">退款，會從要還的金額裡扣掉</p> : <div className="chips">
            <button className={`chip${f.sponsor ? ' on' : ''}`}
              onClick={() => setF(s => ({ ...(book ? pickCard(s, trip, book, s.cardId ?? null) : s), sponsor: !s.sponsor, ...(s.onSpot && !s.sponsor ? { payer: null } : {}) }))}>{book ? '不用還' : '贊助／回饋'}</button>
          </div>}
          {f.sponsor && !book && (
            <p className="hint">
              金額會記成負數，由 {n} 人均分扣抵。「誰付的」請選<b>實際代收這筆錢的人</b>
            </p>
          )}
        </div>}

        {/* 實作-S-3　備註。Rozi 2026-09-07：「『記一筆』要多一個備注欄，
            但這個備注不用列在總行程頁。」
            所以它**只在這一頁看得到**——S-03 消費列表、S-05 結算、S-06 分享頁都不顯示。
            分享頁尤其不能顯示：那是給別人看的，不該預設外流。
            選填、不參與任何計算、上限 200 字（超過就不再收字，不跳錯誤訊息）。 */}
        <div className="fld">
          <div className="fieldrow">
            <span className="lbl" style={{ width: 46 }}>備註</span>
            <input type="text" value={f.note} aria-label="備註"
              placeholder="補一句"
              onChange={e => set('note', e.target.value.slice(0, 200))} />
          </div>
        </div>

        {/* S-04-23　刪除。**這是軟刪**，所以不要寫「無法復原」——那不誠實。
            它跟著內容捲，不是常駐動作。 */}
        {isEdit && role.shared && loaded && role.nameOf(loaded.created_by) && (
          <p className="byline">{gap(`${role.nameOf(loaded.created_by)}記的`)}{loaded.updated_by && loaded.updated_by !== loaded.created_by && role.nameOf(loaded.updated_by)
            ? gap(`，${role.nameOf(loaded.updated_by)}改過`) : ''}</p>
        )}
        {isEdit && (
          <div className="delrow">
            {/* 常設 C6（2026-11-05）：文字鈕只有 60×23，用透明擴張區撐到 44 高，看得見的樣子不變 */}
            <button className="tap44" onClick={() => setShowDelete(true)}>刪除這筆</button>
          </div>
        )}
        </div>

        {/* S-04-22　存檔一律放行：不擋、不跳確認、不 disable。
            **在捲動區外面**，所以永遠按得到。 */}
        <div className="btnrow flex-shrink-0">
          <button className="btn gh" disabled={looking} onClick={tryClose}>取消</button>
          <button className="btn" disabled={save.isPending || waiting}
            onClick={submit}>
            {save.isPending || waiting ? '存檔中…' : '記下來'}
          </button>
        </div>
      </div>

      {showDelete && (
        <>
          <div className="scrim" onClick={() => setShowDelete(false)} />
          <div className="dlgwrap">
            <div className="dlg">
              <p className="dlgt">{role.shared ? `刪掉「${loaded?.title || f.title || '這一筆'}」？` : '刪掉這一筆？'}</p>
              <p className="dlgs">{f.px?.items.some(i => i.who?.kind === 'person') ? '收過的錢會列成要退給對方。' : role.shared ? '之後可以在「最近的變動」還原。' : '這筆會從清單與結算裡拿掉。'}</p>
              <div className="dlgrow">
                <button className="btn qt" onClick={() => setShowDelete(false)}>算了</button>
                <button className="btn dg" disabled={del.isPending}
                  onClick={() => del.mutate()}>
                  {del.isPending ? '刪除中…' : '刪掉'}
                </button>
              </div>
            </div>
          </div>
        </>
      )}
      {twins && <SameDialog twins={twins} currency={cur} nameOf={role.nameOf} payerOf={nameOfMember(base)} busy={isSame.isPending || save.isPending}
        onSame={() => isSame.mutate(undefined)} onApart={notSame} />}
      {elsewhere && <Dialog title={DUP_T} sub={dupText(elsewhere)} actions={<>
        <button className="btn gh" disabled={isSame.isPending || save.isPending} onClick={notSame}>{DUP_APART}</button>
        <button className="btn" disabled={isSame.isPending || save.isPending} onClick={() => isSame.mutate(undefined)}>{DUP_SAME}</button></>} />}
      {clash && !clash.now && <Dialog title="這一筆已經被刪掉了" sub="要留著你改的內容，可以重新記成一筆。" actions={<>
        <button className="btn gh" onClick={drop}>不用了</button>
        <button className="btn" disabled={again.isPending} onClick={() => again.mutate()}>{again.isPending ? '存檔中…' : '重新記一筆'}</button></>} />}
      {clash?.now && <ClashDialog diff={clash.diff} busy={save.isPending} onTheirs={drop} onMine={() => { nowRef.current = clash.now!.expense_proxy_items ?? []; opened.current = { version: clash.now!.version, snap: '', row: clash.now! }; setClash(null); save.mutate(); }}
        who={clash.now.updated_by && clash.now.updated_by === myId() ? '另一支手機' : role.nameOf(clash.now.updated_by) ?? '有人'} />}
    </div>,
    document.body,
  );
}

/** 查別人有沒有記過，最多等這麼久 */
const LOOK_MS = 4_000;

/** 沒有存：別人已經記了一樣的，要先問 */
class AskSame extends Error {
  constructor(readonly twins: Twin[]) { super('別人已經記了一樣的，先問是不是同一筆'); }
}

/** 沒有存：日常、帳單或旅遊已經有一樣的，要先問 */
class AskElsewhere extends Error {
  constructor(readonly found: Candidate) { super('另一邊已經記了一樣的，先問是不是同一筆'); }
}

/** 別人已經記了一樣的：列出來讓人認，是同一筆就不用再記 */
function SameDialog({ twins, currency, nameOf, payerOf, busy, onSame, onApart }: {
  twins: Twin[]; currency: string; nameOf: (uid: string) => string | null; payerOf: (id: string) => string;
  busy: boolean; onSame: () => void; onApart: () => void;
}) {
  const one = twins.length === 1, by = new Set(twins.map(x => x.e.created_by));
  const who = by.size > 1 ? '大家' : nameOf(twins[0].e.created_by) ?? '有人';
  return (
    <Dialog title={gap(`${who}已經記了${one ? '一' : ` ${twins.length} `}筆一樣的`)} sub={`同一天、同樣的金額，是${one ? '同' : '其中'}一筆嗎？`} actions={<>
      <button className="btn gh" disabled={busy} onClick={onApart}>{one ? '不是，照記' : '都不是，照記'}</button>
      <button className="btn" disabled={busy} onClick={onSame}>是，不用記</button></>}>
      <div className="samelist">{twins.map(({ e, same }) => (
        <div className="exprow" key={e.id}>
          <span className="ic"><CatEmoji emoji={e.category_emoji} /></span>
          <span className="mid">
            <span className="t">{e.title || '沒有寫名稱'}</span>
            <span className="s">{gap(`${md(e.expense_date)} · ${e.settled_on_spot || !e.payer_member_id ? '當場就清了' : `${payerOf(e.payer_member_id)}付的`}`)}</span>
          </span>
          <span className="a"><span className="money">{amountOf(same, currency)}</span></span>
        </div>))}</div>
    </Dialog>
  );
}

/** 兩個人改到同一筆：只列不一樣的，選一份留下來 */
function ClashDialog({ who, diff, busy, onTheirs, onMine }: { who: string; diff: Diff[]; busy: boolean; onTheirs: () => void; onMine: () => void }) {
  return (
    <Dialog title={gap(`${who}剛剛也改了這一筆`)} sub="要留哪一個？" actions={<>
      <button className="btn gh" disabled={busy} onClick={onTheirs}>{gap(`留${who}的`)}</button>
      <button className="btn" disabled={busy} onClick={onMine}>留我的</button></>}>
      <table className="cmpt">
        <thead><tr><th></th><th>你改的</th><th>{gap(`${who}改的`)}</th></tr></thead>
        <tbody>{diff.map(d => <tr key={d.field}><td>{d.field}</td><td>{d.a}</td><td>{d.b}</td></tr>)}</tbody>
      </table>
    </Dialog>
  );
}

/**
 * 🔴 實作-AA-1　各自金額換一個填寫模式時的換算。**純函式，給單元測試直接打。**
 *
 * 規格 §2.2 第 41 行：**用比例回推，不需要匯率**。
 *   外幣 → 台幣：`round(台幣總額 × 各人外幣 ÷ 外幣總額)`
 *   台幣 → 外幣：`round(外幣總額 × 各人台幣 ÷ 台幣總額, decimalsFor(cur))`
 *
 * ⚠️ **算不出來就回 `null`，由呼叫端維持原值**——分母是 0、或哪一邊的總額空白時，
 *    不清空、不填 0、不產生 `NaN`。
 * ⚠️ **空白格維持空白**，不換算成 `0`。空白不等於 0，這條全站一致。
 */
export function convertIndiv(
  vals: Record<string, string>,
  from: SplitFillCurrency,
  forTotal: number | null,
  twdTotal: number | null,
  forDecimals: 0 | 2,
): Record<string, string> | null {
  const denom = from === 'FOR' ? forTotal : twdTotal;
  const scale = from === 'FOR' ? twdTotal : forTotal;
  if (denom == null || scale == null) return null;
  if (!Number.isFinite(denom) || !Number.isFinite(scale) || denom === 0) return null;
  const dec: 0 | 2 = from === 'FOR' ? 0 : forDecimals;
  const out: Record<string, string> = {};
  for (const [id, raw] of Object.entries(vals)) {
    if (!raw || !raw.trim()) { out[id] = raw ?? ''; continue; }
    const v = parseAmount(raw);
    if (v == null || !Number.isFinite(v)) { out[id] = raw; continue; }
    const conv = scale * v / denom;
    /* ⚠️ 這個區域變數**不要用 Tailwind 圓角 class 的名字**（`round` + `ed`）：
       `實作_token掃描測試.cjs` 是用正規表示式掃整個 src/ 找「寫死的圓角」，
       它分不出那是 class 還是 JS 識別字——連這段註解寫到那個字都會被算一處。 */
    const snapped = dec === 0 ? Math.round(conv) : Math.round(conv * 100) / 100;
    out[id] = formatAmount(String(snapped), dec);
  }
  return out;
}

/**
 * 🔴 實作-AA-1　切換填寫模式。**純函式**，狀態進、狀態出。
 *
 * - 另一份是**使用者自己打的**（而且不是空的）→ 直接還原，不覆蓋、不重算。
 * - 另一份是空的或**系統換算填的** → 用**當下這一模式的值**重新換算
 *   （不是用上一次換算的快照——Rozi 在 KRW 改了數字再切過去，要看到新的結果）。
 * - 換算不出來 → 整份維持原值。
 */
export function switchFillCur(
  s: FormState, next: SplitFillCurrency, forDecimals: 0 | 2,
  /* 🔴 **換算不出來的判準沿用 `calc()`，不要在這裡另寫一套。**
     外幣總額空白但**全員都填了**時，R6 會用「已填的加總」當分母
     （`summary.ts` 的 `forTotalEff`／`forTotalAuto`）——正式資料 2/15 那筆就是走這條，
     算出 877／263 剛好 1,140。自己用 `f.forAmt` 判斷會把它誤判成「算不出來」。 */
  ctx: { forTotalEff: number | null; noAuto: boolean },
): FormState {
  if (next === s.fillCur) return s;
  const stash = s.indiv, stashOwn = s.indivOwn;
  const alt = s.indivAlt ?? {};
  const altHasValue = Object.values(alt).some(v => v && v.trim());
  let indiv: Record<string, string>, own: boolean;
  if (s.indivAltOwn && altHasValue) {
    indiv = alt; own = true;
  } else {
    const conv = ctx.noAuto ? null
      : convertIndiv(s.indiv, s.fillCur, ctx.forTotalEff, parseAmount(s.twdAmt), forDecimals);
    if (conv == null) {
      /* 🔴 換算不出來 → 目標模式**每一格留空白**。
         值照留的話，`12,000`／`40,000`（韓元）會頂著「$ 台幣填」的標題待在格子裡，
         使用者按「記下來」就把它們當台幣存進去——那正是 C8 守恆式抓到的
         「藥局灌水 50,860」。原模式那一份完全不動（在 `stash` 裡），切回去逐字還原。
         留空白之後每一格會自動帶「自動」標籤與均分的 placeholder，
         比對列也會是綠的——使用者看到的是一張乾淨、可以直接填的表。 */
      indiv = Object.fromEntries(Object.keys(s.indiv).map(id => [id, '']));
      own = false;
    } else { indiv = conv; own = false; }
  }
  return { ...s, fillCur: next, indiv, indivOwn: own, indivAlt: stash, indivAltOwn: stashOwn };
}

/* S-04-15／31／32／16　各自金額。逐人一列用 <label for>，列高 ≥48（CSS 的 .amtrow）。 */
/** 「一起分」的參與者勾選名單。**模組層級**——定義在元件裡面會讓按鈕每次重建。 */
function PartsList({ members, parts, onToggle }: {
  members: TripWithMembers['trip_members']; parts: string[]; onToggle: (id: string) => void;
}) {
  return (
    <div className="gap" style={{ marginTop: 9 }}>
      {members.map(m => {
        const on = parts.includes(m.id);
        return (
          <button key={m.id} className={`rowb${on ? ' on' : ''}`} onClick={() => onToggle(m.id)}>
            <Avatar emoji={m.emoji} name={m.name} index={members.indexOf(m)} />
            <span className="flex-1">{m.name}</span>
            <span className={`chkchip ${on ? 'on' : ''}`} aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}

function EachAmounts({ f, c, cur, sym, twdOnly, members, parts, onFillCur, onAmt }: {
  /** 帳單只有台幣，不用選填哪一種 */
  twdOnly?: boolean;
  f: FormState;
  c: ReturnType<typeof calc>;
  cur: string; sym: string;
  members: TripWithMembers['trip_members'];
  parts: string[];
  onFillCur: (v: SplitFillCurrency) => void;
  onAmt: (id: string, v: string) => void;
}) {
  const fillCur = c.fillsAreForeign ? cur : 'TWD';
  const fs      = fillCur === 'TWD' ? '$' : sym;

  return (
    <div style={{ marginTop: 10 }}>
      <span className="lbl" style={{ display: 'block' }}>各自多少？</span>

      {/* S-04-31　「填的是哪種幣別」是使用者**明確選的狀態**，不是從有沒有外幣總額推斷 */}
      {!twdOnly && <div style={{ marginBottom: 8 }}>
        <Seg
          options={[
            { value: 'TWD', label: '$ 台幣填' },
            { value: 'FOR', label: `${sym} ${cur} 填` },
          ]}
          value={f.fillCur}
          onChange={onFillCur}
        />
      </div>}

      <div className="gap">
        {parts.map(id => {
          const m = members.find(x => x.id === id);
          /* 自動均分值走 **placeholder**——空白不等於 0 */
          const auto = c.valInCur[id] != null && !(f.indiv[id]?.trim());
          return (
            <label key={id} htmlFor={`ei-${id}`} className="amtrow">
              <Avatar emoji={m?.emoji} name={m?.name} index={members.findIndex(x => x.id === id)} />
              {/* AA-2：擠不下時**先截名字**，換算後的台幣不准被擠掉 */}
              <span className="flex-1 text-body trunc">{m?.name ?? ''}</span>
              {auto && <span className="autotag">自動</span>}
              {/* 實作-U-7-d　外幣總額空白時，**只有沒填的那幾格**加紅框
                  （已經填了的不加）。沿用金額區同一套 `.needfill`，
                  **只紅框、不加字**——Rozi 明講欄位維持橫槓。 */}
              <AmountInput id={`ei-${id}`} value={f.indiv[id] ?? ''}
                decimals={c.fillsAreForeign ? decimalsFor(cur) : 0}
                className={`${c.fillsAreForeign ? 'forcur' : ''}${auto ? ' auto' : ''}${
                  c.noAutoReason === 'noForeignTotal' && !(f.indiv[id]?.trim()) ? ' needfill' : ''}`.trim()}
                placeholder={c.noAutoReason ? '—' : (auto ? formatAmount(String(c.valInCur[id]), 0) : '0')}
                onChange={v => onAmt(id, v)} />
              {/* 🔴 實作-AA-2　填外幣時，這一列**看得到那個人換算後的台幣**。
                  Rozi 查了兩天才發現她那筆被回推成 435——因為編輯畫面上
                  「從頭到尾沒有出現過 435 這個數字」，只有一行總額。
                  ⚠️ 純顯示：不是輸入框、不是按鈕，`pointer-events:none`
                     才不會吃掉輸入框的可點區。填台幣時不出現（填的就是台幣）。 */}
              {c.fillsAreForeign && !c.noAutoReason && c.shares[id] != null && (
                <span className="amttwd">$ {(c.shares[id] as number).toLocaleString()}</span>
              )}
            </label>
          );
        })}
      </div>

      {/* 實作-U-1-b　外幣總額空白時**所有人都算不出台幣**（§2.2 的分母缺了）。
          只在這個狀態顯示，其他狀態不得出現。 */}
      {c.noAutoReason === 'noForeignTotal' && (
        <div className="note warn"><Icon name="warn" size={14} />{' '}
          {msgNoForTotal(c.blanks.map(id => members.find(x => x.id === id)?.name ?? ''), cur)}</div>
      )}

      <CmpRow c={c} fs={fs} fillCur={fillCur} />
    </div>
  );
}

/* §2.6 比對列。R9：加總不必等於總額——0＝剛好、≤1% 淡色、>1% 橘色，
   **三種都可以存檔**，這裡只呈現，不擋。 */
function CmpRow({ c, fs, fillCur }: {
  c: ReturnType<typeof calc>; fs: string; fillCur: string;
}) {
  if (!c.isEach || c.noAutoReason) return null;
  const base = c.fillsAreForeign ? c.forTotalEff : c.twdTotal;
  if (base == null) return null;

  const sum    = Object.values(c.valInCur).reduce<number>((a, v) => a + (v ?? 0), 0);
  const twdSum = Object.values(c.shares).reduce<number>((a, v) => a + (v ?? 0), 0);
  const diff   = base - sum;
  const lvl    = Math.abs(diff) < 1 ? 'ok' : (Math.abs(diff) / base > 0.01 ? 'bad' : 'soft');

  return (
    <div className={`cmp ${lvl}`}>
      <span>{fs} {sum.toLocaleString()} ／ {fs} {base.toLocaleString()}</span>
      <span className="d">
        {lvl === 'ok' ? <Icon name="check" size={14} /> : `差 ${fs} ${Math.abs(diff).toLocaleString()}`}
      </span>
      <div className="sub2">
        {c.twdPending ? MSG_TWD_PENDING
          : fillCur === 'TWD' ? '' : `換算後台幣 $ ${twdSum.toLocaleString()}`}
      </div>
    </div>
  );
}
