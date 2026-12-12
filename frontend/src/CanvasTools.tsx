import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useReactFlow, useViewport } from '@xyflow/react';
import { ChevronDown, Flag, Maximize, Minus, Play, Plus, RotateCcw, SlidersHorizontal } from 'lucide-react';
import type { Boundaries, Graph } from './graph';

export const minZoom = 0.1;
export const maxZoom = 2;
const clampZoom = (value: number) => Math.min(maxZoom, Math.max(minZoom, value));

// One overlay outside the zoomed viewport keeps text legible at any graph scale.
export function CanvasTooltip() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const tip = ref.current!;
    const canvas = tip.parentElement!;
    let anchor: HTMLElement | null = null;
    let timer: number | undefined;
    function hide() {
      window.clearTimeout(timer);
      anchor = null;
      tip.hidden = true;
    }
    function show(event: Event) {
      const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-tip]') : null;
      if (!target?.dataset.tip || anchor === target || (event instanceof PointerEvent && event.buttons)) return;
      hide();
      anchor = target;
      timer = window.setTimeout(() => {
        if (!target.isConnected || !target.dataset.tip) return hide();
        tip.textContent = target.dataset.tip;
        tip.classList.toggle('tip-error', target.classList.contains('failure'));
        tip.hidden = false;
        const rect = target.getBoundingClientRect();
        const x = (rect.left + rect.right - tip.offsetWidth) / 2;
        const y = rect.top - tip.offsetHeight - 10;
        tip.style.left = Math.max(8, Math.min(x, window.innerWidth - tip.offsetWidth - 8)) + 'px';
        tip.style.top = Math.max(8, y > 8 ? y : Math.min(rect.bottom + 10, window.innerHeight - tip.offsetHeight - 8)) + 'px';
      }, 180);
    }
    function leave(event: MouseEvent | FocusEvent) {
      if (anchor && (!(event.relatedTarget instanceof Node) || !anchor.contains(event.relatedTarget))) hide();
    }
    canvas.addEventListener('pointerover', show);
    canvas.addEventListener('pointerout', leave);
    canvas.addEventListener('focusin', show);
    canvas.addEventListener('focusout', leave);
    canvas.addEventListener('pointerdown', hide, true);
    canvas.addEventListener('wheel', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      hide();
      canvas.removeEventListener('pointerover', show);
      canvas.removeEventListener('pointerout', leave);
      canvas.removeEventListener('focusin', show);
      canvas.removeEventListener('focusout', leave);
      canvas.removeEventListener('pointerdown', hide, true);
      canvas.removeEventListener('wheel', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, []);
  return <div ref={ref} role="tooltip" className="canvas-tip" hidden/>;
}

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

function useDismissMenu() {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function dismiss(event: PointerEvent) {
      if (ref.current?.open && !ref.current.contains(event.target as Node)) ref.current.open = false;
    }
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, []);
  return ref;
}

export function RunOptions({ graph, resume, onResume, onBounds, disabled, required }: {
  graph: Graph; resume: boolean; disabled: boolean; required: number;
  onResume: (value: boolean) => void; onBounds: (value?: Boundaries) => void;
}) {
  const ref = useDismissMenu();
  return <details className="graph-display run-options" ref={ref} onKeyDown={event => {
    if (event.key === 'Escape' && ref.current?.open) {
      event.stopPropagation();
      ref.current.open = false;
      ref.current.querySelector('summary')?.focus();
    }
  }}>
    <summary title="Параметры запуска" aria-label="Параметры запуска"><ChevronDown size={16}/></summary>
    <div className="menu display-menu launch-menu">
      <strong>Параметры запуска</strong>
      <label className="resume-toggle"><input type="checkbox" checked={resume} disabled={disabled}
        onChange={event => onResume(event.target.checked)}/>Запуск с точки останова</label>
      <small>После ошибки или остановки используем готовые результаты последнего прерванного запуска этой схемы. Изменённые блоки и зависимые от них шаги выполнятся заново.</small>
      {(['starts', 'finishes'] as const).map(key => {
        const points = graph.boundaries?.[key];
        return <label key={key} className="boundary-select">
          {key === 'starts' ? <><Play/>Старт</> : <><Flag/>Финиш</>}
          <select disabled={disabled} value={!points ? 'auto' : points.length === 1 ? points[0] : 'custom'}
            onChange={event => {
              const next = { ...graph.boundaries };
              if (event.target.value === 'auto') delete next[key];
              else next[key] = [event.target.value];
              onBounds(next.starts || next.finishes ? next : undefined);
            }}>
            <option value="auto">Автоматически</option>
            {points && points.length !== 1 && <option disabled value="custom">{points.length ? 'Выбрано · ' + points.length : 'Не задан'}</option>}
            {graph.nodes.map(node => <option key={node.id} value={node.id}>{node.data.label}</option>)}
          </select>
        </label>;
      })}
      <small>{required ? 'Блоки до старта и входные ветки берутся из предыдущего запуска · ' + required + '. ' : ''}
        Старт и финиш входят в запуск. Ветки вне выбранного пути пропускаются.</small>
      <button disabled={disabled || (!graph.boundaries && !resume)} onClick={() => {
        if (graph.boundaries) onBounds();
        onResume(false);
      }}><RotateCcw/>Сбросить параметры</button>
    </div>
  </details>;
}

export function GraphDisplay({ options, change }: { options: DisplayOptions; change: (next: DisplayOptions) => void }) {
  const ref = useDismissMenu();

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
