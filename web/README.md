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

## 테스트

```bash
npm test   # 서버 없이 실행, 설치된 Chrome 필요
```

삭제 확인 창(키보드, 포커스, 실패 이유)과 삭제한 글의 목록·건수·안내 화면을 확인합니다.

## 요청서 삭제 수정 전후

삭제 후 검색 색인 삭제 작업이 등록되지 않아, 지운 글이 검색에 남던 문제를 고쳤습니다.

| 수정 전: 지운 글이 목록에 남고, 누르면 오류 | 수정 후: 목록에서 바로 사라짐 |
| --- | --- |
| ![수정 전 삭제 화면](docs/delete-before.gif) | ![수정 후 삭제 화면](docs/delete-after.gif) |

## 화면 이동 성능 측정

빌드한 결과물에 네트워크 제한(지연 150ms, 1.6Mbps)을 걸고 15번 재서 중앙값을 기록합니다. Chrome이 필요합니다.

```bash
npm run build && npx vite preview --port 4173   # 터미널 1
npm run bench -- after                          # 터미널 2, 결과: bench/results/after.json
npm run bench -- after-slow-pass 200            # 글마다 200ms씩 머물며 지나갈 때
npm run bench -- after-no-hover 60 0            # 머물지 않고 바로 클릭할 때
```

> **'수정 전'은 이번에 새로 만든 화면의 첫 버전(`acf6979`)입니다.** 원본 저장소에는 화면 코드가 없었으므로, 기존 서비스의 화면을 개선한 수치가 아닙니다.

| 항목 | 수정 전 (첫 버전) | 수정 후 |
| --- | --- | --- |
| 클릭 → 제목 표시 | 196ms | 30ms |
| 클릭 → 본문 표시 | 196ms | 100ms |
| 뒤로 가기 → 목록 표시 | 228ms | 6ms |
| 뒤로 간 뒤 목록 건수 (30건까지 본 경우) | 15건 | 30건 |
| 검색 API 요청 (검색 → 더 보기 → 상세 → 뒤로) | 3회 | 2회 |
| 상세 API 요청 (빠르게 / 천천히 지나갈 때) | 1회 / 1회 | 1회 / 4회 |
| JavaScript 용량 (gzip) | 85.27kB | 95.99kB |

- 2026-12-27에 같은 환경에서 이어서 쟀습니다. 수정 후는 `19b120a`의 화면입니다. 결과 파일은 [`bench/results/`](bench/results)에 있습니다.
- **나빠진 점**: 글 위에 잠시 머물면 상세를 미리 받아, 천천히 지나가면 요청이 1회에서 4회로 늘어납니다. JavaScript도 10.7kB 커졌습니다.
- 로컬 서버에서 네트워크 제한을 걸고 잰 값이라, 실제 서비스의 속도는 아닙니다.
- 제목 위에 150ms 머문 뒤 클릭하는 조건입니다. 머물지 않고 바로 클릭하면 본문 표시 시간은 수정 전과 같은 198ms입니다.
