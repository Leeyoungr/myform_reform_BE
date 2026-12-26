const calls: string[] = [];
const step = (name: string, value?: unknown) =>
  jest.fn(async () => {
    calls.push(name);
    return value;
  });

const reformRepository = {
  checkRequestOwner: jest.fn(),
  selectReformRequestUser: jest.fn(async () => ({ user_id: 'u1' })),
  deleteRequestPhotos: step('사진 삭제'),
  deleteRequestWishList: step('찜 삭제'),
  deleteRequest: step('요청서 삭제')
};
const profileRepository = {
  getCategory: jest.fn(async () => ({ category_id: 'c1' })),
  checkItemOwner: jest.fn(async () => true),
  addItem: step('상품 저장', { item_id: 'i1' }),
  addOption: step('옵션 저장'),
  addReform: step('제안서 저장', { reform_proposal_id: 'p1' }),
  updateItem: step('상품 수정'),
  deleteItemPhotos: step('사진 삭제'),
  createItemPhotos: step('사진 저장')
};
const enqueueSearchSync = jest.fn(async (job: any) => {
  calls.push(`등록 ${job.action} ${job.type}_${job.id}`);
});

jest.mock('uuid', () => ({ v4: () => 'test-uuid' }));
jest.mock('../../src/worker/search.queue', () => ({ enqueueSearchSync }));
jest.mock('../../src/config/prisma.config', () => ({
  __esModule: true,
  default: {},
  prisma: {},
  runInTransaction: async (fn: () => Promise<unknown>) => {
    const result = await fn();
    calls.push('커밋');
    return result;
  }
}));
jest.mock('../../src/routes/reform/reform.repository', () => ({
  ReformRepository: jest.fn(() => reformRepository)
}));
jest.mock('../../src/routes/profile/profile.repository', () => ({
  ProfileRepository: jest.fn(() => profileRepository)
}));

import { ProfileService } from '../../src/routes/profile/profile.service';
import { ReformService } from '../../src/routes/reform/reform.service';

const requestId = '11111111-1111-1111-1111-111111111111';
const option = [{ title: '색상', sortOrder: 1, content: [] }];

beforeEach(() => {
  calls.length = 0;
  enqueueSearchSync.mockClear();
});

describe('쓰기 뒤 색인 작업 등록', () => {
  test('요청서 삭제: 커밋 후 등록', async () => {
    reformRepository.checkRequestOwner.mockResolvedValue(true);
    await new ReformService().deleteRequest(requestId, 'u1');
    expect(calls).toEqual([
      '사진 삭제',
      '찜 삭제',
      '요청서 삭제',
      '커밋',
      `등록 DELETE REQUEST_${requestId}`
    ]);
  });

  test('남의 요청서: 삭제도 등록도 안 함', async () => {
    reformRepository.checkRequestOwner.mockResolvedValue(false);
    await expect(
      new ReformService().deleteRequest(requestId, 'u2')
    ).rejects.toMatchObject({
      description: '본인의 요청서만 삭제할 수 있습니다.'
    });
    expect(calls).toEqual([]);
  });

  test('상품 등록: 옵션까지 커밋 후 등록', async () => {
    const dto = { toDto: () => ({ option }) } as any;
    await new ProfileService().addProduct('ITEM', dto);
    expect(calls).toEqual([
      '상품 저장',
      '옵션 저장',
      '커밋',
      '등록 UPSERT ITEM_i1'
    ]);
  });

  test('옵션 저장 실패: 커밋도 등록도 안 함', async () => {
    profileRepository.addOption.mockRejectedValueOnce(new Error('옵션 오류'));
    const dto = { toDto: () => ({ option }) } as any;
    await expect(
      new ProfileService().addProduct('ITEM', dto)
    ).rejects.toMatchObject({ description: '옵션 오류' });
    expect(calls).toEqual(['상품 저장']);
  });

  test('제안서 등록: 저장 후 등록', async () => {
    const dto = { toDto: () => ({}) } as any;
    await new ProfileService().addProduct('REFORM', dto);
    expect(calls).toEqual(['제안서 저장', '등록 UPSERT PROPOSAL_p1']);
  });

  test('상품 수정: 사진까지 커밋 후 등록', async () => {
    const dto = {
      toUpdateData: () => ({ itemId: 'i1', ownerId: 'o1', images: ['a'] })
    } as any;
    await new ProfileService().updateItem(dto);
    expect(calls).toEqual([
      '상품 수정',
      '사진 삭제',
      '사진 저장',
      '커밋',
      '등록 UPSERT ITEM_i1'
    ]);
  });
});
