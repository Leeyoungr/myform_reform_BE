import { apiFetch } from './client.ts';
import type { RequestDetail, SearchPage, SearchType } from './types.ts';

export function search(type: SearchType, query: string, cursor?: string) {
  const params = new URLSearchParams({ type, query });
  if (cursor) params.set('cursor', cursor);
  return apiFetch<SearchPage>(`/search?${params}`);
}

export function getRequest(id: string) {
  return apiFetch<RequestDetail>(`/reform/request/${encodeURIComponent(id)}`);
}

export function deleteRequest(id: string) {
  return apiFetch<string>(`/reform/request/${encodeURIComponent(id)}`, {
    method: 'DELETE'
  });
}
