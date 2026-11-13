// M6 검색 응답 시간: 가상 사용자 20명이 평가셋 검색어를 무작위로 검색합니다.
// 앞 30초는 워밍업(phase=warmup)이고, 이어지는 60초(phase=measure)만 지표로 씁니다.
// 실행은 bench/search-latency.ts가 합니다 (3회 실행 후 중앙값).
import http from 'k6/http';
import { check } from 'k6';

const API = __ENV.API || 'http://localhost:3001/myform_reform/api/v1';
const VUS = Number(__ENV.VUS || 20);
const queries = JSON.parse(open('../../eval/queries.json')).queries.map((q) => ({ query: q.query, type: q.type }));

export const options = {
  scenarios: {
    warmup: { executor: 'constant-vus', vus: VUS, duration: __ENV.WARMUP || '30s', tags: { phase: 'warmup' } },
    measure: {
      executor: 'constant-vus',
      vus: VUS,
      duration: __ENV.DURATION || '60s',
      startTime: __ENV.WARMUP || '30s',
      tags: { phase: 'measure' }
    }
  },
  // 측정 구간만 따로 집계하려고 태그별 지표를 만듭니다 (조건은 항상 참).
  thresholds: {
    'http_req_duration{phase:measure}': ['max>=0'],
    'http_req_failed{phase:measure}': ['rate>=0'],
    'http_reqs{phase:measure}': ['count>=0']
  },
  summaryTrendStats: ['avg', 'min', 'med', 'p(95)', 'p(99)', 'max']
};

export default function () {
  const q = queries[Math.floor(Math.random() * queries.length)];
  const res = http.get(`${API}/search?type=${q.type}&query=${encodeURIComponent(q.query)}`, { tags: { name: 'search' } });
  check(res, { 'status 200': (r) => r.status === 200 });
}

export function handleSummary(data) {
  return { [__ENV.SUMMARY_OUT || 'k6-search-summary.json']: JSON.stringify(data) };
}
