import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import type { RequestDetail } from '../api/types.ts';
import DeleteDialog from '../components/DeleteDialog.tsx';
import Photo from '../components/Photo.tsx';
import { markDeleted } from '../deletedRequests.ts';
import { formatBudget, formatDate } from '../format.ts';
import { useRequestDetail } from '../hooks/useRequestDetail.ts';

export default function RequestDetailPage() {
  const { id = '' } = useParams();
  const { state } = useLocation();
  const { loading, detail, notFound } = useRequestDetail(id);

  // 이전 검색 주소
  const listPath: string = state?.from ?? '/search';

  if (loading && state?.preview) {
    return (
      <article className='detail'>
        <DetailHeader {...state.preview} />
        <p role='status'>불러오는 중…</p>
      </article>
    );
  }
  if (loading) {
    return (
      <p className='notice' role='status'>
        불러오는 중…
      </p>
    );
  }
  if (!detail) {
    return (
      <div className='notice' role='alert'>
        <p>
          {notFound
            ? '삭제되었거나 없는 요청서입니다.'
            : '요청서를 불러오지 못했습니다.'}
        </p>
        <Link to={listPath} className='button'>
          목록으로
        </Link>
      </div>
    );
  }
  return <Detail detail={detail} listPath={listPath} />;
}

interface HeaderProps {
  title: string;
  nickname: string;
  category?: RequestDetail['category'];
  isCompleted?: boolean;
}

function DetailHeader(props: HeaderProps) {
  const { title, nickname, category, isCompleted } = props;
  return (
    <header className='detail-header'>
      <p className='detail-category'>
        {/* 줄 높이 유지 */}
        {[category?.major, category?.sub].filter(Boolean).join(' › ') ||
          '\u00a0'}
        {isCompleted && <span className='badge'>거래 완료</span>}
      </p>
      <h1>{title}</h1>
      <p className='detail-author'>{nickname}</p>
    </header>
  );
}

interface DetailProps {
  detail: RequestDetail;
  listPath: string;
}

function Detail({ detail, listPath }: DetailProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);

  return (
    <article className='detail'>
      <DetailHeader {...detail} />

      <dl className='detail-info'>
        <div>
          <dt>예산</dt>
          <dd>{formatBudget(detail.minBudget, detail.maxBudget)}</dd>
        </div>
        {detail.dueDate && (
          <div>
            <dt>희망일</dt>
            <dd>{formatDate(detail.dueDate)}</dd>
          </div>
        )}
      </dl>

      {[...detail.images]
        .sort((a, b) => a.photo_order - b.photo_order)
        .map((image) => (
          <Photo
            key={image.photo_order}
            src={image.photo}
            alt={`요청 사진 ${image.photo_order}`}
            className='detail-photo'
          />
        ))}
      <p className='detail-content'>{detail.content}</p>

      <footer className='detail-actions'>
        <Link to={listPath} className='button'>
          목록으로
        </Link>
        {detail.isOwner && (
          <button
            type='button'
            className='button danger'
            onClick={() => setConfirming(true)}>
            삭제
          </button>
        )}
      </footer>

      {confirming && (
        <DeleteDialog
          requestId={detail.reformRequestId}
          onClose={() => setConfirming(false)}
          onDeleted={async () => {
            await markDeleted(queryClient, detail.reformRequestId);
            navigate(listPath, { replace: true });
          }}
        />
      )}
    </article>
  );
}
