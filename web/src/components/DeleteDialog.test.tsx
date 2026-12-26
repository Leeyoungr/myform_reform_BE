import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import RequestDetailPage from '../pages/RequestDetailPage.tsx';

const REASON = '본인의 요청서만 삭제할 수 있습니다.';
const detail = (id: string) => ({
  reformRequestId: id,
  isOwner: true,
  images: [],
  title: '유니폼 리폼',
  nickname: '은하',
  category: { major: '의류', sub: '상의' },
  content: '본문',
  minBudget: 1000,
  maxBudget: 2000,
  dueDate: null,
  isCompleted: false
});

// 응답을 기다리는 삭제 요청
let pending: ((res: Response) => void)[] = [];
let deleteCount = 0;
let seq = 0;

const success = () =>
  Response.json({ resultType: 'SUCCESS', error: null, success: '삭제' });
const failure = (status = 403, data = REASON) =>
  Response.json(
    { resultType: 'FAIL', error: { data }, success: null },
    { status }
  );
const respond = (res: Response) => pending.shift()!(res);

const dialog = page.getByRole('dialog');
const openButton = page.getByRole('button', { name: '삭제', exact: true });
const confirmButton = dialog.getByRole('button', { name: /삭제/ });
const cancelButton = dialog.getByRole('button', { name: '취소' });

beforeEach(async () => {
  pending = [];
  deleteCount = 0;
  const id = `r${++seq}`;
  vi.spyOn(window, 'fetch').mockImplementation(async (_url, init) => {
    if (init?.method !== 'DELETE')
      return Response.json({
        resultType: 'SUCCESS',
        error: null,
        success: detail(id)
      });
    deleteCount++;
    return new Promise((resolve) => pending.push(resolve));
  });

  await render(
    <StrictMode>
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={[`/requests/${id}`]}>
          <Routes>
            <Route path='/requests/:id' element={<RequestDetailPage />} />
            <Route path='/search' element={<p>검색 목록</p>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </StrictMode>
  );

  // 키보드로 열기
  await expect.element(openButton).toBeVisible();
  (openButton.element() as HTMLElement).focus();
  await userEvent.keyboard('{Enter}');
  await expect.element(dialog).toBeVisible();
});

afterEach(() => vi.restoreAllMocks());

// 취소 → 삭제 순서로 이동해 누르기
async function confirmByKeyboard() {
  await expect.element(cancelButton).toHaveFocus();
  await userEvent.keyboard('{Tab}{Enter}');
  await expect.poll(() => deleteCount).toBe(1);
}

test('취소하면 삭제 버튼으로 포커스 복귀', async () => {
  await userEvent.keyboard('{Enter}');
  await expect.element(dialog).not.toBeInTheDocument();
  await expect.element(openButton).toHaveFocus();
  expect(deleteCount).toBe(0);
});

test('Esc로 닫으면 삭제 버튼으로 포커스 복귀', async () => {
  await userEvent.keyboard('{Escape}');
  await expect.element(dialog).not.toBeInTheDocument();
  await expect.element(openButton).toHaveFocus();
});

test('닫은 뒤 다시 열 수 있음', async () => {
  await userEvent.keyboard('{Escape}');
  await expect.element(dialog).not.toBeInTheDocument();
  await userEvent.click(openButton);
  await expect.element(dialog).toBeVisible();
});

test.for([1, 2, 5])(
  '삭제 중 Esc %i번: 창이 남고 실패 이유가 보임',
  async (times) => {
    await confirmByKeyboard();
    for (let i = 0; i < times; i++) await userEvent.keyboard('{Escape}');
    await expect.element(dialog).toBeVisible();
    await expect.element(confirmButton).toHaveTextContent('삭제 중…');

    respond(failure());
    await expect.element(dialog.getByRole('alert')).toBeVisible();
    await expect.element(dialog.getByRole('alert')).toHaveTextContent(REASON);
  }
);

test('실패하면 다시 삭제할 수 있고, 닫으면 포커스 복귀', async () => {
  await confirmByKeyboard();
  await userEvent.keyboard('{Escape}{Escape}');
  respond(failure());
  await expect.element(dialog.getByRole('alert')).toBeVisible();

  await expect.element(confirmButton).toHaveFocus();
  await userEvent.keyboard('{Enter}');
  await expect.poll(() => deleteCount).toBe(2);
  respond(failure());
  await expect.element(dialog.getByRole('alert')).toBeVisible();

  await userEvent.keyboard('{Escape}');
  await expect.element(dialog).not.toBeInTheDocument();
  await expect.element(openButton).toHaveFocus();
});

test('강제로 닫힌 직후 실패해도 이유가 보임', async () => {
  await confirmByKeyboard();
  const element = dialog.element() as HTMLDialogElement;
  element.close();
  respond(failure());
  await expect.element(dialog.getByRole('alert')).toBeVisible();
});

test('실패 이유가 그려지는 순간 닫힘 이벤트가 와도 창이 남음', async () => {
  await confirmByKeyboard();
  const element = dialog.element() as HTMLDialogElement;

  // 닫힘 이벤트를 이유가 그려진 직후로 미룸
  const hold = (e: Event) => e.stopImmediatePropagation();
  document.addEventListener('close', hold, { capture: true, once: true });
  const observer = new MutationObserver(() => {
    if (!element.querySelector('[role=alert]')) return;
    observer.disconnect();
    element.dispatchEvent(new Event('close'));
  });
  observer.observe(element, { childList: true, subtree: true });

  element.close();
  await new Promise((r) => setTimeout(r, 50));
  respond(failure());
  await expect.element(dialog.getByRole('alert')).toBeVisible();
});

test('삭제 버튼을 빠르게 두 번 눌러도 요청 1건', async () => {
  await userEvent.dblClick(confirmButton);
  await expect.poll(() => deleteCount).toBe(1);
  await new Promise((r) => setTimeout(r, 100));
  expect(deleteCount).toBe(1);
});

test('삭제 중 Esc를 눌러도 성공하면 목록으로 이동', async () => {
  await confirmByKeyboard();
  await userEvent.keyboard('{Escape}{Escape}');
  respond(success());
  await expect.element(page.getByText('검색 목록')).toBeVisible();
});

test('이미 지워진 글(404)이면 목록으로 이동', async () => {
  await confirmByKeyboard();
  respond(failure(404, '존재하지 않는 요청서입니다.'));
  await expect.element(page.getByText('검색 목록')).toBeVisible();
});

test('503이면 이유가 보이고, 다시 누르면 삭제됨', async () => {
  const reason = '로그인 상태를 확인할 수 없습니다. 잠시 후 다시 시도해주세요.';
  await confirmByKeyboard();
  respond(failure(503, reason));
  await expect.element(dialog.getByRole('alert')).toHaveTextContent(reason);
  await expect.element(page.getByText('본문')).toBeVisible();

  await userEvent.click(confirmButton);
  await expect.poll(() => deleteCount).toBe(2);
  respond(success());
  await expect.element(page.getByText('검색 목록')).toBeVisible();
});
