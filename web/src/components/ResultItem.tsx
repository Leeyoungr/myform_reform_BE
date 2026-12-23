import { Link, useLocation } from 'react-router';
import type { SearchResult } from '../api/types.ts';
import { formatDate, formatPrice } from '../format.ts';
import { usePrefetchDetail } from '../hooks/usePrefetchDetail.ts';
import Highlight from './Highlight.tsx';
import Photo from './Photo.tsx';

interface Props {
  result: SearchResult;
  query: string;
}

export default function ResultItem({ result, query }: Props) {
  const { pathname, search } = useLocation();
  const prefetchHandlers = usePrefetchDetail(result.id);
  const isRequest = result.type === 'REQUEST';
  const title = <Highlight text={result.title ?? ''} query={query} />;

  return (
    <li className='result'>
      <div className='result-body'>
        <p className='result-author'>
          {result.authorName}
          {!isRequest && <span className='badge'>상세 준비 중</span>}
        </p>
        <h2 className='result-title'>
          {/* 상세 화면은 요청서만 */}
          {isRequest ? (
            <Link
              to={`/requests/${result.id}`}
              state={{
                from: pathname + search,
                preview: { title: result.title, nickname: result.authorName }
              }}
              {...prefetchHandlers}>
              {title}
            </Link>
          ) : (
            title
          )}
        </h2>
        <p className='result-content'>
          <Highlight text={result.content ?? ''} query={query} />
        </p>
        <p className='result-meta'>
          <strong>{formatPrice(result)}</strong>
          {!isRequest && (
            <span>
              {result.reviewCount > 0
                ? `★ ${result.avgStar} (${result.reviewCount})`
                : '후기 없음'}
            </span>
          )}
          {result.createdAt && <span>{formatDate(result.createdAt)}</span>}
        </p>
      </div>
      <Photo src={result.imageUrl} alt='' className='thumbnail' />
    </li>
  );
}
