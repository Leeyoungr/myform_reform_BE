import { queryOptions, useQuery } from '@tanstack/react-query';
import { ApiError } from '../api/client.ts';
import { getRequest } from '../api/requests.ts';
import { refreshSearchLater, useDeletedIds } from '../deletedRequests.ts';

const isNotFound = (error: unknown) =>
  error instanceof ApiError && error.status === 404;

export const requestDetailQuery = (id: string) =>
  queryOptions({
    queryKey: ['request', id],
    queryFn: async ({ client }) => {
      try {
        return await getRequest(id);
      } catch (error) {
        // 다른 곳에서 지운 글이 목록에 남지 않게
        if (isNotFound(error)) await refreshSearchLater(client);
        throw error;
      }
    }
  });

export function useRequestDetail(id: string) {
  const deleted = useDeletedIds().has(id);
  const { data, error, isFetching } = useQuery({
    ...requestDetailQuery(id),
    enabled: !deleted,
    refetchOnMount: 'always' // 캐시를 먼저 보여 주고 삭제 여부 확인
  });
  const notFound = deleted || isNotFound(error);

  return {
    loading: !notFound && !data && isFetching,
    detail: notFound ? null : (data ?? null),
    notFound
  };
}
