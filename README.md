# MyForm Reform

리폼 상품을 사고팔고 리폼 제작을 요청·제안하는 서비스 '내폼리폼'의 백엔드 저장소입니다.

- **원본**: UMC 9기 팀 프로젝트 ([UMC-9th-project/myform_reform_BE](https://github.com/UMC-9th-project/myform_reform_BE), 2025.12~2026.02). 이 저장소의 `v0-original` 태그가 fork한 시점의 코드입니다.
- **이후**: 프로젝트가 끝난 뒤 혼자 진행한 개선 작업입니다. 아래 표와 `v0-original` 뒤의 커밋이 여기에 해당합니다.

## 프로젝트 종료 후 개선 (2026.11~)

같은 Mac과 같은 데이터로 변경 전을 먼저 재고, 고친 뒤 다시 재는 순서로 진행했습니다.

| 문제                                                              | 고친 방법                                               | 변경 전                                   | 변경 후                         |
| ----------------------------------------------------------------- | ------------------------------------------------------- | ----------------------------------------- | ------------------------------- |
| 글을 써도 검색에 반영되지 않는 경로가 있음                        | 커밋한 뒤 색인 작업 등록, 5분마다 DB와 색인 비교        | 쓰기 7가지 중 3가지 반영                  | 7가지 모두 반영                 |
| ES가 멈춘 동안 쓴 글이 복구 뒤에도 검색에 안 나옴                 | 재시도 10회, ES 제한 시간 5초, 실패한 작업 다시 등록    | 30초마다 쓴 10건 중 0건 반영              | 10건 모두 반영 (복구 후 47초)   |
| 큐 등록에 실패하면 저장된 글도 오류로 응답                        | 등록 실패는 로그만 남기고, 빠진 색인은 비교 작업이 채움 | 20건 중 20건이 오류 응답                  | 오류 응답 0건, 6분 뒤 모두 반영 |
| '저지'로 찾으면 '유니폼' 글이 안 나옴                             | 사용자 사전과 동의어, 인덱스 정의 코드화, 무중단 재색인 | 처음 보는 동의어 검색어의 Recall@10 0.327 | 0.787                           |
| 장바구니에 동시에 담으면 실패, 다른 상품의 옵션도 담김            | 중복 오류는 한 번 더 시도, 옵션 검증 추가               | 동시 50회 중 16회 실패                    | 실패 0회, 다른 상품 옵션은 거절 |
| 남의 글 삭제나 잘못된 ID에 500으로 응답, Redis가 꺼지면 응답 없음 | 상황별 400·403·404, 로그인 확인을 못 하면 503           | -                                         | 통합 테스트로 확인              |
| 색인과 삭제 기능에 자동 테스트가 없음                             | 단위·통합·화면 테스트와 CI 추가                         | -                                         | [테스트](#테스트) 참고          |

요청서 검색·상세 화면(React)도 추가했습니다. 삭제한 글이 목록에 남던 문제의 전후 녹화와 화면 이동 성능은 [`web/README.md`](web/README.md)에 있습니다.

전체 기록은 [`bench/RESULTS.md`](bench/RESULTS.md)에 있습니다. 검색 응답 시간은 p95 8.3ms에서 8.2ms로 거의 같았고, 검색과 쓰기를 계속하면서 3번 재색인했을 때 검색 오류가 없었습니다. 재색인 중 검색은 17,697회(스크립트가 켜지는 시간 포함), 앞뒤 5초씩을 더하면 136,458회입니다.

### 측정 조건

- Apple M2 8코어, 메모리 8GB인 Mac 한 대에서 API 서버와 Docker(PostgreSQL·Redis·ES)를 함께 실행. macOS 27.2.1, Node.js 24.23.0, Docker 메모리 한도 5.9GB
- 시드 데이터: 상품 300, 요청서 300, 제안서 200건. 난수 시드를 고정해 항상 같은 데이터
- ES 8.19.25 단일 노드, 힙 512MB
- 검색 품질: 검색어 40개. 검색 결과가 아니라 시드의 속성으로 정답을 정함 ([`eval/README.md`](eval/README.md))
- 위 표의 동의어 점수: 사전을 확정한 뒤 따로 만든 검색어 48개로 잰 값. 이 검색어와 결과 파일은 저장소에 없음 ([`docs/search-quality.md`](docs/search-quality.md))
- 응답 시간: 3회 실행한 중앙값. 다른 프로젝트의 PostgreSQL 컨테이너 1개를 켜 둔 상태로 변경 전과 후를 이어서 측정
- 장애 복구, 큐 등록 실패, 장바구니의 변경 전 값은 2026년 11월에 같은 Mac에서 잰 값 (macOS 27.0.1, Node.js 23.9.0, Docker 메모리 한도 7.8GB)
- 2026-12-27 측정은 변경 전과 후 모두 전원 어댑터 없이 배터리로 실행

측정 방법과 명령은 [`bench/README.md`](bench/README.md)에 있습니다.

### 남은 한계

- **운영 환경의 수치가 아닙니다.** 원래 서버와 데이터에 접근할 수 없어 로컬에서 재구성했습니다. 원래 ES 매핑도 확인할 수 없어, 변경 전 인덱스는 코드가 동작하는 조건으로 추정했습니다.
- **검색 반영이 늦을 수 있습니다.** 큐 등록에 실패한 글은 다음 비교 때(5분 주기) 채워집니다.
- **검색 순위**: 동의어로 찾은 글이 검색한 단어를 그대로 쓴 글보다 위에 올 수 있습니다. '저지'로 찾으면 제목에 '저지'라고 쓴 글이 상위 10개에 없습니다. 오타는 교정하지 않습니다.
- **나빠진 검색어도 있습니다.** 평가셋 40개는 사전을 만들 때 본 검색어라, 처음 보는 48개로 따로 쟀습니다. 전체 Recall@10은 0.625에서 0.809로 올랐지만 '섞이면 안 되는 말' 유형은 0.950에서 0.912로 내려갔습니다. 자세한 내용은 [`docs/search-quality.md`](docs/search-quality.md)에 있습니다.
- **장바구니 행이 오래 잠기면 담기가 늦거나 실패합니다.** 30초 동안 잠근 시험에서 일부 요청은 약 10초 뒤 500을 받았고, 일부는 잠금이 풀릴 때까지 기다렸습니다.
- **Redis가 꺼지면 로그인이 필요한 API는 모두 503입니다.** 로그아웃한 토큰인지 Redis에서 확인하기 때문입니다.
- **작성자 닉네임을 바꿔도 검색 결과에는 예전 이름이 남을 수 있습니다.** 글을 다시 색인할 때 바뀝니다.
- 검색 색인 워커가 API 서버와 같은 프로세스에서 실행됩니다.

## 실행 순서

Node.js 24와 Docker가 필요합니다. 로그인(카카오·SMS), 이미지 업로드, 결제는 외부 서비스를 쓰므로 로컬에서 동작하지 않습니다.

```bash
# 1. 설치와 로컬 환경 (PostgreSQL·Redis·ES, 시드 데이터, 검색 색인)
npm ci
cp -n .env.example .env
npm run local:setup

# 2. API 서버 → http://localhost:3001/docs
npx tsx src/app.ts
```

화면은 다른 터미널에서 실행합니다. 내 글 삭제까지 해 보려면 [`web/README.md`](web/README.md)의 토큰 설정이 필요합니다.

```bash
cd web && npm ci && npm run dev   # http://localhost:5173
```

> `local:setup`은 로컬 DB·Redis·검색 색인을 비우고 처음 상태로 되돌립니다.

환경 변수, 스키마, 재색인 방법은 [`docs/local-setup.md`](docs/local-setup.md)에 있습니다.

## 테스트

```bash
npm test                         # 백엔드 단위 테스트 (DB·Redis·ES 없이 실행)
npm run test:integration         # 통합 테스트 (local:setup 뒤, API 서버는 끄고 실행)
(cd web && npm ci && npm test)   # 화면 테스트 (설치된 Chrome 필요)
```

push와 PR마다 실행하는 GitHub Actions 설정은 [`.github/workflows/ci.yml`](.github/workflows/ci.yml)에 있습니다.

| 위치                    | 내용                                                      |
| ----------------------- | --------------------------------------------------------- |
| `__test__/unit`         | 외부 서버 없이 실행하는 테스트                            |
| `__test__/integration`  | 실제 DB·Redis·ES를 쓰는 테스트. 서버 중단과 무응답도 포함 |
| `web/src/**/*.test.tsx` | 실제 브라우저에서 실행하는 화면 테스트                    |

## 문서

| 문서                                                     | 내용                                      |
| -------------------------------------------------------- | ----------------------------------------- |
| [`docs/local-setup.md`](docs/local-setup.md)             | 로컬 환경, 시드, 토큰, 색인 비교와 재색인 |
| [`docs/search-dictionary.md`](docs/search-dictionary.md) | 사용자 사전과 동의어를 고른 기준          |
| [`docs/search-quality.md`](docs/search-quality.md)       | 검색 품질 전후 비교와 찾지 못한 원인      |
| [`bench/RESULTS.md`](bench/RESULTS.md)                   | 측정 결과                                 |
| [`web/README.md`](web/README.md)                         | 화면 실행 방법과 성능 측정                |

## 기술 스택

- **백엔드**: Node.js, TypeScript 5.8, Express 5, TSOA + Swagger UI, Prisma 6
- **저장소·검색**: PostgreSQL 17, Redis 7.4 (BullMQ), Elasticsearch 8.19 + nori
- **화면**: React 19, Vite, TanStack Query, React Router
- **테스트**: Jest, Vitest (브라우저 모드), GitHub Actions
- **정적 검사**: ESLint, Prettier, Oxlint

## 프로젝트 구조

```text
myform_reform/
├── src/
│   ├── app.ts          # 서버 시작
│   ├── config/         # DB·Redis·ES·S3 연결
│   ├── routes/         # 도메인별 controller·service·repository
│   ├── search/         # 인덱스 정의, 사용자 사전, 동의어, 재색인
│   ├── worker/         # 색인 큐, 워커, DB·색인 비교
│   └── middleware/     # 오류 응답
├── web/                # 요청서 검색·상세 화면
├── __test__/           # 백엔드 테스트
├── db/                 # SQL 마이그레이션, 변경 전 인덱스 정의
├── scripts/            # 로컬 환경, 시드, 색인 명령
├── eval/               # 검색 평가셋
└── bench/              # 측정 스크립트와 결과
```

# 팀 개발 규칙

원본 팀 프로젝트에서 정한 규칙입니다.

## 커밋 컨벤션

커밋은 3가지 부분으로 이루어집니다.

```bash
<type> : <header>

<body>

<footer>
```

`<type>` : 어떤 내용의 커밋인지 선언합니다. 대문자로 시작합니다.

```bash
1. Feat : 기능추가 , 삭제 , 변경
2. Fix : 버그 수정
3. Refactor : 코드 구조 변경, 리팩토링
4. Test :  테스트코드 작성
5. Docs : 문서 작성, 변경
6. Etc : 위에 해당하지 않는 여러 사유, 제목에 상세히 명시
```

`<header>` : 커밋의 제목을 선언합니다. ~~구현, ~~수정 등, 단순하고 명확하게 작성합니다.

<body> : 실제 구현한 내용을 작성합니다. 헤더에서 충분히 설명 되었다면 생략 가능합니다.

<footer> : 참조할 레퍼런스가 있다면 작성합니다. 생략 가능합니다.

eg)

```bash
Feat : 비밀번호 암호화 추가

user.service에 비밀번호 hash로직을 추가하였습니다.

Issue#1234
```

3가지 부분은 공백으로 구분하여 작성합니다.

---

## 네이밍 컨벤션

### 1. 변수 및 함수

- camelCase를 사용합니다.

```typescript
// ✅ Good
const userName = 'John';
function getUserData() {}

// ❌ Bad
const user_name = 'John';
function GetUserData() {}
```

### 2. 클래스 및 타입

- PascalCase를 사용합니다.

```typescript
// ✅ Good
class UserService {}
type UserData = {};
interface FormData {}

// ❌ Bad
class userService {}
type userData = {};
interface formData {}
```

### 3. 함수

- 함수 이름은 camelCase를 사용합니다.

```typescript
// ✅ Good
function calculateTotal() {}
const processData = () => {};

// ❌ Bad
function CalculateTotal() {}
const ProcessData = () => {};
```

---

## 코드 품질

### 1. 변수 선언

- var 사용 금지, const 또는 let을 사용합니다.
- 가능한 경우 const를 우선합니다.

```typescript
// ✅ Good
const count = 10;
let index = 0;

// ❌ Bad
var count = 10;
```

### 2. 한 줄에 하나의 변수 선언

```typescript
// ✅ Good
const firstName = 'John';
const lastName = 'Doe';

// ❌ Bad
const firstName = 'John',
  lastName = 'Doe';
```

### 3. 미사용 변수

- 사용하지 않는 변수는 경고가 발생합니다.

```typescript
// ❌ Bad
const unusedVariable = 10;
```

### 4. 동등 비교

- 엄격한 비교 연산자(===, !==)만 사용합니다.

```typescript
// ✅ Good
if (value === 10) {
}
if (str !== '') {
}

// ❌ Bad
if (value == 10) {
}
if (str != '') {
}
```

## 라이선스

ISC
