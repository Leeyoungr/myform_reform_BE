import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode, useEffect } from 'react';
import { MemoryRouter, useNavigate, type NavigateFunction } from 'react-router';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import App from './App.tsx';
import { queryClient } from './queryClient.ts';

const PAGE_SIZE = 15;
interface Post {
  id: string;
  title: string;
}

// ─── 가짜 서버 (DB와 색인 분리) ───
let db: Post[];
let index: Post[];
let indexDelayed: boolean; // 색인 반영 지연
let detailStatus: number | null; // 상세 오류
let holdSearch: ((query: string, cursor: string | null) => boolean) | null;
let held: (() => void)[];
let holdDelete: boolean;
let seq = 0;

const ok = (success: unknown) =>
  Response.json({ resultType: 'SUCCESS', error: null, success });
const fail = (status: number) =>
  Response.json(
    { resultType: 'FAIL', error: { reason: `오류 ${status}` }, success: null },
    { status }
  );

function searchIndex(query: string, cursor: string | null) {
  const matched = index.filter((post) => post.title.includes(query));
  const rest = matched.filter((post) => !cursor || post.id > cursor);
  const results = rest.slice(0, PAGE_SIZE);
  const hasNextPage = rest.length > PAGE_SIZE;
  return {
    results: results.map((post) => ({
      ...post,
      type: 'REQUEST',
      content: '',
      imageUrl: null,
      authorName: '은하',
      createdAt: null,
      minPrice: 1000,
      maxPrice: 2000
    })),
    nextCursor: hasNextPage ? results.at(-1)!.id : null,
    hasNextPage,
    totalCount: matched.length
  };
}

function removePost(id: string) {
  db = db.filter((post) => post.id !== id);
  if (!indexDelayed) index = db;
}

async function fakeFetch(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(String(input), location.origin);
  if (url.pathname.endsWith('/search')) {
    const query = url.searchParams.get('query')!;
    const cursor = url.searchParams.get('cursor');
    const response = ok(searchIndex(query, cursor));
    if (holdSearch?.(query, cursor))
      await new Promise<void>((resolve) => held.push(resolve));
    return response;
  }

  const id = url.pathname.split('/').at(-1)!;
  if (init?.method === 'DELETE') {
    if (holdDelete) await new Promise<void>((resolve) => held.push(resolve));
    removePost(id);
    return ok('삭제');
  }
  if (detailStatus) return fail(detailStatus);
  const post = db.find((p) => p.id === id);
  if (!post) return fail(404);
  return ok({
    reformRequestId: id,
    isOwner: true,
    images: [],
    title: post.title,
    nickname: '은하',
    category: { major: '의류', sub: '상의' },
    content: `본문 ${post.title}`,
    minBudget: 1000,
    maxBudget: 2000,
    dueDate: null
  });
}

// ─── 화면 조작 ───
const count = page.getByRole('navigation').getByText(/^\d+$/);
const post = (title: string) =>
  page.getByRole('link', { name: title, exact: true });
const button = (name: string) =>
  page.getByRole('button', { name, exact: true });
const notFound = page.getByText('삭제되었거나 없는 요청서입니다.');

async function searchFor(query: string) {
  await userEvent.fill(page.getByRole('searchbox'), query);
  await userEvent.keyboard('{Enter}');
}
async function open(title: string) {
  await userEvent.click(post(title));
  await expect.element(page.getByText(`본문 ${title}`)).toBeVisible();
}
const backToList = () =>
  userEvent.click(page.getByRole('link', { name: '목록으로' }));
// 브라우저 뒤로 가기, 주소 이동
let go: NavigateFunction;
function BackControl() {
  const navigate = useNavigate();
  useEffect(() => {
    go = navigate;
  });
  return null;
}
// 삭제 응답을 기다리는 중에 뒤로 가기
async function leaveWhileDeleting() {
  holdDelete = true;
  await userEvent.click(button('삭제'));
  await userEvent.click(page.getByRole('dialog').getByRole('button').last());
  await expect.poll(() => held.length).toBe(1);
  go(-1);
  await expect.element(count).toHaveTextContent('40');
}
async function loadMore(title: string) {
  await userEvent.click(button('더 보기'));
  await expect.element(post(title)).toBeVisible();
}
async function deleteOpened() {
  await userEvent.click(button('삭제'));
  await userEvent.click(page.getByRole('dialog').getByRole('button').last());
  await expect
    .element(page.getByRole('heading', { name: /검색 결과/ }))
    .toBeVisible();
}

