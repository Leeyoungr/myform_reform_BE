# 로컬 실행·측정 환경

원래 개발 서버(SSH 터널)에 붙던 PostgreSQL·Redis·Elasticsearch를 로컬 Docker로 띄우는 방법입니다.
변경 전(`v0-original`)과 변경 후 코드를 같은 환경에서 측정하는 데 씁니다.

이 환경에 들어가는 파일은 compose, 스크립트, 마이그레이션, 문서뿐이고 `src/`의 앱 로직은 바꾸지 않습니다.
그래야 `baseline` 브랜치에서 잰 값이 원본 코드의 값이 됩니다.

## 빠른 시작

```bash
npm ci
cp .env.example .env
npm run local:setup   # 인프라 → 마이그레이션 → 시드 → 인덱스 → 초기 색인 → DB·ES 문서 수 비교 (처음 약 1분)
npx tsx src/app.ts    # http://localhost:3001/docs
```

`local:setup`은 Redis·DB·검색 인덱스를 비우고 시드 데이터로 다시 채웁니다. 측정 전에 매번 돌리면 항상 같은 상태에서 시작합니다.

## 1. 인프라

```bash
cp .env.example .env
npm run local:up     # 이미지 빌드 → 기동 → healthcheck 통과까지 대기
npm run local:down   # 중지 (볼륨은 유지)
```

| 서비스        | 이미지                                   | 호스트 포트 | 비고                                     |
| ------------- | ---------------------------------------- | ----------- | ---------------------------------------- |
| Elasticsearch | `elasticsearch:8.19.25` + `analysis-nori` | 9200 (TLS)  | 단일 노드, 힙 512MB, 컨테이너 한도 1.5GB |
| PostgreSQL    | `postgres:17-alpine`                     | 54312       |                                          |
| Redis         | `redis:7.4-alpine`                       | 6379        | `requirepass`, `noeviction`              |

정해 둔 값과 이유:

- **ES 8.19**: 4단계에서 쓰는 Synonyms API가 8.10부터 있습니다. 변경 전·후를 모두 이 버전으로 재므로 원래 8.9와 달라도 비교에는 문제가 없습니다.
- **TLS 인증서**: `es-certs` 컨테이너가 처음 한 번 `elasticsearch-certutil`로 CA와 노드 인증서를 만들어 `./certs`에 둡니다. `src/config/elasticsearch.ts`가 읽는 `certs/ca/ca.crt`가 이 파일이라 코드를 고칠 필요가 없습니다. 컨테이너를 다시 만들어도 인증서가 그대로라 `docker cp`로 다시 복사할 일이 없습니다. `certs/`는 `.gitignore`에 들어 있습니다.
- **PostgreSQL 54312 포트**: 5432는 다른 로컬 DB와 겹치기 쉬워서, 원래 `tunnel.sh`가 쓰던 포트를 씁니다.
- **Redis 6379 포트**: API·Queue·검색 워커가 모두 `src/config/redis.options.ts`의 `REDIS_HOST`·`REDIS_PORT`로 접속합니다.
- **Redis `noeviction`**: BullMQ가 요구하는 정책입니다. M4 측정(`maxmemory`로 쓰기만 거부)도 이 정책을 전제로 합니다.
- **ES 디스크 임계치 끔**: 노트북 디스크가 90% 넘게 차 있으면 ES가 샤드 배치를 막아서 로컬에서는 끕니다.
- **Kibana는 넣지 않았습니다**: 메모리를 많이 쓰고, 측정과 확인은 `curl`과 스크립트로 충분합니다.

확인:

```bash
curl --cacert certs/ca/ca.crt -u "elastic:$ELASTIC_PASSWORD" https://localhost:9200/_cat/plugins?v
# es01 analysis-nori 8.19.25
```

## 2. 환경 변수와 스키마

```bash
cp .env.example .env     # 1단계에서 했다면 생략
npm run db:migrate       # db/migrations/*.sql 중 아직 적용하지 않은 것만 실행
npm run db:reset         # 스키마를 지우고 처음부터 다시 적용 (로컬 데이터 삭제)
npx prisma generate && npx tsoa spec-and-routes
npx tsx src/app.ts       # http://localhost:3001/docs, API는 /myform_reform/api/v1/...
```

### 환경 변수

`.env.example`을 복사하면 그대로 뜹니다. 값은 모두 로컬 전용 더미입니다.

