import { BasicError } from '../../middleware/error.js';

export class ReformError extends BasicError {
  constructor(des: string) {
    super(500, 'err-reform', '리폼라우터 서버 오류가 발생했습니다', des);
  }
}

export class ReformDBError extends BasicError {
  constructor(des: string) {
    super(500, 'err-DB', '리폼라우터 서버 오류가 발생했습니다', des);
  }
}

export class ReformNotFoundError extends BasicError {
  constructor(des: string) {
    super(404, 'err-reform-not-found', '리폼 글을 찾을 수 없습니다', des);
  }
}
