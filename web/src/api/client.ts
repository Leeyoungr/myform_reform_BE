import type { ApiResponse } from './types.ts';

const API_BASE = '/myform_reform/api/v1';

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

// 공통 요청 함수
export async function apiFetch<T>(
  path: string,
  init?: RequestInit
): Promise<T> {
  const res = await fetch(API_BASE + path, init);
  // 응답 파싱
  const body = (await res.json().catch(() => null)) as ApiResponse<T> | null;

  if (!res.ok || body?.resultType !== 'SUCCESS') {
    const error = body?.resultType === 'FAIL' ? body.error : null;
    // 에러 메시지 추출
    const message =
      typeof error?.data === 'string' ? error.data : error?.reason;
    throw new ApiError(res.status, message ?? '서버에 연결할 수 없습니다.');
  }
  return body.success;
}
