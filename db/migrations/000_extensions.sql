-- 초기 스키마(001)가 기본값으로 쓰는 함수를 먼저 준비합니다.
-- PostgreSQL은 CREATE TABLE 시점에 DEFAULT 식의 함수를 확인하므로, 없으면 001이 실패합니다.

-- uuid_generate_v4(): 대부분의 기본키
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- uuid_generate_v7(): chat_message.message_id, chat_room.chat_room_id
-- uuid-ossp에는 없는 함수입니다. 원래 서버는 pg_uuidv7 같은 확장을 썼을 것으로 보이며,
-- 공식 postgres 이미지에는 없어 같은 이름의 함수를 직접 정의합니다 (RFC 9562 UUIDv7).
-- 앞 48비트는 밀리초 단위 Unix 시각, 나머지는 gen_random_uuid()의 난수와 variant 비트를 씁니다.
CREATE OR REPLACE FUNCTION uuid_generate_v7() RETURNS uuid
LANGUAGE plpgsql VOLATILE PARALLEL SAFE AS $$
DECLARE
  unix_ms bigint := floor(extract(epoch FROM clock_timestamp()) * 1000);
  bytes   bytea  := uuid_send(gen_random_uuid());
BEGIN
  bytes := overlay(bytes PLACING substring(int8send(unix_ms) FROM 3) FROM 1 FOR 6);
  bytes := set_byte(bytes, 6, (get_byte(bytes, 6) & 15) | 112); -- version 7
  RETURN encode(bytes, 'hex')::uuid;
END
$$;
