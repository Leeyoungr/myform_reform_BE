import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import type { SearchPage } from './api/types.ts';

// 이번 접속에서 삭제한 요청서 (색인 반영 전 숨김용)
const deletedIds = new Set<string>();

export const isDeleted = (id: string) => deletedIds.has(id);

// 삭제한 글과 건수를 함께 제외
export function withoutDeleted(page: SearchPage): SearchPage {
  const results = page.results.filter((result) => !isDeleted(result.id));
  const removed = page.results.length - results.length;
  return { ...page, results, totalCount: page.totalCount - removed };
}

// 다음에 목록을 열 때 다시 요청
export const refreshSearchLater = (queryClient: QueryClient) =>
  queryClient.invalidateQueries({ queryKey: ['search'], refetchType: 'none' });

// 삭제 표시, 검색 캐시 정리
export async function markDeleted(queryClient: QueryClient, id: string) {
  deletedIds.add(id);
  // 늦게 온 응답이 덮어쓰지 않게 취소
  await queryClient.cancelQueries({ queryKey: ['search'] });
  queryClient.setQueriesData<InfiniteData<SearchPage>>(
    { queryKey: ['search'] },
    (data) => {
      const found = data?.pages.some((page) =>
        page.results.some((result) => result.id === id)
      );
      if (!data || !found) return data;
      // 건수는 검색어 전체 기준이라 모든 쪽에서 1 감소
      const pages = data.pages.map((page) => ({
        ...page,
        results: page.results.filter((result) => result.id !== id),
        totalCount: page.totalCount - 1
      }));
      return { ...data, pages };
    }
  );
  await refreshSearchLater(queryClient);
}
