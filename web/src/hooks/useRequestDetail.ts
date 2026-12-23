import { useEffect, useState } from 'react';
import { ApiError } from '../api/client.ts';
import { getRequest } from '../api/requests.ts';
import type { RequestDetail } from '../api/types.ts';

interface Loaded {
  id: string;
  detail: RequestDetail | null; // null: 조회 실패
  notFound: boolean;
}

export function useRequestDetail(id: string) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    let ignore = false;
    getRequest(id)
      .then((detail) => !ignore && setLoaded({ id, detail, notFound: false }))
      .catch((err) => {
        const notFound = err instanceof ApiError && err.status === 404;
        if (!ignore) setLoaded({ id, detail: null, notFound });
      });
    // 이전 응답 무시
    return () => {
      ignore = true;
    };
  }, [id]);

  const current = loaded?.id === id ? loaded : null;
  return {
    loading: current === null,
    detail: current?.detail ?? null,
    notFound: current?.notFound ?? false
  };
}