beforeEach(async () => {
  queryClient.clear();
  indexDelayed = false;
  detailStatus = null;
  holdSearch = null;
  holdDelete = false;
  held = [];
  seq++;
  // 40건: 유니폼, 앞의 2건은 토트넘도 포함
  db = Array.from({ length: 40 }, (_, i) => {
    const no = String(i + 1).padStart(2, '0');
    return {
      id: `t${seq}-${no}`,
      title: `유니폼 ${no}${i < 2 ? ' 토트넘' : ''}`
    };
  });
  index = db;
  vi.spyOn(window, 'fetch').mockImplementation(fakeFetch);

  await render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/search?q=유니폼&type=REQUEST']}>
          <App />
          <BackControl />
        </MemoryRouter>
      </QueryClientProvider>
    </StrictMode>
  );
  await expect.element(count).toHaveTextContent('40');
});

afterEach(() => vi.restoreAllMocks());

test("삭제 뒤 '더 보기'를 눌러도 건수를 한 번만 뺌", async () => {
  await open('유니폼 03');
  await deleteOpened();
  await expect.element(count).toHaveTextContent('39');

  await userEvent.click(button('더 보기'));
  await expect.element(post('유니폼 20')).toBeVisible();
  await expect.element(count).toHaveTextContent('39');
  await expect.element(post('유니폼 03')).not.toBeInTheDocument();
});

test('다른 검색어의 캐시에서도 글과 건수가 함께 줄어듦', async () => {
  await searchFor('토트넘');
  await expect.element(count).toHaveTextContent('2');
  await searchFor('유니폼');
  await open('유니폼 01 토트넘');
  await deleteOpened();

  // 서버 응답 전 캐시만으로 확인
  holdSearch = () => true;
  await searchFor('토트넘');
  await expect.element(count).toHaveTextContent('1');
  await expect.element(post('유니폼 02 토트넘')).toBeVisible();
  await expect.element(post('유니폼 01 토트넘')).not.toBeInTheDocument();
});

test('아직 안 불러온 쪽의 글을 지워도 건수가 서버와 같아짐', async () => {
  await searchFor('30');
  await open('유니폼 30');
  await deleteOpened();
  await expect.element(page.getByText('검색 결과가 없습니다.')).toBeVisible();

  await searchFor('유니폼');
  await expect.element(count).toHaveTextContent('39');
});

test('색인 반영이 늦어도 지운 글이 다시 나오지 않음', async () => {
  indexDelayed = true;
  await open('유니폼 01 토트넘');
  await deleteOpened();
  await expect.element(count).toHaveTextContent('39');
  await expect.element(post('유니폼 01 토트넘')).not.toBeInTheDocument();

  // 처음 여는 검색어
  await searchFor('토트넘');
  await expect.element(post('유니폼 02 토트넘')).toBeVisible();
  await expect.element(count).toHaveTextContent('1');
  await expect.element(post('유니폼 01 토트넘')).not.toBeInTheDocument();
});

test.for([
  { pages: 2, title: '유니폼 03' },
  { pages: 2, title: '유니폼 20' },
  { pages: 3, title: '유니폼 03' },
  { pages: 3, title: '유니폼 20' },
  { pages: 3, title: '유니폼 35' }
])(
  '색인 반영이 늦어도 $pages 쪽을 본 뒤 $title 삭제: 건수 39',
  async ({ pages, title }) => {
    indexDelayed = true;
    await loadMore('유니폼 20');
    if (pages === 3) await loadMore('유니폼 35');
    await open(title);
    await deleteOpened();

    // 캐시, 다시 받은 목록 모두
    await expect.element(count).toHaveTextContent('39');
    await expect.poll(() => queryClient.isFetching()).toBe(0);
    await new Promise((r) => setTimeout(r, 50));
    await expect.element(count).toHaveTextContent('39');
    await expect.element(post(title)).not.toBeInTheDocument();
  }
);

test('여러 쪽의 글을 지우고 색인이 차례로 반영돼도 건수가 맞음', async () => {
  indexDelayed = true;
  await loadMore('유니폼 20');
  for (const title of ['유니폼 03', '유니폼 20']) {
    await open(title);
    await deleteOpened();
  }
  await expect.poll(() => queryClient.isFetching()).toBe(0);
  await expect.element(count).toHaveTextContent('38');

  // 첫 글만 반영된 뒤 다음 쪽
  index = index.filter((p) => !p.title.endsWith('03'));
  await loadMore('유니폼 35');
  await expect.element(count).toHaveTextContent('38');
});

test('다시 받는 도중에 색인이 반영돼도 건수가 맞음', async () => {
  indexDelayed = true;
  await loadMore('유니폼 20');
  await open('유니폼 03');
  holdSearch = (_query, cursor) => cursor === null;
  await deleteOpened();
  await expect.poll(() => held.length).toBe(1);
  // 첫 쪽은 반영 전, 둘째 쪽은 반영 후
  index = db;
  held[0]();
  await expect.poll(() => queryClient.isFetching()).toBe(0);
  await new Promise((r) => setTimeout(r, 50));
  await expect.element(count).toHaveTextContent('39');
});

