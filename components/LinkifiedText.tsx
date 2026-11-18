"use client";
import { memo, useMemo } from "react";
import { textLinks } from "../shared/textLinks";
export default memo(function LinkifiedText({ text, inherit = false }: { text: string; inherit?: boolean }) {
  const parts = useMemo(() => textLinks(text), [text]);
  return <>{parts.map((part,index) => part.href ? <a key={index} href={part.href} target="_blank" rel="noopener noreferrer" onClick={event => event.stopPropagation()} style={{ color: inherit ? 'inherit' : 'var(--theme-accent-blue, #2563eb)', textDecoration: 'underline', fontWeight: 600, overflowWrap: 'anywhere' }}>{part.text}</a> : part.text)}</>;
});
