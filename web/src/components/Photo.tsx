import { useState } from 'react';

interface Props {
  src: string | null;
  alt: string;
  className: string;
}

export default function Photo({ src, alt, className }: Props) {
  const [failed, setFailed] = useState(false);

  // 사진 없음
  if (!src || failed) return null;
  return (
    <img
      className={className}
      src={src}
      alt={alt}
      loading='lazy'
      onError={() => setFailed(true)}
    />
  );
}
