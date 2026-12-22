# 내폼리폼 웹 (요청서 검색·상세)

Vite + React + TypeScript + React Router로 만든 SPA입니다. API 서버(저장소 루트)와 로컬 인프라가 먼저 떠 있어야 합니다.

```bash
# 1. 저장소 루트: 인프라·시드·색인 준비 후 API 서버 실행 (docs/local-setup.md)
npm run local:setup
npx tsx src/app.ts

# 2. 저장소 루트의 다른 터미널: 테스트 사용자(user01) 토큰을 web/.env.local에 저장 (30일)
echo "DEV_USER_TOKEN=$(npm run -s token -- --role user --expires 30d | node -p 'JSON.parse(require("fs").readFileSync(0, "utf8")).user.token')" > web/.env.local

# 3. 화면 실행 → http://localhost:5173
cd web && npm ci && npm run dev
```

- API 요청은 Vite 프록시(`vite.config.ts`)가 `http://localhost:3001`로 넘깁니다. 토큰도 프록시가 붙이므로 브라우저 코드에는 들어가지 않습니다.
- 토큰이 만료되면 검색과 상세는 그대로 되지만 내 글로 인식되지 않습니다. 2번을 다시 실행하고 `npm run dev`를 재시작하세요.
