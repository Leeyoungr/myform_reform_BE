import type { estypes } from '@elastic/elasticsearch';
import { userDictionaryRules } from './dictionary.js';

// 읽기·쓰기용 별칭 (실제 인덱스는 search_integration_v1, v2, ...)
export const SEARCH_ALIAS = 'search_integration';
export const SYNONYMS_SET = 'reform-synonyms';

// 복합어 분해: discard(나눈 단어만), mixed(원래 단어도), none(안 나눔)
export const DECOMPOUND_MODES = ['discard', 'mixed', 'none'] as const;
export type DecompoundMode = (typeof DECOMPOUND_MODES)[number];

export type IndexDefinition = Pick<
  estypes.IndicesCreateRequest,
  'settings' | 'mappings'
>;

export function buildIndexDefinition(
  decompoundMode: DecompoundMode = 'discard'
): IndexDefinition {
  const tokenizer = (mode: DecompoundMode) => ({
    type: 'nori_tokenizer' as const,
    decompound_mode: mode,
    user_dictionary_rules: userDictionaryRules()
  });
  // 조사·어미 제거, 한자 읽기, 영문 소문자
  const filter = ['nori_part_of_speech', 'nori_readingform', 'lowercase'];
  const text = {
    type: 'text' as const,
    analyzer: 'reform_index',
    search_analyzer: 'reform_search'
  };

  return {
    settings: {
      index: { number_of_shards: 1, number_of_replicas: 0 },
      analysis: {
        tokenizer: {
          reform_index_tokenizer: tokenizer(decompoundMode),
          // mixed는 동의어 규칙을 해석하지 못함
          reform_search_tokenizer: tokenizer(
            decompoundMode === 'mixed' ? 'discard' : decompoundMode
          )
        },
        filter: {
          reform_synonyms: {
            type: 'synonym_graph',
            synonyms_set: SYNONYMS_SET,
            updateable: true // 재색인 없이 교체
          }
        },
        analyzer: {
          reform_index: {
            type: 'custom',
            tokenizer: 'reform_index_tokenizer',
            filter
          },
          reform_search: {
            type: 'custom',
            tokenizer: 'reform_search_tokenizer',
            filter: [...filter, 'reform_synonyms']
          }
        }
      }
    },
    mappings: {
      _meta: { definition: 'reform', decompoundMode },
      properties: {
        id: { type: 'keyword' },
        type: { type: 'keyword' },
        title: text,
        content: text,
        createdAt: { type: 'date' }
      }
    }
  };
}
