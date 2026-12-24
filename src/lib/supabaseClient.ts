import { createClient } from '@supabase/supabase-js';
import { withStoredSession } from '@/lib/storedSession';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

// 型別由 @/types/database.ts 手動維護；之後以 supabase gen types 替換 Database generic
export const supabase = createClient(supabaseUrl, supabaseAnonKey);

/* 讀取失敗的重試只留 React Query 那一次。兩層都重試的話，連不上時要轉圈 15 秒才說得出「讀不到」。
   supabase-js 沒有把這個選項開放出來，只能設在它裡面的 PostgREST client 上。 */
(supabase as unknown as { rest: { retry?: boolean } }).rest.retry = false;

/* 沒網路時不要卡在換憑證（見 storedSession.ts） */
supabase.auth.getSession = withStoredSession(supabase.auth.getSession.bind(supabase.auth));
