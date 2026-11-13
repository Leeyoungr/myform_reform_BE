/**
 * 로컬 측정용 액세스 토큰 발급
 *
 * SMS·카카오 로그인 없이 인증이 필요한 API를 부를 수 있게, 로컬 JWT_SECRET으로 토큰을 서명합니다.
 * 페이로드는 auth.service.ts의 로그인과 같은 형태입니다: { id, role, auth_status(리폼러만) }.
 * auth_status는 DB의 owner.status를 그대로 넣어, 승인되지 않은 리폼러로 권한 거절도 확인할 수 있습니다.
 *
 *   npm run token                                   # 시드 기본 계정(user01, reformer01) 토큰을 JSON으로 출력
 *   npm run token -- --role reformer                # 리폼러만
 *   npm run token -- --role reformer --email reformer23@seed.local   # 승인 대기 리폼러
 *   npm run token -- --expires 2h --out .tokens.json
 *
 * 측정 스크립트에서는 issueAccountToken()을 가져다 씁니다.
 */
import { writeFileSync } from 'fs';
import { pathToFileURL } from 'url';
import { parseArgs } from 'util';
import dotenv from 'dotenv';
import jwt from 'jsonwebtoken';
import { PrismaClient } from '@prisma/client';

dotenv.config({ quiet: true });

export type TokenRole = 'user' | 'reformer';

export const DEFAULT_ACCOUNTS: Record<TokenRole, string> = {
  user: 'user01@seed.local',
  reformer: 'reformer01@seed.local'
};

export interface IssuedToken {
  role: TokenRole;
  id: string;
  email: string;
  auth_status?: string;
  token: string;
}

function secret(): string {
  const value = process.env.JWT_SECRET;
  if (!value) throw new Error('.env에 JWT_SECRET이 없습니다.');
  return value;
}

/** 이메일로 시드 계정을 찾아 로그인과 같은 페이로드로 서명합니다. */
export async function issueAccountToken(
  prisma: PrismaClient,
  role: TokenRole,
  email = DEFAULT_ACCOUNTS[role],
  expiresIn: string = '7d'
): Promise<IssuedToken> {
  if (role === 'user') {
    const user = await prisma.user.findUnique({ where: { email }, select: { user_id: true } });
    if (!user) throw new Error(`사용자를 찾을 수 없습니다: ${email} (npm run db:seed를 먼저 실행하세요)`);
    const token = jwt.sign({ id: user.user_id, role }, secret(), { expiresIn } as jwt.SignOptions);
    return { role, id: user.user_id, email, token };
  }

  const owner = await prisma.owner.findUnique({ where: { email }, select: { owner_id: true, status: true } });
  if (!owner) throw new Error(`리폼러를 찾을 수 없습니다: ${email} (npm run db:seed를 먼저 실행하세요)`);
  const token = jwt.sign({ id: owner.owner_id, role, auth_status: owner.status }, secret(), {
    expiresIn
  } as jwt.SignOptions);
  return { role, id: owner.owner_id, email, auth_status: owner.status, token };
}

async function main() {
  const { values } = parseArgs({
    options: {
      role: { type: 'string' },
      email: { type: 'string' },
      expires: { type: 'string', default: '7d' },
      out: { type: 'string' }
    }
  });

  const role = values.role as TokenRole | undefined;
  if (role && role !== 'user' && role !== 'reformer') {
    throw new Error(`--role은 user 또는 reformer입니다: ${role}`);
  }
  if (values.email && !role) {
    throw new Error('--email을 쓸 때는 --role도 지정하세요.');
  }

  const prisma = new PrismaClient();
  try {
    const roles: TokenRole[] = role ? [role] : ['user', 'reformer'];
    const result: Record<string, IssuedToken | string> = { expiresIn: values.expires! };
    for (const r of roles) {
      result[r] = await issueAccountToken(prisma, r, values.email ?? DEFAULT_ACCOUNTS[r], values.expires);
    }
    const json = JSON.stringify(result, null, 2);
    if (values.out) {
      writeFileSync(values.out, json + '\n');
      console.error(`토큰을 ${values.out}에 저장했습니다.`);
    } else {
      console.log(json);
    }
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
