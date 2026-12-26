const send = jest.fn();

jest.mock('uuid', () => ({ v4: () => 'test-uuid' }));
jest.mock('@aws-sdk/client-s3', () => ({
  S3Client: jest.fn(() => ({ send })),
  PutObjectCommand: jest.fn((input) => ({ put: input })),
  DeleteObjectCommand: jest.fn((input) => ({ delete: input }))
}));

import { S3 } from '../../src/config/s3';

const file = (originalname: string, mimetype: string) =>
  ({ originalname, mimetype, buffer: Buffer.from('a') }) as Express.Multer.File;

beforeEach(() => {
  process.env.S3_NAME = 'test-bucket';
  send.mockReset().mockResolvedValue({});
});

describe('S3 업로드', () => {
  test('이미지를 저장하고 주소 반환', async () => {
    const url = await new S3().uploadToS3(file('사진.PNG', 'image/png'));
    expect(url).toMatch(/^https:\/\/test-bucket\.s3\..+\/test-uuid\.png$/);
    expect(send).toHaveBeenCalledWith({
      put: expect.objectContaining({
        Bucket: 'test-bucket',
        Key: 'test-uuid.png',
        ContentType: 'image/png'
      })
    });
  });

  test('이미지가 아니면 거절', async () => {
    await expect(
      new S3().uploadToS3(file('a.txt', 'text/plain'))
    ).rejects.toMatchObject({ description: '지원되지 않는 파일 형식입니다.' });
    expect(send).not.toHaveBeenCalled();
  });

  test('저장에 실패하면 주소를 주지 않고 오류', async () => {
    send.mockRejectedValue(new Error('AccessDenied'));
    await expect(
      new S3().uploadToS3(file('a.png', 'image/png'))
    ).rejects.toMatchObject({
      description: '사진을 올리는 중 오류가 발생했습니다'
    });
  });
});

test('S3 삭제: 주소에서 파일 이름만 사용', async () => {
  const url = 'https://test-bucket.s3.ap-northeast-2.amazonaws.com/a.png';
  expect(await new S3().deleteFromS3(url)).toBe(true);
  expect(send).toHaveBeenCalledWith({
    delete: { Bucket: 'test-bucket', Key: 'a.png' }
  });
});
