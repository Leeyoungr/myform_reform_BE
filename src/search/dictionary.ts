import { readFileSync } from 'fs';
import path from 'path';

interface DictionaryGroup {
  id: string;
  source: string;
  words: string[]; // '야구모자 야구 모자'처럼 나눌 방법도 가능
}
interface SynonymRule {
  id: string;
  source: string;
  synonyms: string; // 쉼표로 구분한 같은 말
}

const read = (file: string) =>
  JSON.parse(
    readFileSync(path.join(process.cwd(), 'src', 'search', file), 'utf8')
  );

// 대소문자·공백 차이 무시
const normalize = (term: string) =>
  term.trim().replace(/\s+/g, ' ').toLowerCase();

const isText = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== '';

function assertValid(name: string, errors: string[]) {
  if (errors.length > 0)
    throw new Error(
      `${name} 오류 ${errors.length}건\n- ${errors.join('\n- ')}`
    );
}

// 겹치는 값 수집
function duplicateChecker(errors: string[]) {
  const seen = new Map<string, string>();
  return (key: string, label: string, owner: string) => {
    const previous = seen.get(key);
    if (previous) errors.push(`${owner}: ${label} 중복 (${previous})`);
    else seen.set(key, owner);
  };
}

export function parseUserDictionary(groups: DictionaryGroup[]): string[] {
  const errors: string[] = [];
  const check = duplicateChecker(errors);
  const rules: string[] = [];

  for (const { id, source, words } of groups) {
    if (!isText(id) || !isText(source) || !Array.isArray(words)) {
      errors.push(`${id}: id, source, words 필요`);
      continue;
    }
    for (const word of words) {
      if (!isText(word) || /[#,]/.test(word)) {
        errors.push(`${id}: 잘못된 단어 '${word}'`);
        continue;
      }
      const [surface, ...parts] = word.trim().split(/\s+/);
      if (parts.length > 0 && parts.join('') !== surface)
        errors.push(`${id}: '${surface}'와 나눈 단어가 다름`);
      // '헐'이 '헐렁한'을 나누는 문제 방지
      if (surface.length < 2) errors.push(`${id}: 한 글자 단어 '${surface}'`);
      check(normalize(surface), `'${surface}'`, id);
      rules.push([surface, ...parts].join(' '));
    }
  }
  assertValid('사용자 사전', errors);
  return rules;
}

export function parseSynonyms(rules: SynonymRule[]) {
  const errors: string[] = [];
  const checkId = duplicateChecker(errors);
  const checkTerm = duplicateChecker(errors);

  for (const [i, { id, source, synonyms }] of rules.entries()) {
    const owner = isText(id) ? id : `${i + 1}번째 규칙`;
    if (!isText(id) || !isText(source) || !isText(synonyms)) {
      errors.push(`${owner}: id, source, synonyms 필요`);
      continue;
    }
    checkId(id, 'id', owner);
    // 한 방향 규칙(=>)과 주석(#) 미사용
    if (/=>|[#\\]/.test(synonyms)) errors.push(`${owner}: 쓸 수 없는 문자`);
    const terms = synonyms.split(',').map(normalize);
    if (terms.length < 2) errors.push(`${owner}: 단어가 2개 이상 필요`);
    if (terms.includes('')) errors.push(`${owner}: 빈 단어`);
    // 두 규칙에 걸친 단어는 뜻이 섞임
    for (const term of terms) if (term) checkTerm(term, `'${term}'`, owner);
  }
  assertValid('동의어', errors);
  return rules.map(({ id, synonyms }) => ({ id, synonyms }));
}

export const userDictionaryRules = () =>
  parseUserDictionary(read('userDictionary.json'));

export const synonymRules = () => parseSynonyms(read('synonyms.json'));
