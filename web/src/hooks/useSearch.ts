import { useInfiniteQuery } from '@tanstack/react-query';
import { search } from '../api/requests.ts';
import type { SearchType } from '../api/types.ts';
import { withoutDeleted } from '../deletedRequests.ts';

export function useSearch(type: SearchType, query: string) {
  const {
    data,
    isFetching,
    isFetchingNextPage,
    isFetchNextPageError,
    ...rest
  } = useInfiniteQuery({
    queryKey: ['search', type, query],
    queryFn: async ({ pageParam }) =>
      withoutDeleted(await search(type, query, pageParam)),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) =>
      last.hasNextPage ? (last.nextCursor ?? undefined) : undefined
  });

  return {
    loading: !data && isFetching,
    page: data && {
      results: data.pages.flatMap((page) => page.results),
      totalCount: data.pages.at(-1)?.totalCount ?? 0,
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
