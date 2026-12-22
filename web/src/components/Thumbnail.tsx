import { useState } from 'react';

export default function Thumbnail({ src }: { src: string | null }) {
  const [failed, setFailed] = useState(false);

  if (src && !failed) {
    return (
      <img
        className='thumbnail'
        src={src}
        alt=''
        loading='lazy'
        onError={() => setFailed(true)}
      />
    );
  }
  // 대체 이미지
  return (
    <span className='thumbnail thumbnail-empty'>
      <svg viewBox='0 0 24 24' aria-hidden='true'>
        <path d='M8 4 3 7l2 4 2-1v10h10V10l2 1 2-4-5-3a4 4 0 0 1-8 0Z' />
      </svg>
    </span>
  );
}
