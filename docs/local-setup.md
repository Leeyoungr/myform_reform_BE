# 로컬 실행·측정 환경

원래 개발 서버(SSH 터널)에 붙던 PostgreSQL·Redis·Elasticsearch를 로컬 Docker로 띄우는 방법입니다.
변경 전(`v0-original`)과 변경 후 코드를 같은 환경에서 측정하는 데 씁니다.

이 환경에 들어가는 파일은 compose, 스크립트, 마이그레이션, 문서뿐이고 `src/`의 앱 로직은 바꾸지 않습니다.
그래야 `baseline` 브랜치에서 잰 값이 원본 코드의 값이 됩니다.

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
- **Redis는 6379에서 바꾸면 안 됩니다**: `search.worker.ts`가 `redisClient.options`(node-redis 형식)를 BullMQ(ioredis)에 넘깁니다. ioredis는 이 안의 `url`을 읽지 않아 `REDIS_HOST`·`REDIS_PORT`와 관계없이 `127.0.0.1:6379`로 접속합니다. 5단계 '워커 Redis 연결 통일'에서 고칠 문제입니다.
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

`prisma db push` 대신 `db/migrations/*.sql`을 순서대로 적용합니다. 이후 3단계의 `updated_at` 트리거도 같은 방식으로 추가합니다.
`npm run dev:prisma`는 `db pull`이라 DB 기준으로 `schema.prisma`를 덮어쓰므로 쓰지 않습니다.

| 파일                          | 내용                                                                   |
| ----------------------------- | ---------------------------------------------------------------------- |
| `000_extensions.sql`          | `uuid-ossp`, `uuid_generate_v7()` 함수                                 |
| `001_init.sql`                | `prisma migrate diff --from-empty`로 `schema.prisma`에서 만든 초기 스키마 |
| `002_owner_search_vector.sql` | `owner.search_vector`를 닉네임·소개·키워드로 만드는 생성 컬럼           |

적용 기록은 `meta.schema_migrations`에 남습니다. `public` 밖에 두어 `prisma db pull`이 끌어오지 않게 했습니다.

원본 DB에 접근할 수 없어 재구성한 부분:

- **`uuid_generate_v7()`**: `chat_message`, `chat_room`의 기본키 기본값인데 `uuid-ossp`에는 없는 함수입니다. PostgreSQL은 `CREATE TABLE` 때 기본값 함수를 확인하므로 없으면 스키마 생성이 실패합니다. 같은 이름으로 UUIDv7을 만드는 함수를 정의했습니다.
- **`owner.search_vector`**: 저장소 어디에도 갱신 정의가 없습니다. 리폼러 검색이 `to_tsquery('simple', ...)`를 쓰므로 `to_tsvector('simple', 닉네임 || 소개 || 키워드)` 생성 컬럼으로 만들었습니다. 원래 어떤 컬럼이 들어갔는지는 확인할 수 없습니다.
