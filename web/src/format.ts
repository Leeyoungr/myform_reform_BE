import type { SearchResult } from './api/types.ts';

const won = (n = 0) => `${n.toLocaleString('ko-KR')}원`;

// 예산 범위
export function formatBudget(min?: number, max?: number) {
  return `${won(min)} ~ ${won(max)}`;
}

// 예산 또는 가격
export function formatPrice(result: SearchResult) {
  return result.type === 'REQUEST'
    ? formatBudget(result.minPrice, result.maxPrice)
    : won(result.price);
}

// 2026.12.22
export function formatDate(iso: string) {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}`;
}
