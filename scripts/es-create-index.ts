/**
 * 검색 인덱스(search_integration)를 정의 파일로 만듭니다. (로컬 전용)
 *
 * 저장소에는 인덱스를 만드는 코드가 없어서, 인덱스가 없는 채로 es:sync를 돌리면 ES가 동적 매핑으로 만듭니다.
 * 그러면 id·type이 text가 되어 검색 API의 term 필터와 id 정렬이 동작하지 않습니다.
 * 그래서 es:sync 전에 이 스크립트로 인덱스를 먼저 만듭니다.
 *
 *   npm run es:create-index                         # 없으면 만들고, 있으면 그대로 둠
 *   npm run es:create-index -- --recreate           # 지우고 다시 만듦 (문서도 삭제)
 *   npm run es:create-index -- --recreate --analyzer standard   # title·content 분석기만 바꿔 비교 측정
 *   npm run es:create-index -- --file <정의.json>
 */
import { readFileSync } from 'fs';
import { parseArgs } from 'util';
import dotenv from 'dotenv';

dotenv.config({ quiet: true });

const INDEX_NAME = 'search_integration';
const DEFAULT_FILE = 'db/es/search_integration.baseline.json';

async function main() {
  const { values } = parseArgs({
    options: {
      file: { type: 'string', default: DEFAULT_FILE },
      recreate: { type: 'boolean', default: false },
      analyzer: { type: 'string' }
    }
  });

  // elasticsearch.ts는 import 시점에 .env와 인증서를 읽으므로 dotenv 다음에 불러옵니다.
  const { esClient } = await import('../src/config/elasticsearch.js');

  const definition = JSON.parse(readFileSync(values.file!, 'utf8'));
  if (values.analyzer) {
    for (const field of ['title', 'content']) {
      definition.mappings.properties[field].analyzer = values.analyzer;
    }
    definition.mappings._meta = { ...definition.mappings._meta, analyzerOverride: values.analyzer };
  }

  const exists = await esClient.indices.exists({ index: INDEX_NAME });
  if (exists && !values.recreate) {
    console.log(`${INDEX_NAME} 인덱스가 이미 있습니다. 다시 만들려면 --recreate를 붙이세요.`);
    return;
  }
  if (exists) {
    await esClient.indices.delete({ index: INDEX_NAME });
    console.log(`${INDEX_NAME} 인덱스를 지웠습니다.`);
  }

  await esClient.indices.create({ index: INDEX_NAME, ...definition });
  const analyzer = definition.mappings.properties.title.analyzer;
  console.log(`${INDEX_NAME} 인덱스를 만들었습니다. (정의: ${values.file}, title·content 분석기: ${analyzer})`);
}

main().catch((err) => {
  console.error(err?.meta?.body ?? err);
  process.exit(1);
});
