/* 實作-A2-③　六個共用元件的行為比對。
 *
 * 基準是 **Tripay_原型.html 用同一組資料 render 出來的文字**
 * （由 實作_元件基準擷取.cjs 產出 fixtures/shared-components.json）。
 * 自己寫的預期值只證明「元件跟我想的一樣」，證明不了「元件跟原型一樣」。
 */
import { describe, it, expect } from 'vitest';
import { render as rtlRender } from '@testing-library/react';
import fixture from '@/test/fixtures/shared-components.json';
import StatCard from './StatCard';
import TransferView from './TransferView';
import ExpenseGroups from './ExpenseGroups';
import MoreSheet from './MoreSheet';
import { skipIdsOf } from '@/lib/settlementView';
import { DailyPaidNote } from '@/pages/SettlementPage';
import MemberLedger from './MemberLedger';
import Seg from './Seg';
import type { SharedSummary, SharedExpense, SharedCalc, SharedTrip, Transfer } from './types';

const { input, expect: want } = fixture as unknown as {
  input: {
    trip: SharedTrip; list: SharedExpense[]; calcs: Record<string, SharedCalc>;
    per: Record<string, number>; approx: Record<string, boolean>;
    total: number; tx: Transfer[]; hubMemberId: string;
  };
  expect: Record<string, { nodes: string[]; text: string }>;
};

const S: SharedSummary = {
  t: input.trip,
  list: input.list,
  calcOf: e => input.calcs[e.id],
  total: input.total,
  per: input.per,
  approx: input.approx,
};

/** render 之後取 textContent 並正規化空白。
    不要用文字節點陣列、也不要用空白接節點：JSX 把 −{money} 拆成兩個節點，
    原型是一個，那樣會比出「− $ 50,000」對不上「−$ 50,000」的假失敗。
    比的是使用者看到的字，不是誰怎麼拆節點。 */
function texts(ui: React.ReactElement) {
  const { container } = rtlRender(ui);
  return (container.textContent ?? '').replace(/\s+/g, '');
}

describe('StatCard：S-03 與 S-06 共用', () => {
  it('可操作版的文字集合與原型相同', () => {
    expect(texts(<StatCard S={S} open />)).toBe(want.statCard.text);
  });
  /* fixture 的唯讀版是用 `statCard({...S, readonly:true}, {readonly:true})` 抓的——
     兩個 readonly 是**不同的東西**：`S.readonly` 是行程狀態（決定還標不標「約」），
     prop 是「這一頁能不能點」。要比對就得餵同一組輸入。 */
  const Sro = { ...S, readonly: true };
  it('唯讀版（分享頁）的文字集合與原型相同', () => {
    expect(texts(<StatCard S={Sro} open readonly />)).toBe(want.statCardReadonly.text);
  });
  it('唯讀版的每人分擔列不可點——外人不該進得了編輯視圖', () => {
    const { container } = rtlRender(<StatCard S={Sro} open readonly />);
    expect(container.querySelectorAll('button.perrow')).toHaveLength(0);
    expect(container.querySelectorAll('.perrow.ro').length).toBe(input.trip.members.length);
  });
  it('可操作版的每人分擔列是按鈕', () => {
    const { container } = rtlRender(<StatCard S={S} open />);
    expect(container.querySelectorAll('button.perrow').length).toBe(input.trip.members.length);
  });
});

describe('ExpenseGroups：S-03 與分享頁共用', () => {
  it('文字集合與原型相同（含日期分組與排序）', () => {
    expect(texts(<ExpenseGroups S={S} />)).toBe(want.expenseGroups.text);
  });
  it('唯讀版文字相同，但列是 div 不是 button', () => {
    expect(texts(<ExpenseGroups S={S} readonly />)).toBe(want.expenseGroupsReadonly.text);
    const { container } = rtlRender(<ExpenseGroups S={S} readonly />);
    expect(container.querySelectorAll('button.exprow')).toHaveLength(0);
    expect(container.querySelectorAll('div.exprow').length).toBeGreaterThan(0);
  });
  it('#33-1 由新到舊：「出發前」沉到最底', () => {
    const { container } = rtlRender(<ExpenseGroups S={S} />);
    const secs = [...container.querySelectorAll('.sec')].map(x => x.textContent);
    expect(secs.length).toBeGreaterThan(1);
    if (secs.includes('出發前')) expect(secs[secs.length - 1]).toBe('出發前');
    const days = secs.filter(s => s?.startsWith('第 ')).map(s => Number(s!.match(/第 (\d+) 天/)![1]));
    expect(days).toEqual([...days].sort((a, b) => b - a));   // 天數由大到小
  });
});

