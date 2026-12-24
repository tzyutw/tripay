/* 一筆消費的類別圖示。
   ➕ 是「還沒認出類別」的佔位，不是內容：用線條圖示畫，存的值不變。
   原本只有記一筆那格換了，清單漏改（Rozi 2026-12-24 截圖）——所以收成一份，四個地方共用。 */
import { Icon } from '@/components/Icon';

export default function CatEmoji({ emoji, size = 20 }: { emoji?: string | null; size?: number }) {
  return emoji === '➕' ? <Icon name="add" size={size} /> : <>{emoji}</>;
}
