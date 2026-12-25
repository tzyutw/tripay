/* 實作-B-7　S-07 設定（8 項）。
 *
 * **不要補做**「我的資料」（S-07-4）與「顯示設定」（S-07-5）——
 * 兩段都已裁示整段拿掉（#30-4／#27-2）。編號保留不回收，但畫面上不渲染。
 * 理由是同一個毛病：畫面承諾了產品沒有的東西。
 */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabaseClient';
import { readStoredSession } from '@/lib/storedSession';
import { firstGrapheme } from '@/lib/format';
import { Icon } from '@/components/Icon';
import { ReportButton } from '@/components/ReportSheet';
import { useIsAdmin } from '@/pages/admin/data';
import { useTodoCount } from '@/pages/admin/todo';
import type { User } from '@supabase/supabase-js';

export default function SettingsPage() {
  const navigate = useNavigate();
  const [showDialog, setShowDialog] = useState(false);
  const [loading, setLoading] = useState(false);
  /* 後台入口**只有管理者看得到**（資料庫 `admin_check()` 回 true 才渲染）。
     安全不靠這裡：就算有人自己打 /admin，資料庫也不給資料。 */
  const { data: isAdmin, isLoading: checking } = useIsAdmin();
  const todo = useTodoCount();

  const { data: user } = useQuery<User | null>({
    queryKey: ['auth-user'],
    queryFn: async () =>
      /* 連不上時 `getUser()` 回 null，名字會變成「使用者」；手機上本來就存著一份 */
      (await supabase.auth.getUser()).data.user ?? readStoredSession()?.user ?? null,
    staleTime: 60_000,
  });

  async function handleLogout() {
    setLoading(true);
    await supabase.auth.signOut();
    navigate('/login', { replace: true });
  }

  const name   = (user?.user_metadata?.full_name as string) ?? '使用者';
  const avatar = user?.user_metadata?.avatar_url as string | undefined;

  return (
    <div className="min-h-screen bg-bg flex flex-col">
      {/* S-07-1 */}
      <div className="bar">
        <button className="ic2" aria-label="返回" onClick={() => navigate(-1)}>
          <Icon name="back" size={20} />
        </button>
        <span className="ttl">設定</span>
        <span style={{ width: 40 }} />
      </div>

      {/* S-07-2／3 */}
      <div className="sec">登入帳號</div>
      <div style={{ margin: '0 14px' }}>
        <div className="rowb">
          {avatar
            ? <img src={avatar} alt="" className="avatar" />
            : <span className="avatar letter" style={{ background: '#2D6A8A' }}>
                {firstGrapheme(name)}
              </span>}
          <span className="flex-1 min-w-0">
            <span className="trunc text-strong font-semibold">{name}</span>
            <span className="trunc text-sub text-gr">{user?.email}</span>
          </span>
        </div>
      </div>

      {/* S-07-9／10／11　副卡記帳的三個入口（D7）。帳號卡之後、登出之前；
          順序照依賴：帳單要先有卡、卡要先有持卡人 */}
      <div className="gap" style={{ margin: '16px 14px 0' }}>
        {([['/people', '通訊錄'], ['/cards', '卡片管理'], ['/bills', '帳單']] as const).map(([to, label]) => (
          <button key={to} className="rowb" onClick={() => navigate(to)}>
            <span className="flex-1 text-body font-semibold">{label}</span>
            <Icon name="next" size={16} />
          </button>
        ))}
      </div>

      {/* S-07-6　登出是描邊、文字用中性色 --md——**不是 --dg**。
          登出可復原（再登入就好），不該跟「刪除行程」共用同一組危險語彙。 */}
      <div style={{ margin: '16px 14px 0', display: 'flex', flexDirection: 'column', gap: 10 }}>
        {/* S-07-12　回報問題（照後台原型）：管理者自己不用回報，看到的是下面的後台入口。
            還在確認是不是管理者就先不畫，免得閃一下；離線確認不了的照樣給按（送出會先記在手機） */}
        {!checking && !isAdmin && <ReportButton className="btn gh" />}
        <button className="btn qt" style={{ color: 'var(--md)' }}
          onClick={() => setShowDialog(true)}>登出</button>
      </div>

      {isAdmin && (
        <div style={{ margin: '10px 14px 0' }}>
          <button className="btn qt" style={{ color: 'var(--md)' }}
            onClick={() => navigate('/admin')}>後台（只有你看得到）
            {todo > 0 && <span className="tododot" role="img" aria-label={`有 ${todo} 件要處理`} />}</button>
        </div>
      )}

      {/* S-07-7　版本號是 Rozi 2026-09-06 要求加的（原型沒有）：
          「部署成功了但使用者拿到舊 bundle」這件事光看畫面分不出來，
          沒有這一行，下一次同樣的事又要花一輪才查得出來。 */}
      <div className="verfoot">Tripay · 每一趟，都記得<br />{__BUILD_SHA__}</div>

      {/* S-07-8　確認框也是描邊 */}
      {showDialog && (
        <>
          <div className="scrim" onClick={() => setShowDialog(false)} />
          <div className="dlgwrap">
            <div className="dlg">
              <p className="dlgt" style={{ textAlign: 'center', marginBottom: 14 }}>確定要登出嗎？</p>
              <div className="dlgrow">
                <button className="btn qt" onClick={() => setShowDialog(false)}>取消</button>
                <button className="btn gh" disabled={loading} onClick={handleLogout}>
                  {loading ? '登出中…' : '登出'}
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
