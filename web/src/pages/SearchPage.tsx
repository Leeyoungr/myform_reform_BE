import { Link, useSearchParams } from 'react-router';
import type { SearchType } from '../api/types.ts';
import ExampleQueries from '../components/ExampleQueries.tsx';
import ResultItem from '../components/ResultItem.tsx';
import { useSearch } from '../hooks/useSearch.ts';
import { parseSearchParams, SEARCH_TABS, searchPath } from '../searchParams.ts';

export default function SearchPage() {
  const [params] = useSearchParams();
  const { query, type } = parseSearchParams(params);

  if (!query) {
    return (
      <div className='notice'>
        <p>찾고 싶은 리폼을 검색해 보세요.</p>
        <ExampleQueries type={type} />
      </div>
    );
  }
  return <SearchResults type={type} query={query} />;
}

function SearchResults({ type, query }: { type: SearchType; query: string }) {
  const { loading, page, more, loadMore, retry } = useSearch(type, query);

  return (
    <>
      <h1 className='search-heading'>
        <em>‘{query}’</em> 검색 결과
      </h1>

      <nav className='tabs' aria-label='검색 종류'>
        {SEARCH_TABS.map((tab) => (
          <Link
            key={tab.type}
            to={searchPath(tab.type, query)}
            aria-current={tab.type === type ? 'page' : undefined}>
            {tab.label}
            {tab.type === type && page && (
              <span className='count'>{page.totalCount}</span>
            )}
          </Link>
        ))}
      </nav>

      {loading && <Skeleton />}

      {!loading && !page && (
        <div className='notice' role='alert'>
          <p>검색 결과를 불러오지 못했습니다.</p>
          <button type='button' className='button' onClick={retry}>
            다시 시도
          </button>
        </div>
      )}

      {page?.results.length === 0 && (
        <div className='notice'>
          <p>검색 결과가 없습니다.</p>
          <p className='notice-sub'>이런 검색어는 어때요?</p>
          <ExampleQueries type={type} />
        </div>
      )}

      {page && page.results.length > 0 && (
        <>
          <ul className='results'>
            {page.results.map((result) => (
              <ResultItem key={result.id} result={result} query={query} />
            ))}
          </ul>
          {page.hasNextPage && (
            <div className='more'>
              {more === 'error' && (
                <p role='alert'>다음 결과를 불러오지 못했습니다.</p>
              )}
              <button
                type='button'
                className='button'
                disabled={more === 'loading'}
                onClick={loadMore}>
                {more === 'loading' ? '불러오는 중…' : '더 보기'}
              </button>
            </div>
          )}
        </>
      )}
    </>
  );
}

// 로딩 자리
function Skeleton() {
  return (
    <div role='status' aria-label='검색 중' className='results'>
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className='result skeleton'>
          <div className='result-body'>
            <i />
            <i />
            <i />
          </div>
          <span className='thumbnail' />
        </div>
      ))}
    </div>
  );
}
