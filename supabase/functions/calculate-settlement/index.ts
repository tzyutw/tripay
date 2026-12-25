/**
 * calculate-settlement
 *
 * 觸發一次結算計算，寫入 settlements（status=draft）與 settlement_items。
 * 使用者確認後呼叫 confirm-settlement 才正式生效。
 *
 * POST /functions/v1/calculate-settlement
 * Body: { trip_id: string }
 * Auth: Bearer <supabase jwt>
 *
 * CR Issues 修正：
 *   #1  canSettle() guard — archived 行程回 409
 *   #2  排除軟刪除費用（.is("deleted_at", null)）
 *   #4  標記舊 draft 為 superseded
 *   #5  改呼叫 shared runSettlement，移除重複演算法
 *   #6  （已由 R-10 推翻）shared 零參與人不再回 422，整筆算付款人自己的
 *   #7  twd_amount 型別驗證（非有限數或負數回 422）
 */

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/helpers.ts";
import { canSettle, type TripDbStatus } from "../_shared/trip-status.ts";
import { paidBefore, usesCarry, type PastSettlement, type ProxyItem } from "../_shared/proxy.ts";
import { runSettlement, type Member, type Expense, type Split } from "../_shared/settlement-engine.ts";

// ─── Handler ──────────────────────────────────────────────────────────────────

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    // ── 1. Auth ──────────────────────────────────────────────────────────────
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: req.headers.get("Authorization")! } } },
    );

    const { data: { user }, error: authErr } = await supabase.auth.getUser();
    if (authErr || !user) return json({ error: "Unauthorized" }, 401);

    // ── 2. Validate input ────────────────────────────────────────────────────
    const body = await req.json().catch(() => ({}));
    const { trip_id } = body;
    if (!trip_id) return json({ error: "trip_id required" }, 400);

    // ── 3. Verify ownership + CR Issue #1 canSettle guard ───────────────────
    const { data: trip, error: tripErr } = await supabase
      .from("trips")
      .select("id, owner_id, status")   // CR Issue #1：加入 status
      .eq("id", trip_id)
      .single();

    if (tripErr || !trip) return json({ error: "Trip not found" }, 404);
    if (trip.owner_id !== user.id) return json({ error: "Forbidden" }, 403);

    // CR Issue #1：封存行程為唯讀，不允許結算
    const settleCheck = canSettle(trip.status as TripDbStatus);
    if (!settleCheck.allowed) {
      return json({ error: "trip_archived", reason: settleCheck.reason }, 409);
    }

    // ── 4. Load data ─────────────────────────────────────────────────────────
    const [membersRes, expensesRes] = await Promise.all([
      supabase
        .from("trip_members")
        .select("id, name, emoji")
        .eq("trip_id", trip_id)
        .order("sort_order"),
      supabase
        .from("expenses")
        .select("id, payer_member_id, twd_amount, foreign_amount, expense_type, is_sponsor")
        .eq("trip_id", trip_id)
        .is("deleted_at", null)          // CR Issue #2：排除軟刪除費用
        .neq("expense_type", "personal") // personal 費用不進結算
        .eq("twd_pending", false)        // 台幣待填的筆排除
        .eq("settled_on_spot", false),   // 路線1：當場各付各的不進結算
    ]);

    if (membersRes.error) throw membersRes.error;
    if (expensesRes.error) throw expensesRes.error;

    const members: Member[]   = membersRes.data  ?? [];
    const expenses: Expense[] = expensesRes.data ?? [];

    // CR Issue #7：金額型別驗證（非有限數 → 422）。
    // 路線1：贊助/回饋（is_sponsor）為負額共同項，放行負數；其餘仍禁負數。
    for (const exp of expenses) {
      const sponsorOk = (exp as { is_sponsor?: boolean }).is_sponsor === true;
      if (!Number.isFinite(exp.twd_amount) || (exp.twd_amount < 0 && !sponsorOk)) {
        return json({ error: "invalid_amount", expense_id: exp.id }, 422);
      }
    }

    // 載入符合條件的 expense_splits
    const expenseIds = expenses.map((e) => e.id);
    let allSplits: Split[] = [];

    if (expenseIds.length > 0) {
      const { data, error } = await supabase
        .from("expense_splits")
        .select("expense_id, member_id, is_participating, split_amount, split_pending")
        .in("expense_id", expenseIds)
        .eq("is_participating", true);
      if (error) throw error;
      allSplits = (data ?? []) as Split[];
    }

    /* 代購件，和之前確認過的結算（付清後才補代購，只轉差額）。
       有沒有代購看整趟，不只看算得進去的那幾筆 */
    const [proxyRes, pastRes] = await Promise.all([
      supabase.from("expense_proxy_items")
        .select("id, expense_id, buyer_member_id, for_member_id, outside, amount_foreign, amount_twd, cash, expenses!inner(trip_id, deleted_at)")
        .eq("expenses.trip_id", trip_id).is("expenses.deleted_at", null),
      supabase.from("settlements")
        .select("created_at, carries, settlement_items(from_member_id, to_member_id, amount, is_cleared)")
        .eq("trip_id", trip_id).eq("status", "confirmed"),
    ]);
    if (proxyRes.error) throw proxyRes.error;
    if (pastRes.error) throw pastRes.error;
    const proxies = (proxyRes.data ?? []) as unknown as (ProxyItem & { expense_id: string })[];
    for (const exp of expenses) exp.proxies = proxies.filter((p) => p.expense_id === exp.id);
    const past = (pastRes.data ?? []) as PastSettlement[];
    const carries = usesCarry(proxies.length > 0, past);     // 付清過的剛好抵成 0 也要記著：這次是照差額算的
    const paid = carries ? paidBefore(past) : [];

    /* CR Issue #6 原本在這裡：shared 零參與人 → 整趟回 422。
       R-10（2026-11 產品負責人拍板）推翻：0 人的舊資料**整筆算付款人自己的**，
       由 runSettlement 處理（帳永遠平衡），不再讓一筆舊資料擋住整趟結算。
       新的 0 人帳由記一筆表單擋下，不會再寫進來。 */

    // ── 5. Calculate（CR Issue #5：改呼叫 shared runSettlement）───────────────
    let result: ReturnType<typeof runSettlement>;
    try {
      result = runSettlement(members, expenses, allSplits, paid);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes("settlement_integrity_error")) {
        console.error(`[calculate-settlement] ${message}, trip_id=${trip_id}`);
        return json({
          error:   "settlement_integrity_error",
          message: "結算結果不一致，請聯繫開發團隊。",
        }, 500);
      }
      throw err;
    }

    // ── 8. Persist（service role 繞過 RLS 寫入）──────────────────────────────
    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    // CR Issue #4：標記同 trip 的舊 draft 為 superseded
    await admin
      .from("settlements")
      .update({ status: "superseded" })
      .eq("trip_id", trip_id)
      .eq("status", "draft");

    // 建立新 settlement（draft，等待使用者確認）
    const { data: settlement, error: settlErr } = await admin
      .from("settlements")
      .insert({ trip_id, created_by: user.id, status: "draft", carries })
      .select()
      .single();

    if (settlErr) throw settlErr;

    // 寫入 settlement_items
    if (result.items.length > 0) {
      const { error: itemsErr } = await admin
        .from("settlement_items")
        .insert(
          result.items.map((item) => ({
            ...item,
            settlement_id: settlement.id,
            is_cleared:    false,
          })),
        );
      if (itemsErr) throw itemsErr;
    }

    // 統計仍待填的筆數（for 前端警告顯示）
    const { count: pendingCount } = await supabase
      .from("expenses")
      .select("id", { count: "exact", head: true })
      .eq("trip_id", trip_id)
      .is("deleted_at", null)
      .neq("expense_type", "personal")
      .eq("twd_pending", true);

    // ── 9. Response ───────────────────────────────────────────────────────────
    return json({
      settlement_id:   settlement.id,
      status:          "draft",
      has_pending:     (pendingCount ?? 0) > 0,
      pending_count:   pendingCount ?? 0,
      items:           result.items,
      member_balances: result.balances,
    });
  } catch (err) {
    console.error("[calculate-settlement]", err);
    return json({ error: "Internal server error", detail: String(err) }, 500);
  }
});
