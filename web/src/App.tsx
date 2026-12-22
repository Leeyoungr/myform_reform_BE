import { Link, Navigate, Route, Routes } from 'react-router';
import RequestDetailPage from './pages/RequestDetailPage.tsx';
import SearchPage from './pages/SearchPage.tsx';

export default function App() {
  return (
    <>
      <header>
        <Link to='/search'>내폼리폼</Link>
      </header>
      <main>
        <Routes>
          <Route path='/' element={<Navigate to='/search' replace />} />
          <Route path='/search' element={<SearchPage />} />
          <Route path='/requests/:id' element={<RequestDetailPage />} />
          <Route path='*' element={<p>없는 페이지입니다.</p>} />
        </Routes>
      </main>
    </>
  );
}
