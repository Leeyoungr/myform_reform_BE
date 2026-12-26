import type { QueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import type { SearchPage } from './api/types.ts';

// 이번 접속에서 삭제한 요청서 (색인 반영 전 숨김용)
let deletedIds: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// 삭제하면 화면도 다시 그림
export const useDeletedIds = () =>
  useSyncExternalStore(subscribe, () => deletedIds);

// 불러온 모든 쪽에서 삭제한 글과 건수 제외
export function withoutDeleted(
  pages: SearchPage[],
  deleted: ReadonlySet<string>
) {
  let totalCount = pages[0]?.totalCount ?? 0;
  let stillCounted = 0; // 서버 건수에 아직 남은 삭제 글
  for (const page of pages) {
    // 앞쪽보다 줄어든 만큼은 색인에 반영된 것
    const reflected = Math.max(totalCount - page.totalCount, 0);
    const found = page.results.filter(({ id }) => deleted.has(id)).length;
    stillCounted = Math.max(stillCounted - reflected, 0) + found;
    totalCount = page.totalCount;
  }
  return {
    results: pages
      .flatMap((page) => page.results)
      .filter(({ id }) => !deleted.has(id)),
    totalCount: totalCount - stillCounted
  };
}

// 다음에 목록을 열 때 다시 요청
export const refreshSearchLater = (queryClient: QueryClient) =>
  queryClient.invalidateQueries({ queryKey: ['search'], refetchType: 'none' });

// 삭제 표시
export function markDeleted(queryClient: QueryClient, id: string) {
  deletedIds = new Set([...deletedIds, id]);
  listeners.forEach((listener) => listener());
  void refreshSearchLater(queryClient);
}
