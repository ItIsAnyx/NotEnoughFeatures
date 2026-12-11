import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useReactFlow, useViewport } from '@xyflow/react';
import { Maximize, Minus, Plus, SlidersHorizontal } from 'lucide-react';

export const minZoom = 0.1;
export const maxZoom = 2;
const clampZoom = (value: number) => Math.min(maxZoom, Math.max(minZoom, value));

export function Zoom({ fit }: { fit: () => void }) {
  const { zoom } = useViewport();
  const { getZoom, zoomTo } = useReactFlow();
  const [draft, setDraft] = useState<string | null>(null);
  const frame = useRef<number | null>(null);
  const held = useRef(false);

  function stop() {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
  }

  useEffect(() => {
    window.addEventListener('blur', stop);
    return () => {
      stop();
      window.removeEventListener('blur', stop);
    };
  }, []);

  function press(event: ReactPointerEvent<HTMLButtonElement>, direction: number) {
    if (event.button !== 0 || !event.isPrimary) return;
    stop();
    held.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
    const started = performance.now();
    const initial = getZoom();
    function tick(now: number) {
      const elapsed = now - started - 230;
      if (elapsed >= 0) {
        held.current = true;
        const next = clampZoom(initial * Math.exp(direction * (elapsed + 80) / 850));
        void zoomTo(next);
        if (next === minZoom || next === maxZoom) {
          frame.current = null;
          return;
        }
      }
      frame.current = requestAnimationFrame(tick);
    }
    frame.current = requestAnimationFrame(tick);
  }

  function apply() {
    if (draft === null) return;
    const value = draft.trim().replace(/%$/, '').replace(',', '.');
    const parsed = Number(value);
    if (value && Number.isFinite(parsed)) void zoomTo(clampZoom(parsed / 100), { duration: 130 });
    setDraft(null);
  }

  function button(direction: number) {
    const title = direction > 0 ? 'Увеличить' : 'Уменьшить';
    const Icon = direction > 0 ? Plus : Minus;
    return <button title={title} aria-label={title} className="zoom-step"
      onPointerDown={event => press(event, direction)} onPointerUp={stop} onPointerCancel={stop} onLostPointerCapture={stop}
      onClick={event => {
        if (!held.current || event.detail === 0)
          void zoomTo(clampZoom(getZoom() * Math.exp(direction * 0.14)), { duration: 130 });
        held.current = false;
      }}><Icon/></button>;
  }

  return <div className="dock zoom">
    {button(-1)}
    <label className="zoom-value">
      <input aria-label="Масштаб в процентах" inputMode="decimal" value={draft ?? String(Math.round(zoom * 100))}
        onFocus={event => { setDraft(String(Math.round(getZoom() * 100))); event.currentTarget.select(); }}
        onChange={event => setDraft(event.target.value)} onBlur={apply}
        onKeyDown={event => {
          if (event.key === 'Enter') event.currentTarget.blur();
          if (event.key === 'Escape') { event.stopPropagation(); setDraft(null); }
        }}/>
      <span aria-hidden="true">%</span>
    </label>
    {button(1)}
    <i/><button title="Вписать в экран" aria-label="Вписать в экран" onClick={fit}><Maximize/></button>
  </div>;
}

export const defaultDisplay = { hideNodes: false, hideEdges: false, hideMarkers: false };
export type DisplayOptions = typeof defaultDisplay;
const displayKey = 'nef.canvas.display';
const toggles = [
  ['hideNodes', 'Скрыть подписи блоков'],
  ['hideEdges', 'Скрыть подписи связей'],
  ['hideMarkers', 'Скрыть метки старта, финиша и незадействованных блоков'],
] as const;

export function readDisplay(): DisplayOptions {
  try {
    const saved = JSON.parse(localStorage.getItem(displayKey) ?? '{}');
    return Object.fromEntries(toggles.map(([key]) => [key, saved?.[key] === true])) as DisplayOptions;
  } catch {
    return defaultDisplay;
  }
}

export function GraphDisplay({ options, change }: { options: DisplayOptions; change: (next: DisplayOptions) => void }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function dismiss(event: PointerEvent) {
      if (ref.current?.open && !ref.current.contains(event.target as Node)) ref.current.open = false;
    }
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, []);

  function toggle(key: keyof DisplayOptions, value: boolean) {
    const next = { ...options, [key]: value };
    change(next);
    try { localStorage.setItem(displayKey, JSON.stringify(next)); } catch { /* Optional display preference. */ }
  }

  return <details className="graph-display" ref={ref} onKeyDown={event => {
    if (event.key === 'Escape' && ref.current?.open) {
      event.stopPropagation();
      ref.current.open = false;
      ref.current.querySelector('summary')?.focus();
    }
  }}>
    <summary title="Настройки графа" aria-label="Настройки графа"><SlidersHorizontal size={17}/></summary>
    <div className="menu display-menu">
      {toggles.map(([key, title]) => <label key={key}>
        <input type="checkbox" checked={options[key]} onChange={event => toggle(key, event.target.checked)}/>{title}
      </label>)}
    </div>
  </details>;
}
