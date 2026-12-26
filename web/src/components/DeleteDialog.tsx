import { useLayoutEffect, useRef, useState } from 'react';
import { ApiError } from '../api/client.ts';
import { deleteRequest } from '../api/requests.ts';

interface Props {
  requestId: string;
  onClose: () => void;
  onDeleted: () => void;
}

// 삭제 확인 창
export default function DeleteDialog({ requestId, onClose, onDeleted }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 화면에서 빠지기 전에 닫아야 포커스 복귀
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  // 실패 이유 표시, 다시 삭제 준비 (닫힘 이벤트보다 먼저)
  useLayoutEffect(() => {
    if (!error) return;
    if (!ref.current?.open) ref.current?.showModal();
    confirmRef.current?.focus();
  }, [error]);

  async function handleDelete() {
    setDeleting(true);
    setError(null);
    try {
      await deleteRequest(requestId);
      onDeleted();
    } catch (err) {
      // 이미 지워진 글
      if (err instanceof ApiError && err.status === 404) return onDeleted();
      setError(err instanceof Error ? err.message : '삭제하지 못했습니다.');
      setDeleting(false);
    }
  }

  return (
    <dialog
      ref={ref}
      className='dialog'
      aria-labelledby='delete-title'
      onCancel={(e) => {
        // 삭제 중 닫기 방지
        e.preventDefault();
        if (!deleting) onClose();
      }}
      onClose={() => {
        // Esc 연속 입력은 브라우저가 강제로 닫음
        if (ref.current?.open) return;
        if (deleting) ref.current?.showModal();
        else onClose();
      }}>
      <h2 id='delete-title'>요청서를 삭제할까요?</h2>
      <p>삭제한 요청서는 되돌릴 수 없습니다.</p>
      {error && (
        <p className='dialog-error' role='alert'>
          {error}
        </p>
      )}
      <div className='dialog-actions'>
        <button type='button' disabled={deleting} onClick={onClose}>
          취소
        </button>
        <button
          ref={confirmRef}
          type='button'
          className='danger'
          disabled={deleting}
          onClick={handleDelete}>
          {deleting ? '삭제 중…' : '삭제'}
        </button>
      </div>
    </dialog>
  );
}
