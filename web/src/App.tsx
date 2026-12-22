import { Link, Navigate, Route, Routes } from 'react-router';
import SearchForm from './components/SearchForm.tsx';
import RequestDetailPage from './pages/RequestDetailPage.tsx';
import SearchPage from './pages/SearchPage.tsx';

export default function App() {
  return (
    <>
      <header className='header'>
        <div className='header-inner'>
          <Link to='/search' className='logo'>
            내폼리폼
          </Link>
          <SearchForm />
        </div>
      </header>
      <main className='main'>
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
