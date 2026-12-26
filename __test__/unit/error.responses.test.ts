/** 상황별 상태 코드, 내부 정보 숨김 */
import express from 'express';
import type { AddressInfo } from 'net';
import { Prisma } from '@prisma/client';

const ID = '11111111-1111-1111-1111-111111111111';
const PRISMA_MESSAGE =
  '\nInvalid `prisma.reform_request.findFirst()` invocation in\n/Users/app/src/routes/reform/reform.repository.ts:355:42\n\nInconsistent column data: Error creating UUID';

const repository = {
  checkRequestOwner: jest.fn(),
  checkProposalOwner: jest.fn(),
  selectReformRequestUser: jest.fn(),
  selectDetailRequest: jest.fn(),
  selectDetailProposal: jest.fn(),
  deleteRequestPhotos: jest.fn(),
  deleteRequestWishList: jest.fn(),
  deleteRequest: jest.fn(),
  updateRequest: jest.fn()
};
const esSearch = jest.fn();
const findReformers = jest.fn();

jest.mock('uuid', () => ({ v4: () => 'test-uuid' }));
jest.mock('../../src/worker/search.queue', () => ({
  enqueueSearchSync: jest.fn()
}));
jest.mock('../../src/config/elasticsearch', () => ({
  esClient: { search: esSearch }
}));
jest.mock('../../src/config/prisma.config', () => ({
  __esModule: true,
  default: {},
  prisma: {},
  runInTransaction: (fn: () => Promise<unknown>) => fn()
}));
jest.mock('../../src/routes/reform/reform.repository', () => ({
  ReformRepository: jest.fn(() => repository)
}));
jest.mock('../../src/routes/reformer/reformer.model', () => ({
  ReformerModel: jest.fn(() => ({
    findByKeywordWithWeight: findReformers,
    countByKeyword: async () => 0
  }))
}));

import { errorHandler } from '../../src/middleware/error';
import { handleDbError } from '../../src/utils/dbErrorHandler';
import { ReformError } from '../../src/routes/reform/reform.error';
import { MarketError } from '../../src/routes/market/market.error';
import { ReformService } from '../../src/routes/reform/reform.service';
import { ReformerService } from '../../src/routes/reformer/reformer.service';
import { SearchService } from '../../src/routes/search/search.service';

const reform = new ReformService();
const encode = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString('base64');
const prismaError = (code: string) =>
  new Prisma.PrismaClientKnownRequestError(PRISMA_MESSAGE, {
    code,
    clientVersion: '6.18.0',
    meta: { cause: PRISMA_MESSAGE, table: 'public.item', column: 'item.secret' }
  });

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(console, 'error').mockImplementation();
  esSearch.mockResolvedValue({ hits: { hits: [], total: 0 } });
  findReformers.mockResolvedValue([]);
});

describe('요청서 삭제·상세의 상태 코드', () => {
  const notOwner = (exists: boolean) => {
    repository.checkRequestOwner.mockResolvedValue(false);
    repository.selectReformRequestUser.mockResolvedValue(
      exists ? { user_id: 'u1' } : null
    );
  };
  const remove = (id = ID) => reform.deleteRequest(id, 'u2');
  const modify = (requestId = ID) =>
    reform.modifyRequest({
      toUpdateData: () => ({ userId: 'u2', requestId })
    } as any);

  test.each([
    ['삭제', remove],
    ['수정', modify]
  ])('%s: 남의 글 403, 없는 글 404, 잘못된 ID 400', async (_name, run) => {
    notOwner(true);
    await expect(run()).rejects.toMatchObject({ status: 403 });
    notOwner(false);
    await expect(run()).rejects.toMatchObject({ status: 404 });
    await expect(run('abc')).rejects.toMatchObject({ status: 400 });
    expect(repository.deleteRequest).not.toHaveBeenCalled();
    expect(repository.updateRequest).not.toHaveBeenCalled();
  });

  test('본인 글은 삭제', async () => {
    repository.checkRequestOwner.mockResolvedValue(true);
    await remove();
    expect(repository.deleteRequest).toHaveBeenCalledWith(ID, 'u2');
  });

  test('삭제 중 DB 오류는 500', async () => {
    repository.checkRequestOwner.mockRejectedValue(prismaError('P1001'));
    await expect(remove()).rejects.toMatchObject({
      status: 500,
      description: '요청글 삭제 중 오류가 발생했습니다.'
    });
  });

  test('요청서·제안서 상세: 없는 글 404, 잘못된 ID 400', async () => {
    const empty = { images: [], body: null };
    repository.selectDetailRequest.mockResolvedValue(empty);
    repository.selectDetailProposal.mockResolvedValue(empty);
    for (const find of [
      (id: string) => reform.findDetailRequest(null, id),
      (id: string) => reform.findDetailProposal(null, id)
    ]) {
      await expect(find(ID)).rejects.toMatchObject({ status: 404 });
      await expect(find(`${ID}0`)).rejects.toMatchObject({ status: 400 });
    }
  });

  test('제안서 수정: 잘못된 ID 400', async () => {
    const dto = { toUpdateData: () => ({ ownerId: 'o1', proposalId: 'abc' }) };
    await expect(reform.modifyProposal(dto as any)).rejects.toMatchObject({
      status: 400
    });
  });
});

