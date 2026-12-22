import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { search } from '../api/requests.ts';
import type { SearchPage as SearchPageData } from '../api/types.ts';

// 요청서 검색
export default function SearchPage() {
  const [query, setQuery] = useState('');
  const [data, setData] = useState<SearchPageData | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!query.trim()) return;
    setError(null);
    try {
      setData(await search('REQUEST', query.trim()));
    } catch (err) {
      setData(null);
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <>
      <h1>요청서 검색</h1>
      <form onSubmit={handleSubmit}>
        <input
          type='search'
          aria-label='검색어'
          placeholder='예: 유니폼'
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button type='submit'>검색</button>
      </form>
      {error && <p role='alert'>{error}</p>}
      {data && (
        <>
          <p>총 {data.totalCount}건</p>
          <ul>
            {data.results.map((r) => (
              <li key={r.id}>
                <Link to={`/requests/${r.id}`}>{r.title}</Link> · {r.authorName}
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
