import { useCallback, useEffect, useRef, useState } from 'react';
import { requestJson } from './api';
import { serialize, type Graph } from './graph';

type Snapshot = { id: string; body: string };

export function useDraft(graph: Graph, enabled: boolean) {
  const body = enabled ? serialize(graph) : null;
  const pending = useRef<Snapshot | null>(null);
  const inFlight = useRef(Promise.resolve());
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');

  const flush = useCallback(() => {
    const snapshot = pending.current;
    if (!snapshot) return inFlight.current;
    pending.current = null;
    inFlight.current = inFlight.current.then(async () => {
      try {
        await requestJson('/api/drafts/' + encodeURIComponent(snapshot.id), {
          method: 'PUT', body: snapshot.body,
          keepalive: new Blob([snapshot.body]).size < 60_000,
        });
        if (!pending.current) setStatus('saved');
      } catch {
        if (!pending.current) setStatus('error');
      }
    });
    return inFlight.current;
  }, []);

  useEffect(() => {
    if (pending.current && (pending.current.id !== graph.id || body === null)) flush();
    if (body === null) return;
    pending.current = { id: graph.id, body };
    setStatus('saving');
    const timer = window.setTimeout(flush, 1500);
    return () => window.clearTimeout(timer);
  }, [body, graph.id, flush]);

  useEffect(() => {
    window.addEventListener('pagehide', flush);
    return () => window.removeEventListener('pagehide', flush);
  }, [flush]);

  return { status, flush };
}
