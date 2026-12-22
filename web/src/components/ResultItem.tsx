import { Link } from 'react-router';
import type { SearchResult } from '../api/types.ts';
import { formatDate, formatPrice } from '../format.ts';
import Highlight from './Highlight.tsx';
import Thumbnail from './Thumbnail.tsx';

interface Props {
  result: SearchResult;
  query: string;
}

export default function ResultItem({ result, query }: Props) {
  const isRequest = result.type === 'REQUEST';
  const title = <Highlight text={result.title ?? ''} query={query} />;

  return (
    <li className='result'>
      <div className='result-body'>
        <p className='result-author'>{result.authorName}</p>
        <h2 className='result-title'>
          {/* 상세 화면은 요청서만 */}
          {isRequest ? (
            <Link to={`/requests/${result.id}`}>{title}</Link>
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
              ★ {result.avgStar} ({result.reviewCount})
            </span>
          )}
          {result.createdAt && <span>{formatDate(result.createdAt)}</span>}
        </p>
      </div>
      <Thumbnail src={result.imageUrl} />
    </li>
  );
}