- 앱 필수: `DATABASE_URL`, `REDIS_HOST`·`REDIS_PORT`·`REDIS_PASSWORD`, `ELASTIC_NODE`·`ELASTIC_PASSWORD`, `JWT_SECRET`, `PORT`, `CORS_ALLOWED_ORIGINS`
- 외부 서비스(Kakao, Solapi, PortOne, AWS)는 더미 값입니다. 측정에 쓰는 API(상품·요청서·제안서 등록·수정·삭제, 검색, 장바구니)는 JSON 본문으로 이미지 URL을 받고 외부 서비스를 부르지 않습니다. `reform.service.ts`가 `S3` 객체를 만들기는 하지만 이 경로에서 호출하지는 않습니다.
- 로그인(카카오·SMS), 이미지 업로드, 결제는 로컬에서 동작하지 않습니다. 인증이 필요한 API는 `scripts/issue-token.ts`로 만든 토큰을 씁니다 (4절).

### 스키마는 SQL 파일로 관리합니다

`prisma db push` 대신 `db/migrations/*.sql`을 순서대로 적용합니다.
`npm run dev:prisma`는 `db pull`이라 DB 기준으로 `schema.prisma`를 덮어쓰므로 쓰지 않습니다.

| 파일                          | 내용                                                                   |
| ----------------------------- | ---------------------------------------------------------------------- |
| `000_extensions.sql`          | `uuid-ossp`, `uuid_generate_v7()` 함수                                 |
| `001_init.sql`                | `prisma migrate diff --from-empty`로 `schema.prisma`에서 만든 초기 스키마 |
| `002_owner_search_vector.sql` | `owner.search_vector`를 닉네임·소개·키워드로 만드는 생성 컬럼           |
| `003_updated_at_triggers.sql` | 상품·제안서·요청서를 고칠 때 `updated_at`을 갱신하는 트리거. 기존 행은 바꾸지 않음 |

적용 기록은 `meta.schema_migrations`에 남습니다. `public` 밖에 두어 `prisma db pull`이 끌어오지 않게 했습니다.

`003`을 되돌리려면 다음을 실행합니다. 데이터는 바뀌지 않습니다.

```sql
DROP TRIGGER trg_item_updated_at ON item;
DROP TRIGGER trg_reform_request_updated_at ON reform_request;
DROP TRIGGER trg_reform_proposal_updated_at ON reform_proposal;
DROP FUNCTION set_updated_at();
DELETE FROM meta.schema_migrations WHERE filename = '003_updated_at_triggers.sql';
```

원본 DB에 접근할 수 없어 재구성한 부분:

- **`uuid_generate_v7()`**: `chat_message`, `chat_room`의 기본키 기본값인데 `uuid-ossp`에는 없는 함수입니다. PostgreSQL은 `CREATE TABLE` 때 기본값 함수를 확인하므로 없으면 스키마 생성이 실패합니다. 같은 이름으로 UUIDv7을 만드는 함수를 정의했습니다.
- **`owner.search_vector`**: 저장소 어디에도 갱신 정의가 없습니다. 리폼러 검색이 `to_tsquery('simple', ...)`를 쓰므로 `to_tsvector('simple', 닉네임 || 소개 || 키워드)` 생성 컬럼으로 만들었습니다. 원래 어떤 컬럼이 들어갔는지는 확인할 수 없습니다.

## 3. 시드 데이터

```bash
npm run db:seed   # public 스키마를 비우고 다시 채움. DATABASE_URL이 localhost가 아니면 실행하지 않습니다.
```

원래 데이터를 쓸 수 없어 `scripts/seed.ts`로 만듭니다.

| 대상                     | 건수 | 비고                                                           |
| ------------------------ | ---- | -------------------------------------------------------------- |
| 카테고리                 | 11   | 의류(상의·하의·아우터·원피스), 잡화(모자·가방·소품), 홈·리빙 |
| 리폼러                   | 24   | 22명 승인, 1명 대기, 1명 거절                                  |
| 사용자                   | 60   |                                                                |
| 상품                     | 300  | 약 70%는 사이즈 옵션, 그중 절반은 마킹 옵션도 있음. 나머지는 옵션 없음 |
| 제안서                   | 200  |                                                                |
| 요청서                   | 300  |                                                                |

**같은 데이터가 나오게 한 방법**

- 난수 시드(`SEED = 20261113`)를 고정하고, 문서마다 난수 흐름을 따로 씁니다. 한 테이블의 건수를 바꿔도 다른 문서의 내용은 그대로입니다.
- 기본키를 DB의 `uuid_generate_v4()`에 맡기면 다시 돌릴 때마다 ID가 바뀝니다. 평가셋 정답이 문서 ID이므로 `SHA-256(시드:종류:번호)`로 ID를 만듭니다.
- `created_at`도 고정합니다. 검색 정렬의 두 번째 기준이 작성일이라, 실행 시각이 들어가면 순위가 달라질 수 있습니다.
- 마지막에 출력하는 `fingerprint`는 DB에서 다시 읽은 상품·제안서·요청서의 ID·제목·본문·작성일의 해시입니다. 값이 같으면 같은 데이터입니다. 현재 값: `f32981909fbf0f71`

