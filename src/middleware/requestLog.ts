import morgan from 'morgan';

// 카카오 인증 코드 가리기
morgan.token('url', (req) => {
  const { originalUrl, url } = req as typeof req & { originalUrl?: string };
  return (originalUrl ?? url ?? '').replace(/([?&]code=)[^&]*/gi, '$1***');
});

export const requestLog = morgan('dev');
