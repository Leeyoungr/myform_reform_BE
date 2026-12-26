import { Request, Response, NextFunction } from 'express';
import { Prisma } from '@prisma/client';
import { ValidateError } from 'tsoa';

const SERVER_ERROR = '서버 오류가 발생했습니다.';

// Prisma, SQL, 파일 경로
const INTERNAL_INFO =
  /prisma|pris\.ly|raw query failed|database server|node_modules|file:\/\/|\.[cm]?[jt]sx?:\d+/i;

const hasInternalInfo = (value: unknown): boolean =>
  INTERNAL_INFO.test(
    typeof value === 'string' ? value : (JSON.stringify(value) ?? '')
  );

export const errorHandler = (
  err: Error,
  req: Request,
  res: Response,
  next: NextFunction
) => {
  if (res.headersSent) {
    next(err);
    return;
  }

  //커스텀 에러 처리
  if (err instanceof BasicError) {
    const hideReason = hasInternalInfo(err.message);
    const hideData = hasInternalInfo(err.description);
    if (hideReason || hideData) console.error(err);

    res.status(err.status).json({
      resultType: 'FAIL',
      error: {
        errorCode: err.code,
        reason: hideReason ? SERVER_ERROR : err.message,
        data: hideData ? SERVER_ERROR : err.description
      },
      success: null
    });

    return;
  }

  //tsoa validation 에러 처리
  if (err instanceof ValidateError) {
    res.status(err.status).json({
      resultType: 'FAIL',
      error: {
        errorCode: err.status,
        reason: err.message,
        data: err.fields
      },
      success: null
    });

    return;
  }

  //요청 본문 파싱 에러 처리 (깨진 JSON 등)
  const { status, expose } = err as Error & {
    status?: number;
    expose?: boolean;
  };
  if (expose && status && status >= 400 && status < 500) {
    res.status(status).json({
      resultType: 'FAIL',
      error: {
        errorCode: `ERR-${status}`,
        reason: '요청 형식이 올바르지 않습니다.',
        data: null
      },
      success: null
    });
    return;
  }

  //잘못된 UUID (서비스에서 처리하지 않은 경우)
  if (
    err instanceof Prisma.PrismaClientKnownRequestError &&
    err.code === 'P2023'
  ) {
    res.status(400).json({
      resultType: 'FAIL',
      error: {
        errorCode: 'DB-P2023',
        reason: '잘못된 요청입니다',
        data: '올바르지 않은 ID 형식입니다.'
      },
      success: null
    });
    return;
  }

  //기본 에러 처리 (500), 원인은 로그에만
  console.error(err);
  res.status(500).json({
    resultType: 'FAIL',
    error: {
      errorCode: 'ERR-0',
      reason: SERVER_ERROR,
      data: null
    },
    success: null
  });
};

export class BasicError<T = string> extends Error {
  public status: number;
  public code: string;
  public description: T;

  constructor(
    status: number,
    code: string,
    message: string,
    description: T
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.description = description ?? ('No description: 에러 설명이 없습니다.' as T);
  }
  toJSON() {
    return {
      status: this.status,
      code: this.code,
      message: this.message,
      description: this.description
    };
  }
}

export const notFoundHandler = (req: Request, res: Response) => {
  res.status(404).json({
    resultType: 'FAIL',
    error: {
      errorCode: 'ERR-404',
      reason: 'Not Found',
      data: `Cannot ${req.method} ${req.path}`
    },
    success: null
  });
};

export class CustomExample extends BasicError {
  constructor(description: string) {
    super(400, 'errcode', 'err message', description);
  }
};

export class S3UploadError extends BasicError {
  constructor(des: string) {
    super(500, 'e-s3', '서버에 사진을 올리는중 오류가 발생했습니다.', des);
  }
};