**검색 평가를 위해 섞은 표현**

- 팀: KBO 10개, K리그 5개, 해외축구 10개. 정식 이름(`LG 트윈스`), 약칭(`LG`), 별칭(`엘지`, `스퍼스`, `아스날`, `바르사`)을 섞어 씁니다.
- 동의어·은어: `유니폼`·`저지`·`져지`, `레플리카`·`레플`, `어센틱`·`오센틱`, `트레이닝복`·`츄리닝`, `바람막이`·`윈드브레이커`, `야구모자`·`볼캡`
- 복합어와 띄어쓰기: `크롭유니폼`과 `유니폼 크롭`, `사이즈수선`과 `사이즈 수선`, `레플원피스`와 `레플리카 원피스`
- 조사·어미: 본문은 `유니폼을 크롭 기장으로 잘라 리폼했어요`, `레플이 있는데 원피스로 만들고 싶어요`처럼 조사를 받침에 맞춰 붙입니다.
- 선수 이름 마킹(`손흥민`, `김도영` 등)과 스포츠와 무관한 일반 리폼 글(약 12%)도 섞어, 정밀도가 떨어지는지 볼 수 있게 했습니다.
- 사람 정보는 가명입니다 (`user01@seed.local`, `010-8000-0001` 등).

## 4. 테스트 토큰

```bash
npm run token                                   # user01(사용자)·reformer01(승인 리폼러) 토큰을 JSON으로 출력
npm run token -- --role reformer --email reformer23@seed.local   # 승인 대기 리폼러
npm run token -- --expires 2h --out .tokens.json                 # 파일로 저장 (.gitignore에 포함)

curl -H "Authorization: Bearer <token>" http://localhost:3001/myform_reform/api/v1/cart
```

`scripts/issue-token.ts`가 로컬 `JWT_SECRET`으로 서명합니다. 페이로드는 로그인(`auth.service.ts`)과 같은 `{ id, role, auth_status }`이고, `auth_status`는 DB의 `owner.status`를 그대로 넣습니다. 측정 스크립트에서는 `issueAccountToken()`을 가져다 씁니다.

확인한 결과:

| 요청                                               | 토큰                 | 응답 |
| -------------------------------------------------- | -------------------- | ---- |
| `GET /cart`                                        | 없음                 | 401  |
| `GET /cart`                                        | user01               | 200  |
| `POST /profile/add/item`                           | reformer01 (승인)    | 200  |
| `PATCH /users/reformer/me/profile` (승인 리폼러 전용) | reformer23 (대기) | 403  |

인증 미들웨어는 요청마다 Redis에서 로그아웃 토큰을 조회합니다. 그래서 Redis가 멈추면 토큰이 있어도 인증이 필요한 API가 모두 실패합니다 (M4 방법 B).

## 5. 검색 인덱스와 초기 색인

```bash
npm run es:sync                          # 인덱스가 없으면 만들고, DB의 상품·제안서·요청서를 색인
npm run es:create-index -- --recreate    # 인덱스를 지우고 다시 만들 때 (문서도 삭제)
curl "http://localhost:3001/myform_reform/api/v1/search?type=ITEM&query=%EC%9C%A0%EB%8B%88%ED%8F%BC"
```

### DB와 색인 맞추기

- 글을 쓰면 커밋한 뒤 `search-sync-queue`에 작업을 넣습니다. 등록에 실패하면 로그만 남기고 API는 성공합니다.
- 서버가 5분마다 DB와 색인을 비교합니다. 바뀐 글은 다시 색인하고, DB에 없는 글은 색인에서 지우고, 실패한 작업은 다시 시도합니다.
- 비교 주기는 Redis에 저장됩니다. Redis에 다시 연결될 때마다, 그리고 5분마다 다시 등록하므로 Redis가 빈 상태로 다시 켜져도 서버를 재시작할 필요가 없습니다.
- ES 복구 뒤 전부 반영되는 시간은 정해져 있지 않습니다. 재시도 간격이 점점 늘어나 멈춘 시간에 따라 달라집니다. 330초 중단에 10건을 썼을 때 47.4초였습니다 (30초마다 확인, 1회 측정).
- 기다리지 않고 비교하려면 서버를 켠 채로 `npm run es:reconcile`을 실행합니다.
- `es:sync`는 전체를 다시 색인하고 DB에 없는 문서를 지웁니다.

### 테스트

```bash
npm test                   # DB·Redis·ES 없이 실행
npm run test:integration   # local:setup 뒤, API 서버를 끄고 실행
```

### 인덱스 정의와 무중단 재색인

