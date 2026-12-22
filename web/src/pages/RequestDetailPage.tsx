import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { getRequest } from '../api/requests.ts';
import type { RequestDetail } from '../api/types.ts';

interface Loaded {
  id: string;
  detail?: RequestDetail;
  error?: string;
}

// 요청서 상세
export default function RequestDetailPage() {
  const { id = '' } = useParams();
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    // 이전 응답 무시
    let ignore = false;
    getRequest(id)
      .then((detail) => !ignore && setLoaded({ id, detail }))
      .catch((err: Error) => !ignore && setLoaded({ id, error: err.message }));
    return () => {
      ignore = true;
    };
  }, [id]);

  if (loaded?.id !== id) return <p>불러오는 중…</p>;
  if (!loaded.detail) return <p role='alert'>{loaded.error}</p>;

  const { title, nickname, content } = loaded.detail;
  return (
    <article>
      <h1>{title}</h1>
      <p>{nickname}</p>
      <p>{content}</p>
    </article>
  );
}