describe('검색 커서', () => {
  const bad: [string, string][] = [
    ['빈 값', ''],
    ['깨진 base64', '%%%'],
    ['JSON이 아님', Buffer.from('hello').toString('base64')],
    ['null', encode(null)],
    ['객체', encode({ 0: 1, 1: 2, 2: 'a', length: 3 })],
    ['짧은 배열', encode([1, 2])],
    ['긴 배열', encode([1, 2, 'a', 'b'])],
    ['숫자 대신 문자열', encode(['1', 2, 'a'])],
    ['숫자 대신 null', encode([1, null, 'a'])],
    ['문자열 대신 숫자', encode([1, 2, 3])]
  ];

  test.each(bad)('%s: 400, 검색 안 함', async (_name, cursor) => {
    await expect(
      new SearchService().search(
        'REQUEST',
        '가방',
        undefined,
        undefined,
        cursor
      )
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      new ReformerService().searchReformers({ keyword: '가방', cursor } as any)
    ).rejects.toMatchObject({ status: 400 });
    expect(esSearch).not.toHaveBeenCalled();
    expect(findReformers).not.toHaveBeenCalled();
  });

  test.each([1.5, 1e300])('날짜가 될 수 없는 숫자 %d: 400', async (date) => {
    const cursor = encode([1, date, 'a']);
    await expect(
      new SearchService().search(
        'REQUEST',
        '가방',
        undefined,
        undefined,
        cursor
      )
    ).rejects.toMatchObject({ status: 400 });
  });

  test('정상 커서는 다음 위치로 전달, 없으면 첫 페이지', async () => {
    const cursor = [1.5, 1700000000000, ID];
    const search = (value?: string) =>
      new SearchService().search(
        'REQUEST',
        '가방',
        undefined,
        undefined,
        value
      );
    await search(encode(cursor));
    expect(esSearch.mock.calls[0][0].search_after).toEqual(cursor);
    await search();
    expect(esSearch.mock.calls[1][0]).not.toHaveProperty('search_after');
  });
});

describe('오류 응답에 내부 정보 없음', () => {
  const LEAK =
    /prisma|invocation|\/Users\/|\.ts:\d|public\.item|item\.secret|SELECT|P1001/i;

  async function respond(error: unknown, init?: RequestInit) {
    const app = express();
    app.use(express.json());
    app.use(() => {
      throw error;
    });
    app.use(errorHandler);
    const server = app.listen(0);
    try {
      const { port } = server.address() as AddressInfo;
      const res = await fetch(`http://127.0.0.1:${port}/`, init);
      return { status: res.status, text: await res.text() };
    } finally {
      server.closeAllConnections();
      server.close();
    }
  }
  const fromDbHandler = (code: string) => {
    try {
      return handleDbError(prismaError(code));
    } catch (err) {
      return err;
    }
  };

  test.each<[string, () => unknown, number]>([
    ['처리 안 된 잘못된 ID', () => prismaError('P2023'), 400],
    ['처리 안 된 Prisma 오류', () => prismaError('P1001'), 500],
    [
      'Prisma 오류를 담은 오류',
      () => new ReformError(prismaError('P1001') as any),
      500
    ],
    [
      '오류를 담은 오류',
      () => new ReformError(new ReformError(PRISMA_MESSAGE) as any),
      500
    ],
    [
      '이유에 넣은 메시지',
      () => new MarketError(`조회 실패: ${PRISMA_MESSAGE}`, 'x'),
      500
    ],
    ['P2023', () => fromDbHandler('P2023'), 400],
    ['P2025', () => fromDbHandler('P2025'), 404],
    ['P2021', () => fromDbHandler('P2021'), 500],
    ['P2022', () => fromDbHandler('P2022'), 500],
    ['그 밖의 DB 오류', () => fromDbHandler('P2010'), 500],
    ['SQL이 든 오류', () => new Error('syntax error: SELECT * FROM x'), 500]
  ])('%s', async (_name, error, status) => {
    const res = await respond(error());
    expect(res.status).toBe(status);
    expect(res.text).not.toMatch(LEAK);
  });

  test('사용자에게 보일 이유는 그대로', async () => {
    const res = await respond(
      new ReformError('제목은 40자를 넘길 수 없습니다')
    );
    expect(res.text).toContain('제목은 40자를 넘길 수 없습니다');
  });

  test('깨진 JSON 본문은 400', async () => {
    const res = await respond(new Error('도달 안 함'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{'
    });
    expect(res.status).toBe(400);
  });
});
