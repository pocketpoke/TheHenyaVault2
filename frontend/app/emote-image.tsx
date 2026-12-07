'use client';

import { useState } from 'react';

export default function EmoteImage({ src, text }: { src: string; text: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return text;
  return <img className="chat-emote" src={src} alt={text} title={text}
    decoding="async" onError={() => setFailed(true)} />;
}
