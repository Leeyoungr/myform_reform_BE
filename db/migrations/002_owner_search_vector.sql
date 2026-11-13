-- 리폼러 키워드 검색(reformer.model.ts)이 쓰는 owner.search_vector를 채웁니다.
--
-- 저장소에는 이 컬럼을 갱신하는 코드나 트리거가 없어서, 원래 서버에서는 DB에 직접 정의했던 것으로 보입니다.
-- 원래 정의를 확인할 수 없으므로, 검색 화면이 보여주는 닉네임·소개·키워드로 만드는 생성 컬럼으로 재구성합니다.
-- 검색 쿼리가 to_tsquery('simple', ...)를 쓰므로 같은 'simple' 설정으로 만듭니다.

-- 생성 컬럼 식은 IMMUTABLE 함수만 쓸 수 있는데 array_to_string은 STABLE이라, text[] 전용으로 감쌉니다.
CREATE OR REPLACE FUNCTION immutable_array_to_string(text[], text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT array_to_string($1, $2) $$;

DROP INDEX IF EXISTS "owner_search_idx";
ALTER TABLE "owner" DROP COLUMN IF EXISTS "search_vector";

ALTER TABLE "owner" ADD COLUMN "search_vector" tsvector
  GENERATED ALWAYS AS (
    to_tsvector(
      'simple'::regconfig,
      coalesce("nickname", '') || ' ' ||
      coalesce("bio", '') || ' ' ||
      coalesce(immutable_array_to_string("keywords", ' '), '')
    )
  ) STORED;

CREATE INDEX "owner_search_idx" ON "owner" USING GIN ("search_vector");
