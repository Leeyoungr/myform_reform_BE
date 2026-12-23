import { Link } from 'react-router';
import type { SearchType } from '../api/types.ts';
import { searchPath } from '../searchParams.ts';

const EXAMPLES = ['유니폼', '크롭', '에코백', '레플리카'];

// 추천 검색어
export default function ExampleQueries({ type }: { type: SearchType }) {
  return (
    <ul className='examples' aria-label='추천 검색어'>
      {EXAMPLES.map((query) => (
        <li key={query}>
          <Link to={searchPath(type, query)}>{query}</Link>
        </li>
      ))}
    </ul>
  );
}
