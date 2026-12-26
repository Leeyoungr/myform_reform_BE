import { esClient } from '../src/config/elasticsearch.js';
import { pushSynonyms } from '../src/search/indexManager.js';

// 동의어 목록(src/search/synonyms.json)을 ES에 반영 (재색인 불필요)
async function main() {
  try {
    console.log(`동의어 규칙 ${await pushSynonyms()}개 반영`);
  } catch (error) {
    console.error('동의어 반영 실패:', error);
    process.exitCode = 1;
  } finally {
    await esClient.close();
  }
}

main();
