import { esClient } from '../config/elasticsearch.js';
import { synonymRules } from './dictionary.js';
import {
  buildIndexDefinition,
  SEARCH_ALIAS,
  SYNONYMS_SET,
  type IndexDefinition
} from './indexDefinition.js';

const SLOW = { requestTimeout: 30_000 };
const VERSION = new RegExp(`^${SEARCH_ALIAS}_v(\\d+)$`);

// 별칭이 가리키는 인덱스
export async function getAliasTargets(): Promise<string[]> {
  if (!(await esClient.indices.existsAlias({ name: SEARCH_ALIAS }))) return [];
  return Object.keys(await esClient.indices.getAlias({ name: SEARCH_ALIAS }));
}

// 별칭 도입 전의 인덱스 (이름이 별칭과 같음)
export async function hasLegacyIndex(): Promise<boolean> {
  return (
    (await esClient.indices.exists({ index: SEARCH_ALIAS })) &&
    (await getAliasTargets()).length === 0
  );
}

// 동의어 교체 (재색인 없이 바로 적용)
export async function pushSynonyms(): Promise<number> {
  const rules = synonymRules();
  await esClient.synonyms.putSynonym(
    { id: SYNONYMS_SET, synonyms_set: rules },
    SLOW
  );
  return rules.length;
}

// 다음 번호의 인덱스 생성
export async function createSearchIndex(
  definition: IndexDefinition = buildIndexDefinition(),
  { withAlias = false } = {}
): Promise<string> {
  await pushSynonyms(); // 동의어가 있어야 인덱스 생성 가능

  const existing = await esClient.indices.get({ index: `${SEARCH_ALIAS}_v*` });
  const last = Object.keys(existing).map((name) =>
    Number(VERSION.exec(name)?.[1] ?? 0)
  );
  const index = `${SEARCH_ALIAS}_v${Math.max(0, ...last) + 1}`;
  await esClient.indices.create(
    {
      index,
      ...definition,
      ...(withAlias && { aliases: { [SEARCH_ALIAS]: {} } })
    },
    SLOW
  );
  return index;
}

// 인덱스가 없으면 생성 (es:sync용)
export async function ensureSearchIndex(): Promise<string | null> {
  if ((await getAliasTargets()).length > 0) return null;
  if (await hasLegacyIndex())
    throw new Error(
      `${SEARCH_ALIAS}이 별칭이 아닌 인덱스입니다. npm run es:reindex로 전환하세요.`
    );
  return createSearchIndex(undefined, { withAlias: true });
}

// 별칭 전환 (요청 한 번으로 처리해 검색이 끊기지 않음)
export async function switchAlias(index: string): Promise<string[]> {
  const previous = (await getAliasTargets()).filter((name) => name !== index);
  const legacy = await hasLegacyIndex();
  await esClient.indices.updateAliases(
    {
      actions: [
        ...previous.map((name) => ({
          remove: { index: name, alias: SEARCH_ALIAS }
        })),
        // 별칭과 이름이 같아 남겨 둘 수 없음
        ...(legacy ? [{ remove_index: { index: SEARCH_ALIAS } }] : []),
        { add: { index, alias: SEARCH_ALIAS } }
      ]
    },
    SLOW
  );
  return previous;
}

// 쓰지 않는 이전 인덱스 삭제
export async function deleteOldIndex(index: string): Promise<void> {
  if (!VERSION.test(index)) throw new Error(`검색 인덱스가 아님: ${index}`);
  if ((await getAliasTargets()).includes(index))
    throw new Error(`사용 중인 인덱스: ${index}`);
  await esClient.indices.delete({ index }, SLOW);
}
