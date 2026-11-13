// M7 장바구니 동시 담기: 같은 사용자·상품·옵션을 가상 사용자 N명이 동시에 한 번씩 담습니다.
// 실행은 bench/cart-eval.ts가 합니다 (토큰·상품·옵션을 환경 변수로 넘김).
import http from 'k6/http';
import { Counter } from 'k6/metrics';

const API = __ENV.API || 'http://localhost:3001/myform_reform/api/v1';
const N = Number(__ENV.N || 50);
const status2xx = new Counter('status_2xx');
const status4xx = new Counter('status_4xx');
const status5xx = new Counter('status_5xx');
const statusOther = new Counter('status_other');

export const options = {
  scenarios: { burst: { executor: 'per-vu-iterations', vus: N, iterations: 1, maxDuration: '60s' } },
  summaryTrendStats: ['avg', 'med', 'p(95)', 'max']
};

export default function () {
  const res = http.post(
    `${API}/cart/${__ENV.ITEM_ID}`,
    JSON.stringify({ quantity: 1, optionItemIds: JSON.parse(__ENV.OPTIONS) }),
    { headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${__ENV.TOKEN}` } }
  );
  if (res.status >= 200 && res.status < 300) status2xx.add(1);
  else if (res.status >= 400 && res.status < 500) status4xx.add(1);
  else if (res.status >= 500) status5xx.add(1);
  else statusOther.add(1);
}

export function handleSummary(data) {
  return { [__ENV.SUMMARY_OUT || 'k6-cart-summary.json']: JSON.stringify(data) };
}
