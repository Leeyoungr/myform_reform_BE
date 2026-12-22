import type { SearchType } from './api/types.ts';

// 탭 순서
export const SEARCH_TABS: { type: SearchType; label: string }[] = [
  { type: 'ITEM', label: '마켓' },
  { type: 'REQUEST', label: '주문제작 요청' },
  { type: 'PROPOSAL', label: '주문제작 제안' }
];

const DEFAULT_TYPE: SearchType = 'REQUEST';

// 주소 → 검색 조건
export function parseSearchParams(params: URLSearchParams) {
  const type = params.get('type');
  return {
    query: (params.get('q') ?? '').trim(),
    type: SEARCH_TABS.find((tab) => tab.type === type)?.type ?? DEFAULT_TYPE
  };
}

// 검색 조건 → 주소
export function searchPath(type: SearchType, query: string) {
  return `/search?${new URLSearchParams({ q: query, type })}`;
}
