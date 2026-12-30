/* 類別：預設的寫在這裡，資料庫只存「自己加的」和「拿掉不用的」。 */
import type { HCategoryRow, Kind, Scope } from './types';

export interface Category { name: string; emoji: string; scope: Scope; own?: boolean }

/** 沒選類別時落在這一類，不能拿掉 */
export const OTHER = '其他';

const home = (name: string, emoji: string): Category => ({ name, emoji, scope: 'home' });
const mine = (name: string, emoji: string): Category => ({ name, emoji, scope: 'personal' });

export const DEFAULTS: Record<Kind, Category[]> = {
  out: [mine('早餐', '🍞'), mine('午餐', '🍜'), mine('晚餐', '🍽️'), mine('飲品', '🧋'), mine('點心', '🍪'),
    mine('酒類', '🍷'), mine('交通', '🚌'), mine('購物', '🛍️'), mine('娛樂', '🎮'), home('日用品', '🛒'),
    home('房租', '🏠'), mine('醫療', '💊'), mine('社交', '👥'), mine('禮物', '🎁'), mine('數位', '📱'),
    mine('美容', '💄'), mine('運動', '🏋️'), home('水電雜費', '💡'), mine(OTHER, '📦')],
  in: [mine('薪水', '💰'), mine('獎金', '🏆'), mine('回饋', '🧧'), mine('交易', '🤝'), mine('股息', '📈'),
    mine('租金', '🔑'), mine('投資', '🐷'), mine(OTHER, '📦')],
};

export const defaultOf = (kind: Kind, name: string) => DEFAULTS[kind].find(c => c.name === name);

/** 自己加的排最前面（新的在前），後面是沒被拿掉的預設 */
export function categoriesOf(rows: HCategoryRow[], kind: Kind): Category[] {
  const R = rows.filter(r => r.kind === kind), hidden = new Set(R.filter(r => r.hidden).map(r => r.name));
  const own = R.filter(r => !r.hidden && !defaultOf(kind, r.name))
    .map(r => ({ name: r.name, emoji: r.emoji, scope: r.scope, own: true })).reverse();
  return [...own, ...DEFAULTS[kind].filter(c => c.name === OTHER || !hidden.has(c.name))];
}
