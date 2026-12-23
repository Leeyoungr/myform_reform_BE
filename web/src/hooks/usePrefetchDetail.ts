import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { requestDetailQuery } from './useRequestDetail.ts';

const HOVER_DELAY = 80; // ms, 지나가는 글 제외

// 상세 미리 불러오기
export function usePrefetchDetail(id: string) {
  const queryClient = useQueryClient();
  const timer = useRef<number>(undefined);

  const prefetch = () => queryClient.prefetchQuery(requestDetailQuery(id));
  const cancel = () => clearTimeout(timer.current);
  useEffect(() => () => clearTimeout(timer.current), []);

  return {
    onMouseEnter: () => {
      cancel();
      timer.current = window.setTimeout(prefetch, HOVER_DELAY);
    },
    onMouseLeave: cancel,
    onTouchStart: prefetch
  };
}
