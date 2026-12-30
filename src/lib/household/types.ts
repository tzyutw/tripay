/* 日常記帳（家用＋個人）的資料形狀，對應 supabase/migrations/030_household.sql。
   表是新的，不放進 types/database.ts：旅遊那邊一個字都用不到。 */
import type { ProxyDue } from '@/lib/proxyDues';

export type Scope = 'home' | 'personal';
export type Kind = 'out' | 'in';
/** self 自己付自己出／split 一起分／lend 付錢的人先墊，全部是另一個人的 */
export type SplitMode = 'self' | 'split' | 'lend';

export interface HMember {
  id: string;
  name: string;
  emoji: string;
  user_id: string | null;
  sort_order: number;
  /** 誰加入時帶來的（帳號）；開家的人不能邀別人帶來的人 */
  brought_by?: string | null;
}

export interface HShare {
  member_id: string;
  /** 這個人該出多少；一筆帳全部加起來＝那筆的金額 */
  amount: number;
  /** 使用者自己填的，不是平分出來的 */
  fixed: boolean;
  /** 已經還給付錢的人多少 */
  repaid: number;
  /** 說好不用補的零頭（負的＝不用找） */
  waived: number;
  /** 家用還是個人，各自標 */
  scope: Scope;
}

export interface HEntry {
  id: string;
  kind: Kind;
  entry_date: string;
  category: string | null;
  category_emoji: string;
  title: string;
  amount: number;
  payer_member_id: string;
  split_mode: SplitMode;
  created_by: string | null;
  /** card_import＝匯入帳單時記的正卡消費 */
  source?: string;
  created_at: string;
  updated_at: string;
  household_shares: HShare[];
}

export interface HSettlementItem { entry_id: string; member_id: string; repaid: number; waived: number }

/** 這次結清順便付了哪一趟旅遊或哪一期副卡帳單。dir 1＝跟轉帳同方向，-1＝反方向（抵掉的） */
export interface HSettlementTrip { trip_id: string | null; name: string; kind: 'trip' | 'statement'; on_date: string; dir: 1 | -1; repaid: number; waived: number }

/** 我跟一位家人，在一趟旅遊或一期副卡帳單還差多少（household_trip_dues，051） */
export interface TripDue {
  member_id: string;
  trip_id: string;
  name: string;
  kind: 'trip' | 'statement';
  date: string;
  /** 我點得進那一趟；副卡持卡人看的是自己的副卡頁 */
  mine: boolean;
  /** 正＝對方要給我。空的＝還沒結算 */
  left: number | null;
  /** 之前已經付過多少 */
  paid: number;
  /** 開始記日常之前就結算的：多半早就付了，不先算進去 */
  old: boolean;
}

export interface HSettlement {
  id: string;
  from_member_id: string;
  to_member_id: string;
  amount: number;
  settled_on: string;
  created_at: string;
  household_settlement_items: HSettlementItem[];
  household_settlement_trips: HSettlementTrip[];
  /** 這次順便收的代購。user_id＝收錢的那個帳號，金額是他的角度 */
  proxy_settlements?: HSettlementProxy[];
}
export interface HSettlementProxy {
  user_id: string; amount: number;
  proxy_payments: { title: string; expense_date: string; got: number; off: number; off_back: number }[];
}

export interface HCategoryRow { kind: Kind; name: string; emoji: string; scope: Scope; hidden: boolean }

export interface Household {
  me: string;
  /** 開這個家的人（只有他能邀人）；帳號刪掉就是空的 */
  owner: string | null;
  members: HMember[];
  entries: HEntry[];
  settlements: HSettlement[];
  /** 旅遊和副卡；null＝現在讀不到 */
  dues: TripDue[] | null;
  /** 我幫別人代購、還沒結的（含不在日常裡的人）；null＝現在讀不到 */
  proxies?: ProxyDue[] | null;
  categories: HCategoryRow[];
}
