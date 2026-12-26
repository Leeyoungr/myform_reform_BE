-- 검색 색인 대조용 수정 시각 갱신
-- Prisma와 같은 UTC 기준

CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now() AT TIME ZONE 'UTC';
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_item_updated_at
  BEFORE UPDATE ON "item"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_reform_request_updated_at
  BEFORE UPDATE ON "reform_request"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_reform_proposal_updated_at
  BEFORE UPDATE ON "reform_proposal"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