- 정의는 `src/search/indexDefinition.ts`에 있습니다. 실제 인덱스는 `search_integration_v1`, `v2`처럼 번호가 붙고, 코드는 별칭 `search_integration`으로 읽고 씁니다.
- 사용자 사전과 동의어를 고른 기준은 [`docs/search-dictionary.md`](search-dictionary.md), 전후 수치는 [`docs/search-quality.md`](search-quality.md)에 있습니다.

```bash
npm run es:reindex                                      # 새 인덱스를 채운 뒤 별칭 전환
npm run es:reindex -- --rollback search_integration_v1  # 이전 인덱스로 되돌리기
npm run es:reindex -- --delete search_integration_v1    # 이전 인덱스 삭제
npm run es:synonyms                                     # 동의어만 반영
```

- 색인에 실패하거나 문서 수가 다르면 새 인덱스를 지우고 별칭은 그대로 둡니다.
- 재색인하는 동안 바뀐 글은 이전 인덱스에만 들어가므로, 전환한 뒤 비교 작업으로 다시 색인합니다. 서버가 켜져 있어야 처리됩니다. 그 사이 몇 초 동안은 바뀌기 전 내용이 검색될 수 있습니다.
- 별칭을 쓰기 전에 만든 인덱스가 있으면 `es:sync`는 멈추고 `es:reindex`를 안내합니다. 이때 이전 인덱스는 이름이 별칭과 같아서 전환할 때 지워지고, `--rollback`으로 되돌릴 수 없습니다.

### 변경 전 기준 정의

변경 전 수치는 `db/es/search_integration.baseline.json`으로 만든 인덱스에서 쟀습니다. 다시 재려면 이 정의로 인덱스를 만듭니다.

```bash
npm run es:create-index -- --recreate --file db/es/search_integration.baseline.json
npm run es:sync
```

### 인덱스를 먼저 만들어야 하는 이유

원래 저장소에는 인덱스를 만드는 코드가 없었습니다. 워커와 `migration.service.ts`는 `search_integration`에 바로 씁니다. 인덱스가 없는 채로 `es:sync`를 돌리면 ES가 동적 매핑으로 만들고, 이때 `id`·`type`이 text 필드가 됩니다. 검색 API의 쿼리를 동적 매핑 인덱스에 그대로 보내 보면 다음과 같습니다.

- `sort: [{ id: 'asc' }]` → 400 오류 (`Fielddata is disabled on [id]`)
- `filter: [{ term: { type: 'ITEM' } }]` → 0건 (text 필드라 `item`으로 소문자화되어 저장됨)

그러니 원래 서버의 인덱스에는 명시적 매핑이 있었을 것입니다. 그 매핑은 확인할 수 없어서 아래처럼 재구성했습니다.

### 변경 전 기준 매핑 (`db/es/search_integration.baseline.json`)

| 필드               | 타입    | 근거                                                                     |
| ------------------ | ------- | ------------------------------------------------------------------------ |
| `id`, `type`       | keyword | 검색 API의 `term` 필터와 `id` 정렬이 동작하려면 keyword여야 함           |
| `createdAt`        | date    | 정렬 기준                                                                |
| `title`, `content` | text, 내장 `nori` 분석기 | 포트폴리오의 'Nori 형태소 분석기를 적용했습니다'         |
| 나머지             | 동적 매핑 | 검색·정렬에 쓰지 않고 `_source`로만 돌려줌                             |

- 샤드 1개, 레플리카 0개(단일 노드라 green). 점수(BM25)가 샤드별로 계산되므로 샤드 수도 고정합니다.
- **내장 `nori` 분석기**는 `nori_tokenizer`(`decompound_mode: discard`) + `nori_part_of_speech`(조사·어미 제거) + `nori_readingform` + `lowercase`입니다. 그래서 변경 전 기준에서도 조사는 이미 빠집니다. 4단계 개선은 사용자 사전, 복합어 분해 모드, 동의어가 중심이 됩니다.
- 3-6(매핑 코드화)에서 커스텀 분석기를 만들 때 이 필터 구성을 그대로 따르면 M1 '3단계 후' 값이 변경 전과 같아야 합니다.
- **한계**: 원래 인덱스가 정말 내장 `nori`를 썼는지, 커스텀 분석기였는지는 알 수 없습니다. 포트폴리오에는 '로컬에서 재구성한 기준 인덱스'라고 밝히세요. 분석기에 따른 차이를 보고 싶으면 `npm run es:create-index -- --recreate --file db/es/search_integration.baseline.json --analyzer standard`로 바꿔 같은 평가셋을 돌릴 수 있습니다.

### 확인한 결과

- 시드 직후: DB 800건 = ES 800건 (상품 300, 제안서 200, 요청서 300)
- `GET /search?type=ITEM&query=유니폼` → 55건, 첫 페이지 15건, `nextCursor`로 받은 둘째 페이지 15건과 겹침 없음
