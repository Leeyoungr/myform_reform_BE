import type { FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { parseSearchParams, searchPath } from '../searchParams.ts';

export default function SearchForm() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { query, type } = parseSearchParams(params);

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const q = String(new FormData(e.currentTarget).get('q')).trim();
    if (q) navigate(searchPath(type, q));
  }

  return (
    <form className='search-form' role='search' onSubmit={handleSubmit}>
      {/* 주소와 입력값 동기화 */}
      <input
        key={query}
        name='q'
        type='search'
        aria-label='검색어'
        placeholder='검색어 입력'
        defaultValue={query}
      />
      <button type='submit' aria-label='검색'>
        <svg viewBox='0 0 24 24' aria-hidden='true'>
          <circle cx='10.5' cy='10.5' r='6.5' />
          <path d='m15.5 15.5 5 5' />
        </svg>
      </button>
    </form>
  );
}
