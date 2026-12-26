import {
  parseSynonyms,
  parseUserDictionary,
  synonymRules,
  userDictionaryRules
} from '../../src/search/dictionary';
import {
  buildIndexDefinition,
  DECOMPOUND_MODES
} from '../../src/search/indexDefinition';

const group = (words: unknown[]) =>
  [{ id: 'g', source: '근거', words }] as Parameters<
    typeof parseUserDictionary
  >[0];
const rule = (synonyms: string, id = 'r') => ({
  id,
  source: '근거',
  synonyms
});

describe('등록한 목록', () => {
  test('사용자 사전과 동의어에 오류 없음', () => {
    expect(userDictionaryRules().length).toBeGreaterThan(0);
    expect(synonymRules().length).toBeGreaterThan(0);
  });

  test('ES에는 id와 synonyms만 보냄', () => {
    for (const r of synonymRules())
      expect(Object.keys(r).sort()).toEqual(['id', 'synonyms']);
  });
});

describe('사용자 사전 검사', () => {
  test('단어와 나눌 방법', () => {
    expect(
      parseUserDictionary(group(['와펜', ' 야구모자  야구 모자 ']))
    ).toEqual(['와펜', '야구모자 야구 모자']);
  });

  test.each([
    ['중복', ['와펜', '와펜'], '중복'],
    ['대소문자만 다른 중복', ['LG트윈스', 'lg트윈스'], '중복'],
    ['나눈 단어가 다름', ['야구모자 야구 장갑'], '나눈 단어가 다름'],
    ['한 글자', ['헐'], '한 글자'],
    ['빈 값', [' '], '잘못된 단어'],
    ['문자열이 아님', [1], '잘못된 단어'],
    ['주석 문자', ['#와펜'], '잘못된 단어']
  ])('%s 거절', (_name, words, message) => {
    expect(() => parseUserDictionary(group(words))).toThrow(message);
  });
});

describe('동의어 검사', () => {
  test.each([
    ['한 규칙 안의 중복', [rule('저지, 유니폼, 저지')], "'저지' 중복"],
    ['대소문자·공백만 다른 중복', [rule('LG, lg ')], "'lg' 중복"],
    [
      '두 규칙에 걸친 단어',
      [rule('유니폼, 저지', 'a'), rule('저지, 져지', 'b')],
      "b: '저지' 중복 (a)"
    ],
    ['id 중복', [rule('가나, 다라'), rule('마바, 사아')], 'id 중복'],
    ['단어 하나', [rule('유니폼')], '2개 이상'],
    ['빈 단어', [rule('유니폼,, 저지')], '빈 단어'],
    ['한 방향 규칙', [rule('저지 => 유니폼, 저지셔츠')], '쓸 수 없는 문자'],
    ['근거 없음', [{ ...rule('유니폼, 저지'), source: '' }], 'source']
  ])('%s 거절', (_name, rules, message) => {
    expect(() => parseSynonyms(rules)).toThrow(message);
  });

  test('오류를 한 번에 모두 보여 줌', () => {
    expect(() =>
      parseSynonyms([rule('유니폼', 'a'), rule('저지,', 'b')])
    ).toThrow(/2건[\s\S]*a:[\s\S]*b:/);
  });
});

describe('인덱스 정의', () => {
  const analysis = (mode?: (typeof DECOMPOUND_MODES)[number]) =>
    buildIndexDefinition(mode).settings!.analysis as any;

  test('필터·정렬 필드는 keyword와 date', () => {
    expect(buildIndexDefinition().mappings!.properties).toMatchObject({
      id: { type: 'keyword' },
      type: { type: 'keyword' },
      createdAt: { type: 'date' }
    });
  });

  test('제목과 본문은 같은 분석기 사용', () => {
    const { title, content } = buildIndexDefinition().mappings!.properties!;
    expect(title).toEqual({
      type: 'text',
      analyzer: 'reform_index',
      search_analyzer: 'reform_search'
    });
    expect(content).toEqual(title);
  });

  test('조사 제거와 소문자 통일', () => {
    const { analyzer } = analysis();
    for (const name of ['reform_index', 'reform_search'])
      expect(analyzer[name].filter).toEqual(
        expect.arrayContaining(['nori_part_of_speech', 'lowercase'])
      );
  });

  test('동의어는 검색할 때만, 재색인 없이 교체', () => {
    const { analyzer, filter } = analysis();
    expect(analyzer.reform_index.filter).not.toContain('reform_synonyms');
    expect(analyzer.reform_search.filter.at(-1)).toBe('reform_synonyms');
    expect(filter.reform_synonyms).toMatchObject({
      type: 'synonym_graph',
      updateable: true
    });
  });

  test.each([
    ['discard', 'discard'],
    ['mixed', 'discard'],
    ['none', 'none']
  ] as const)('%s 색인은 %s로 검색', (mode, searchMode) => {
    const { tokenizer } = analysis(mode);
    expect(tokenizer.reform_index_tokenizer.decompound_mode).toBe(mode);
    expect(tokenizer.reform_search_tokenizer.decompound_mode).toBe(searchMode);
    expect(tokenizer.reform_search_tokenizer.user_dictionary_rules).toEqual(
      userDictionaryRules()
    );
  });
});
