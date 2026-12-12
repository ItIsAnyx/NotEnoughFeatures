import { useCallback, useEffect, useRef, useState } from 'react';
import { requestJson } from './api';
import { serialize, type Graph } from './graph';

type Snapshot = { graph: Graph; preserve: boolean };
type Version = { revision: number; editable: boolean };

export function useAutosave(graph: Graph, enabled: boolean) {
  const preserve = useRef(false);
  const pending = useRef<Snapshot | null>(null);
  const inFlight = useRef(Promise.resolve());
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');

  const flush = useCallback(() => {
    const snapshot = pending.current;
    if (!snapshot) return inFlight.current;
    pending.current = null;
    inFlight.current = inFlight.current.then(async () => {
      try {
        const body = serialize(snapshot.graph);
        const path = '/api/workflows/' + encodeURIComponent(snapshot.graph.id) + '/current';
        await requestJson(path + (snapshot.preserve ? '?preserve=true' : ''), {
          method: 'PUT', body, keepalive: new Blob([body]).size < 60_000,
        });
        if (!pending.current) setStatus('saved');
      } catch {
        if (!pending.current) setStatus('error');
      }
    });
    return inFlight.current;
  }, []);

  function switchProject(keepLatest: boolean) {
    void flush();
    preserve.current = keepLatest;
    setStatus('idle');
  }

  function saveVersion() {
    const request = flush().then(() => requestJson<Version>('/api/workflows/' + encodeURIComponent(graph.id) + '/versions',
      { method: 'POST', body: serialize(graph) }));
    inFlight.current = request.then(() => {
      if (!pending.current) setStatus('saved');
    }, () => setStatus('error'));
    return request;
  }

  useEffect(() => {
    if (pending.current && (pending.current.graph.id !== graph.id || !enabled)) void flush();
    if (!enabled) return;
    pending.current = { graph, preserve: pending.current?.preserve ?? preserve.current };
    preserve.current = false;
    setStatus('saving');
    const timer = window.setTimeout(flush, 1500);
    return () => window.clearTimeout(timer);
  }, [enabled, graph, flush]);

  useEffect(() => {
    window.addEventListener('pagehide', flush);
    return () => window.removeEventListener('pagehide', flush);
  }, [flush]);

  return { status, flush, switchProject, saveVersion };
}
