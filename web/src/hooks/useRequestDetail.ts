import { queryOptions, useQuery } from '@tanstack/react-query';
import { ApiError } from '../api/client.ts';
import { getRequest } from '../api/requests.ts';
import { isDeleted } from '../deletedRequests.ts';

export const requestDetailQuery = (id: string) =>
  queryOptions({
    queryKey: ['request', id],
    queryFn: () => getRequest(id)
  });

export function useRequestDetail(id: string) {
  const deleted = isDeleted(id);
  const { data, error, isFetching } = useQuery({
    ...requestDetailQuery(id),
    enabled: !deleted
  });

  return {
    loading: !deleted && !data && isFetching,
    detail: deleted ? null : (data ?? null),
    notFound: deleted || (error instanceof ApiError && error.status === 404)
  };
}
