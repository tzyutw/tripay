/* 日常記帳（家用＋個人）的資料形狀，對應 supabase/migrations/030_household.sql。
   表是新的，不放進 types/database.ts：旅遊那邊一個字都用不到。 */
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
  created_at: string;
  updated_at: string;
  household_shares: HShare[];
}

export interface HSettlementItem { entry_id: string; member_id: string; repaid: number; waived: number }

export interface HSettlement {
  id: string;
  from_member_id: string;
  to_member_id: string;
  amount: number;
  settled_on: string;
  created_at: string;
  household_settlement_items: HSettlementItem[];
}

export interface HCategoryRow { kind: Kind; name: string; emoji: string; scope: Scope; hidden: boolean }

export interface Household {
  me: string;
  /** 開這個家的人（只有他能邀人）；帳號刪掉就是空的 */
  owner: string | null;
  members: HMember[];
  entries: HEntry[];
  settlements: HSettlement[];
  categories: HCategoryRow[];
}
