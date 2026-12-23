import { QueryClient } from '@tanstack/react-query';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000, // 재사용 시간
      retry: false,
      refetchOnWindowFocus: false
    }
  }
});
