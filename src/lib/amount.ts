/* 實作-Q-2　金額的千分位。
 *
 * 🔴 最容易漏的是**存檔前把逗號剝掉**：`Number('308,500')` 回 `NaN`，
 * 帳會直接壞掉而且不會有任何警告。所以剝離與格式化寫在同一個檔、
 * 由同一組測試守著——分開寫遲早會有一邊忘了。
 *
 * 欄位維持 `type="text"` ＋ `inputMode="decimal"`：
 * `type=number` 放不進逗號，而且不支援 selection API（游標會歸 0、字元倒序，#13）。
 */

/** 使用者打進去的字 → 數字。空字串與純逗號回 `null`（＝沒填，不是 0）。 */
export function parseAmount(v: string | null | undefined): number | null {
  if (v == null) return null;
  const s = String(v).replace(/,/g, '').trim();
  if (s === '' || s === '-' || s === '.') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/**
 * 顯示用的千分位。**保留使用者正在打的東西**——
 * 尾巴那個還沒接數字的小數點不能吃掉，不然打「12.」會變回「12」，
 * 下一個字元就接不上去。
 */
export function formatAmount(v: string | number | null | undefined, decimals: 0 | 2 = 2): string {
  if (v == null) return '';
  let s = String(v);
  if (s === '') return '';
  const neg = s.trim().startsWith('-');
  s = s.replace(/[^\d.]/g, '');
  /* 🔴 修-12　整數欄（台幣、日圓／韓元／越南盾／印尼盾）原本在這裡把 `.` 拿掉、
     **卻留下小數點後面的數字**：打 `150.5` 變成 `1,505`，存檔後結算錯十倍，沒有任何警告。
     現在打字當下**原樣留著**小數點與後面的數字（數字一個都不併進整數），
     離開欄位或存檔時由 `roundWholeAmount()` 四捨五入。兩位小數的欄位行為不變。 */
  const dot = s.indexOf('.');
  let int = dot >= 0 ? s.slice(0, dot) : s;
  const fracAll = dot >= 0 ? s.slice(dot + 1).replace(/\./g, '') : null;
  const frac = fracAll == null ? null : decimals === 0 ? fracAll : fracAll.slice(0, decimals);
  if (int === '' && frac == null) return '';
  int = int.replace(/^0+(?=\d)/, '');
  const grouped = int === '' ? '' : Number(int).toLocaleString('en-US');
  return (neg ? '-' : '') + grouped + (dot >= 0 ? '.' + (frac ?? '') : '');
}

/**
 * 🔴 修-12　整數欄的定案值：**四捨五入**到整數（Rozi 2026-12-22 拍板）。
 * `150.5`→`151`、`150.4`→`150`、`150.`→`150`、`1,234.56`→`1,235`。
 * 沒有小數點的值原樣回傳（不重排、不動使用者打的字）；空值回原值。
 * 負數照絕對值四捨五入（`-150.5`→`-151`），與正數對稱。
 */
export function roundWholeAmount(v: string | null | undefined): string {
  if (v == null) return '';
  if (!String(v).includes('.')) return String(v);
  const n = parseAmount(v);
  if (n == null) return '';
  const r = Math.sign(n) * Math.round(Math.abs(n));
  return formatAmount(String(r === 0 ? 0 : r), 0);
}

/**
 * 格式化之後游標該落在哪。
 *
 * 沒有這一段，每打一個字游標就跳到最後——打「308500」會變成「008503」那種倒序。
 * 做法：數出游標左側有幾個**數字字元**，格式化後往回找到第幾個數字的後面。
 */
export function caretAfterFormat(raw: string, caret: number, formatted: string): number {
  /* 🔴 修-12　小數點也要算進去。只數數字的話，打完「150.」游標會被放回小數點**前面**，
     下一個字就插進整數：「150.」＋「5」＝「1,505.」——金額變十倍（兩位小數的美元欄也一樣：
     「12.」＋「3」＝「123.」）。千分位的逗號照舊不算。 */
  const isSig = (ch: string) => /[\d.]/.test(ch);
  const sigBefore = [...raw.slice(0, caret)].filter(isSig).length;
  if (sigBefore === 0) return formatted.startsWith('-') ? 1 : 0;
  let seen = 0;
  for (let i = 0; i < formatted.length; i++) {
    if (isSig(formatted[i])) seen++;
    if (seen === sigBefore) return i + 1;
  }
  return formatted.length;
}
