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

export class ReformInputError extends BasicError {
  constructor(des: string) {
    super(400, 'err-reform-input', '입력값이 올바르지 않습니다', des);
  }
}

export class ReformInvalidIdError extends BasicError {
  constructor() {
    super(400, 'err-reform-invalid-id', '잘못된 요청입니다', '올바르지 않은 ID 형식입니다.');
  }
}

export class ReformForbiddenError extends BasicError {
  constructor(des: string) {
    super(403, 'err-reform-forbidden', '권한이 없습니다', des);
  }
}

export class ReformNotFoundError extends BasicError {
  constructor(des: string) {
    super(404, 'err-reform-not-found', '리폼 글을 찾을 수 없습니다', des);
  }
}
