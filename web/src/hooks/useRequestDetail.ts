import { useEffect, useState } from 'react';
import { getRequest } from '../api/requests.ts';
import type { RequestDetail } from '../api/types.ts';

interface Loaded {
  id: string;
  detail: RequestDetail | null; // null: 조회 실패
}

export function useRequestDetail(id: string) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    let ignore = false;
    getRequest(id)
      .then((detail) => !ignore && setLoaded({ id, detail }))
      .catch(() => !ignore && setLoaded({ id, detail: null }));
    // 이전 응답 무시
    return () => {
      ignore = true;
    };
  }, [id]);

  const current = loaded?.id === id ? loaded : null;
  return { loading: current === null, detail: current?.detail ?? null };
}