test('삭제를 기다리다 다른 글을 열면 그대로 있고, 목록에서는 빠짐', async () => {
  await open('유니폼 03');
  await leaveWhileDeleting();
  await open('유니폼 05');

  held[0]();
  await expect.poll(() => db.length).toBe(39);
  await new Promise((r) => setTimeout(r, 100));
  await expect.element(page.getByText('본문 유니폼 05')).toBeVisible();

  await backToList();
  await expect.element(count).toHaveTextContent('39');
  await expect.element(post('유니폼 03')).not.toBeInTheDocument();
});

test('삭제를 기다리다 상세에서 바로 다른 글로 옮겨도 그대로 있음', async () => {
  // 본문이 캐시에 있어 바로 바뀌는 경우
  await open('유니폼 05');
  await backToList();
  await open('유니폼 03');
  holdDelete = true;
  await userEvent.click(button('삭제'));
  await userEvent.click(page.getByRole('dialog').getByRole('button').last());
  await expect.poll(() => held.length).toBe(1);
  go(`/requests/${db[4].id}`);
  await expect.element(page.getByText('본문 유니폼 05')).toBeVisible();
  await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();

  held[0]();
  await expect.poll(() => db.length).toBe(39);
  await new Promise((r) => setTimeout(r, 100));
  await expect.element(page.getByText('본문 유니폼 05')).toBeVisible();
});

test('삭제를 기다리다 목록으로 가면, 응답이 온 뒤 글과 건수가 빠짐', async () => {
  indexDelayed = true;
  await open('유니폼 03');
  await leaveWhileDeleting();
  await expect.element(post('유니폼 03')).toBeVisible();

  held[0]();
  await expect.element(post('유니폼 03')).not.toBeInTheDocument();
  await expect.element(count).toHaveTextContent('39');
  await expect.element(post('유니폼 04')).toBeVisible();
});

test('삭제를 기다리다 새 검색을 해도 그 결과가 나옴', async () => {
  await open('유니폼 03');
  await leaveWhileDeleting();
  holdSearch = (query) => query === '토트넘';
  await searchFor('토트넘');
  await expect.poll(() => held.length).toBe(2);

  held[0]();
  await expect.poll(() => db.length).toBe(39);
  await new Promise((r) => setTimeout(r, 50));
  held[1]();
  await expect.element(post('유니폼 02 토트넘')).toBeVisible();
  await expect.element(count).toHaveTextContent('2');
});

test('삭제를 기다리다 같은 글을 다시 열면 삭제 안내가 나옴', async () => {
  await open('유니폼 03');
  await leaveWhileDeleting();
  await open('유니폼 03');
  // 상세를 다시 받은 뒤 삭제 완료
  await new Promise((r) => setTimeout(r, 100));
  await expect.poll(() => queryClient.isFetching()).toBe(0);

  held[0]();
  await expect.element(notFound).toBeVisible();
});

test("'더 보기' 응답이 삭제보다 늦게 와도 지운 글이 다시 나오지 않음", async () => {
  holdSearch = (_query, cursor) => cursor !== null;
  await userEvent.click(button('더 보기'));
  await expect.poll(() => held.length).toBe(1);
  await open('유니폼 03');
  await userEvent.click(button('삭제'));
  // 삭제 직후, 목록으로 가기 전에 도착
  holdSearch = () => true;
  await userEvent.click(page.getByRole('dialog').getByRole('button').last());
  held[0]();

  await expect.element(post('유니폼 04')).toBeVisible();
  await new Promise((r) => setTimeout(r, 100));
  await expect.element(post('유니폼 03')).not.toBeInTheDocument();
  await expect.element(count).toHaveTextContent('39');
});

test('다른 곳에서 지운 글은 캐시에 본문이 있어도 안내가 나옴', async () => {
  await open('유니폼 03');
  await backToList();
  removePost(db[2].id);

  await userEvent.click(post('유니폼 03'));
  await expect.element(notFound).toBeVisible();
  await expect
    .element(page.getByText('본문 유니폼 03'))
    .not.toBeInTheDocument();

  // 목록에서도 사라짐
  await backToList();
  await expect.element(count).toHaveTextContent('39');
  await expect.element(post('유니폼 03')).not.toBeInTheDocument();
});

test('404가 아닌 오류에서는 캐시의 본문 유지', async () => {
  await open('유니폼 03');
  await backToList();
  detailStatus = 500;

  await userEvent.click(post('유니폼 03'));
  await expect.element(page.getByText('본문 유니폼 03')).toBeVisible();
  await expect
    .poll(() => queryClient.getQueryState(['request', db[2].id])?.error)
    .toMatchObject({ status: 500 });
  // 오류가 화면에 반영될 시간
  await new Promise((r) => setTimeout(r, 100));
  await expect.element(page.getByText('본문 유니폼 03')).toBeVisible();
});
