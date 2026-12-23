import { useInfiniteQuery } from '@tanstack/react-query';
import { search } from '../api/requests.ts';
import type { SearchType } from '../api/types.ts';
import { isDeleted } from '../deletedRequests.ts';

export function useSearch(type: SearchType, query: string) {
  const {
    data,
    isFetching,
    isFetchingNextPage,
    isFetchNextPageError,
    ...rest
  } = useInfiniteQuery({
    queryKey: ['search', type, query],
    queryFn: ({ pageParam }) => search(type, query, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) =>
      last.hasNextPage ? (last.nextCursor ?? undefined) : undefined
  });

  const loaded = data?.pages.flatMap((page) => page.results) ?? [];
  // 삭제한 글 제외
  const results = loaded.filter((result) => !isDeleted(result.id));
  const totalCount = data?.pages.at(-1)?.totalCount ?? 0;

  return {
    loading: !data && isFetching,
    page: data && {
      results,
      totalCount: totalCount - (loaded.length - results.length),
      hasNextPage: rest.hasNextPage
    },
    more: isFetchingNextPage
      ? 'loading'
      : isFetchNextPageError
        ? 'error'
        : 'idle',
    loadMore: () => rest.fetchNextPage(),
    retry: () => rest.refetch()
  };
}
