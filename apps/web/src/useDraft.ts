import { useEffect, useState } from 'react';
export function useDraft(key: string) {
  const [text, setText] = useState(() => { try { return sessionStorage.getItem(key) ?? ''; } catch { return ''; } });
  useEffect(() => { try { sessionStorage.setItem(key, text); } catch { /* Browser storage may be disabled. */ } }, [key, text]);
  return [text, setText] as const;
}