describe('TransferView：S-05 與分享頁共用', () => {
  it('direct 模式與原型相同', () => {
    expect(texts(<TransferView t={{ ...input.trip, settleMode: 'direct', hubMember: null }} tx={input.tx} />))
      /* 換裝：兩個人都付給 Rozi，Rozi 只畫一次、線匯過去，不再每列重複「給 Rozi」 */
      .toBe('🐱小美$1,200🍋阿明$800🐵Rozi');
    expect(want.transferDirect.text).toBe('🐱小美給🐵Rozi$1,200🍋阿明給🐵Rozi$800');
  });
  it('hub 模式與原型相同（拆成「大家給」與「再給」兩段）', () => {
    expect(texts(<TransferView t={{ ...input.trip, settleMode: 'hub', hubMember: input.hubMemberId }} tx={input.tx} />))
      .toBe(`${want.transferHub.text}🐵Rozi`);
  });
  it('沒有轉帳時顯示「大家剛好打平」', () => {
    expect(texts(<TransferView t={input.trip} tx={[]} />)).toBe(want.transferEmpty.text);
  });
});

describe('MoreSheet：S-03 的 ⋯ 選單', () => {
  it('active 狀態與原型相同', () => {
    expect(texts(<MoreSheet status="active" />)).toBe(want.moreSheetActive.text);
  });
  it('settled 狀態多一項「封存行程」', () => {
    expect(texts(<MoreSheet status="settled" />)).toBe(want.moreSheetSettled.text);
  });
  it('archived 狀態沒有「編輯行程」——封存＝預設只讀', () => {
    expect(texts(<MoreSheet status="archived" />)).toBe(want.moreSheetArchived.text);
  });
  it('只有「刪除行程」帶 del', () => {
    const { container } = rtlRender(<MoreSheet status="active" />);
    const del = container.querySelectorAll('.shopt.del');
    expect(del).toHaveLength(1);
    expect(del[0].textContent).toContain('刪除行程');
  });
});

describe('Seg：S-03 分頁與 S-04 分帳方式共用', () => {
  const opts = [
    { value: 'a' as const, label: '一起分' },
    { value: 'b' as const, label: '各付各的' },
    { value: 'c' as const, label: '只算一個人', disabled: true },
  ];
  it('選中的那顆帶 .on，其餘沒有', () => {
    const { container } = rtlRender(<Seg options={opts} value="a" />);
    const on = container.querySelectorAll('button.on');
    expect(on).toHaveLength(1);
    expect(on[0].textContent).toBe('一起分');
  });
  it('停用的選項看得見但點不動', () => {
    const { container } = rtlRender(<Seg options={opts} value="a" />);
    const dis = container.querySelector('button.dis') as HTMLButtonElement;
    expect(dis).toBeTruthy();
    expect(dis.textContent).toBe('只算一個人');
    expect(dis.disabled).toBe(true);
  });
  it('三個選項都畫出來了', () => {
    const { container } = rtlRender(<Seg options={opts} value="a" />);
    expect(container.querySelectorAll('button')).toHaveLength(3);
  });
});

describe('付款人和付清的說法要跟實際一樣', () => {
  const tx = input.tx[0], k = `${tx.from}>${tx.to}`, t = { ...input.trip, settleMode: 'direct' as const, hubMember: null };
  it('標過付清、日常那邊還差錢：寫「付了一部分」，不寫「已付清」', () => {
    const one = (partIds: string[]) => texts(<TransferView t={t} tx={[tx]} withClear clearedIds={[k]} partIds={partIds} />);
    expect(one([])).toContain('已付清');
    expect(one([k])).toContain('付了一部分');
    expect(one([k])).not.toContain('已付清');
  });
  it('跟日常剛好抵掉的那筆：寫「不用轉」，沒有「標記付清」可按', () => {
    const row = { from: tx.to, to: tx.from, left: 0, undone: true }, one = (r: typeof row) => texts(<TransferView t={t} tx={[tx]} withClear skipIds={skipIdsOf([r])} />);
    expect(one(row)).toContain('不用轉'); expect(one(row)).not.toContain('標記付清');
    for (const r of [{ ...row, left: 210 }, { ...row, undone: false }]) expect(one(r)).toContain('標記付清');
  });
  it('日常那次改回還沒：講總共還差多少；剛好抵掉就說上面那筆不用轉；沒有要說的就不出現', () => {
    const say = (o: object, open = [tx]) => texts(<DailyPaidNote rows={[{ from: tx.from, to: tx.to, paid: 0, left: 1210, undone: true, ...o }]} open={open} nameOf={x => x} />);
    expect(say({})).toContain('1,210'); expect(say({})).toContain('上面那筆已經算在裡面');
    expect(say({}, [])).not.toContain('上面那筆');
    expect(say({ left: 0 })).toContain('上面那筆不用轉');
    expect(say({ left: 0 }, [])).toBe('');
    expect(say({ left: null })).toContain('結算之後再轉');
    expect(say({ left: 0, undone: false })).toBe('');
    expect(say({ paid: 1000, left: 210, undone: false })).toContain('結過$1,000');
  });
  it('「當場就清了」沒有人代墊，個人頁不寫成付款人付的', () => {
    const e = input.list.find(x => !x.sponsor && !x.personal && !input.calcs[x.id].twdPending && x.parts?.includes(x.payer!))!;
    const show = (onSpot: boolean) => texts(<MemberLedger S={{ ...S, list: [{ ...e, onSpot }] }} memberId={e.payer!} />);
    expect(show(false)).toContain('你付的');
    expect(show(true)).not.toContain('你付的');
  });
});
