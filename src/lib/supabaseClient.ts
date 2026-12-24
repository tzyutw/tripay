import '@/lib/gmail/boot';   // 一定要第一行：先收走 Gmail 送回來的網址，下面的 supabase 才不會把它當成登入
import { createClient, type Session } from '@supabase/supabase-js';
import { retryWithFreshToken, withStoredSession } from '@/lib/storedSession';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

// 型別由 @/types/database.ts 手動維護；之後以 supabase gen types 替換 Database generic
export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  global: { fetch: retryWithFreshToken(() => getRealSession()) },
});

/* 沒網路時不要卡在換憑證（見 storedSession.ts） */
function getRealSession(): Promise<{ data: { session: Session | null } }> { return realGetSession(); }
const realGetSession = supabase.auth.getSession.bind(supabase.auth);
supabase.auth.getSession = withStoredSession(realGetSession);
