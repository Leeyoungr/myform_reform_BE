import { BasicError } from '../middleware/error.js';

export type SearchCursor = [number, number, string];

export class InvalidCursorError extends BasicError {
  constructor() {
    super(400, 'ERR-CURSOR', '잘못된 요청입니다', '올바르지 않은 커서입니다.');
  }
}

export const CursorUtil = {
  // 검색 커서 ([숫자, 숫자, 문자열]이 아니면 400)
  decodeSearch: (cursor?: string): SearchCursor | undefined => {
    if (cursor === undefined) return undefined;
    const value = CursorUtil.decode(cursor);
    if (
      Array.isArray(value) &&
      value.length === 3 &&
      Number.isFinite(value[0]) &&
      Number.isFinite(value[1]) &&
      typeof value[2] === 'string'
    )
      return value as SearchCursor;
    throw new InvalidCursorError();
  },
  decode: <T = unknown>(cursor?: string): T | undefined => {
    if (!cursor) return undefined;
    try {
      return JSON.parse(Buffer.from(cursor, 'base64').toString('utf8')) as T;
    } catch {
      return undefined;
    }
  },
  encode: <T = unknown>(value: T): string => {
    try {
      return Buffer.from(JSON.stringify(value)).toString('base64');
    } catch {
      return '';
    }
  }
};
