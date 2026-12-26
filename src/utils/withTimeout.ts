// 제한 시간 안에 끝나지 않으면 오류
export async function withTimeout<T>(
  run: () => Promise<T>,
  ms: number
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      run(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('응답 시간 초과')), ms);
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
}
