/**
 * 검색 인덱스를 만들고 별칭(search_integration)을 연결합니다. (로컬 전용)
 *
 *   npm run es:create-index                         # 없으면 만들고, 있으면 그대로 둠
 *   npm run es:create-index -- --recreate           # 지우고 다시 만듦 (문서도 삭제)
 *   npm run es:create-index -- --recreate --file db/es/search_integration.baseline.json   # 변경 전 정의
 *   npm run es:create-index -- --recreate --file <정의.json> --analyzer standard          # 분석기만 바꿔 비교 측정
 */
import { readFileSync } from 'fs';
import { parseArgs } from 'util';
import dotenv from 'dotenv';

dotenv.config({ quiet: true });

async function main() {
  const { values } = parseArgs({
    options: {
      file: { type: 'string' },
      recreate: { type: 'boolean', default: false },
      analyzer: { type: 'string' }
    }
  });
  if (values.analyzer && !values.file) throw new Error('--analyzer는 --file과 함께 씁니다.');

  // elasticsearch.ts는 import 시점에 .env와 인증서를 읽으므로 dotenv 다음에 불러옵니다.
  const { esClient } = await import('../src/config/elasticsearch.js');
  const { buildIndexDefinition, SEARCH_ALIAS } = await import('../src/search/indexDefinition.js');
  const { createSearchIndex, getAliasTargets, hasLegacyIndex } = await import('../src/search/indexManager.js');

  const definition = values.file ? JSON.parse(readFileSync(values.file, 'utf8')) : buildIndexDefinition();
  if (values.analyzer) {
    for (const field of ['title', 'content']) {
      definition.mappings.properties[field].analyzer = values.analyzer;
    }
    definition.mappings._meta = { ...definition.mappings._meta, analyzerOverride: values.analyzer };
  }

  const existing = (await hasLegacyIndex()) ? [SEARCH_ALIAS] : await getAliasTargets();
  if (existing.length && !values.recreate) {
    console.log(`${existing.join(', ')} 인덱스가 이미 있습니다. 다시 만들려면 --recreate를 붙이세요.`);
    return;
  }
  if (existing.length) {
    await esClient.indices.delete({ index: existing });
    console.log(`${existing.join(', ')} 인덱스를 지웠습니다.`);
  }

  const index = await createSearchIndex(definition, { withAlias: true });
  console.log(`${index} 인덱스를 만들었습니다. (정의: ${values.file ?? 'src/search/indexDefinition.ts'})`);
}

main().catch((err) => {
  console.error(err?.meta?.body ?? err);
  process.exit(1);
});
