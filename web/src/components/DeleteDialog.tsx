import { useEffect, useRef, useState } from 'react';
import { deleteRequest } from '../api/requests.ts';

interface Props {
  requestId: string;
  onClose: () => void;
  onDeleted: () => void;
}

// 삭제 확인 창
export default function DeleteDialog({ requestId, onClose, onDeleted }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  async function handleDelete() {
    setDeleting(true);
    setError(null);
    try {
      await deleteRequest(requestId);
      onDeleted();
    } catch (err) {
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
