import { useEffect, useState } from 'react';
import { search } from '../api/requests.ts';
import type { SearchPage, SearchType } from '../api/types.ts';

interface Loaded {
  key: string;
  page: SearchPage | null; // null: 첫 페이지 실패
  more: 'idle' | 'loading' | 'error';
}

export function useSearch(type: SearchType, query: string) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [attempt, setAttempt] = useState(0);
  const key = JSON.stringify([type, query, attempt]);

  // 첫 페이지 조회
  useEffect(() => {
    if (!query) return;
    let ignore = false;
    search(type, query)
      .then((page) => !ignore && setLoaded({ key, page, more: 'idle' }))
      .catch(() => !ignore && setLoaded({ key, page: null, more: 'idle' }));
    // 이전 응답 무시
    return () => {
      ignore = true;
    };
  }, [type, query, key]);

  const current = loaded?.key === key ? loaded : null;

  // 현재 검색에만 반영
  const update = (fn: (prev: Loaded) => Loaded) =>
    setLoaded((prev) => (prev?.key === key ? fn(prev) : prev));

  // 다음 페이지 조회
  async function loadMore() {
    const cursor = current?.page?.nextCursor;
    if (!cursor || current.more === 'loading') return;
    update((prev) => ({ ...prev, more: 'loading' }));
    try {
      const next = await search(type, query, cursor);
      update((prev) => ({
        key,
        page: {
          ...next,
          results: [...(prev.page?.results ?? []), ...next.results]
        },
        more: 'idle'
      }));
    } catch {
      update((prev) => ({ ...prev, more: 'error' }));
    }
  }

  return {
    loading: current === null,
    page: current?.page ?? null,
    more: current?.more ?? 'idle',
    loadMore,
    retry: () => setAttempt((n) => n + 1)
  };
}
