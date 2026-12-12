import { useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { Download, FolderOpen, GripHorizontal, Trash2, X } from 'lucide-react';
import { RunLog, RunResults } from './Panels';
import { completedTrials, type Run } from './experiment';

const storageKey = 'nef.run-history.v1';
export const historyLimit = 50;

export type RunRecord = Run & {
  id: string;
  name: string;
  startedAt: number;
  workflow: string;
  workflowRevision?: number;
  workflowId?: string;
};

export function readRunHistory(): RunRecord[] {
  try {
    const records: (RunRecord & { plan?: { steps?: Run['report']['steps']; total?: number }; step?: number })[] =
      JSON.parse(localStorage.getItem(storageKey) ?? '[]');
    return records.filter(record => record && typeof record.id === 'string' &&
      typeof record.name === 'string' && typeof record.workflow === 'string' &&
      Number.isFinite(record.startedAt) && (record.report || Array.isArray(record.plan?.steps)))
      .slice(0, historyLimit).map(({ plan, step, ...record }) => {
        if (record.report) return record;
        const steps = plan?.steps?.slice(0, step ?? 0) ?? [];
        return { ...record, legacy: true, status: record.status === 'running' ? 'stopped' : record.status,
          totalTrials: plan?.total ?? 0, completedTrials: steps.at(-1)?.completed ?? 0, report: { steps } };
      });
  } catch {
    return [];
  }
}

export function writeRunHistory(records: RunRecord[]) {
  localStorage.setItem(storageKey, JSON.stringify(records.slice(0, historyLimit)
    .map(record => record.legacy ? record : { ...record, report: {} })));
}

export function downloadWorkflow(workflow: string, name: string) {
  const url = URL.createObjectURL(new Blob([workflow], { type: 'application/json' }));
  const link = document.createElement('a');
  link.download = (name.trim() || 'workflow') + '.json';
  link.href = url;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const dateFormat = new Intl.DateTimeFormat('ru', {
  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

function projectId(record: RunRecord) {
  if (record.workflowId) return record.workflowId;
  try { return JSON.parse(record.workflow).id; } catch { return undefined; }
}

export function RunHistory({ records, workflowId, opened, toggle, compare, close, remove, loading, loadError }: {
  records: RunRecord[];
  workflowId: string;
  compare: (ids: string[]) => void;
  opened: string[];
  toggle: (id: string) => void;
  close: () => void;
  remove: (record: RunRecord, logsOnly: boolean) => Promise<void>;
  loading: boolean;
  loadError: string;
}) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [currentOnly, setCurrentOnly] = useState(false);
  const [revision, setRevision] = useState('');
  const [selected, setSelected] = useState(new Set<string>());
  const project = records.filter(record => projectId(record) === workflowId);
  const revisions = [...new Set(project.flatMap(record => record.workflowRevision ? [record.workflowRevision] : []))]
    .sort((a, b) => b - a);
  const visible = currentOnly ? project.filter(record => !revision || String(record.workflowRevision) === revision) : records;
  const chosen = visible.filter(record => selected.has(record.id));
  const all = !!visible.length && chosen.length === visible.length;

  function filter(current: boolean, version = '') {
    setCurrentOnly(current);
    setRevision(version);
    setSelected(new Set());
    setNotice('');
    setError('');
  }

  async function deleteSelected() {
    if (busy || !chosen.length || chosen.some(record => record.status === 'running')) return;
    if (!window.confirm('Удалить выбранные запуски (' + chosen.length + ') вместе с журналами, контрольными точками, метриками и файлами?')) return;
    setBusy(true);
    setNotice('');
    setError('');
    const failed = new Set<string>();
    for (const record of chosen) {
      try { await remove(record, false); } catch { failed.add(record.id); }
    }
    setSelected(failed);
    setBusy(false);
    setNotice('Удалено запусков · ' + (chosen.length - failed.size));
    if (failed.size) setError('Не удалось удалить ' + failed.size + '. Эти запуски остались выделенными.');
  }

  async function confirmDelete(record: RunRecord, logsOnly: boolean) {
    if (busy) return;
    const message = logsOnly ? `Очистить журнал запуска «${record.name}»? Метрики и файлы сохранятся.` :
      `Удалить запуск «${record.name}» вместе с журналом, контрольными точками, метриками и файлами?`;
    if (!window.confirm(message)) return;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      await remove(record, logsOnly);
      setNotice(logsOnly ? 'Журнал очищен.' : 'Запуск удалён.');
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Не удалось удалить запись.');
    } finally {
      setBusy(false);
    }
  }

  return <div className="panel-body history-list">
    <div className="history-tools">
      <div className="history-filters">
        <div className="tabs">
          <button disabled={busy} aria-pressed={!currentOnly} onClick={() => filter(false)}>Все запуски</button>
          <button disabled={busy} aria-pressed={currentOnly} onClick={() => filter(true)}>Текущая схема</button>
        </div>
        {currentOnly && <select aria-label="Версия схемы" disabled={busy} value={revision}
          onChange={event => filter(true, event.target.value)}>
          <option value="">Все версии</option>
          {revisions.map(value => <option key={value} value={value}>Версия {value}</option>)}
        </select>}
      </div>
      <div className="history-batch">
        <label><input type="checkbox" checked={all} disabled={busy || loading || !visible.length}
          ref={box => { if (box) box.indeterminate = chosen.length > 0 && !all; }}
          onChange={() => setSelected(new Set(all ? [] : visible.map(record => record.id)))}/>
          {chosen.length ? 'Выбрано ' + chosen.length + ' из ' + visible.length : 'Выбрать все · ' + visible.length}</label>
        {chosen.length > 0 && <>
          <button className="primary" disabled={busy || loading} onClick={() => compare(chosen.map(record => record.id))}>Открыть выбранные</button>
          <button className="danger" disabled={busy || loading || chosen.some(record => record.status === 'running')}
            onClick={() => void deleteSelected()}><Trash2/>Удалить</button>
        </>}
        {!chosen.length && !!opened.length && <button className="secondary" onClick={close}>К сравнению · {opened.length}</button>}
      </div>
      {chosen.some(record => record.status === 'running') && <small>Для удаления снимите выделение с активных запусков.</small>}
    </div>
    {loading && <small role="status">Загружаем историю…</small>}
    {(error || loadError) && <p className="error" role="alert">{error || loadError}</p>}
    {notice && <p role="status">{notice}</p>}
    {!records.length && !loading && <p>История появится после первого запуска.</p>}
    {!!records.length && !visible.length && !loading && <p>По выбранному фильтру запусков нет.</p>}
    {visible.map(record => <div className={'history-row' + (selected.has(record.id) ? ' picked' : '')} key={record.id}>
      <label className="history-choice">
        <input type="checkbox" disabled={busy || loading} checked={selected.has(record.id)}
          onChange={() => setSelected(previous => {
            const next = new Set(previous);
            if (next.has(record.id)) next.delete(record.id);
            else next.add(record.id);
            return next;
          })}/>
        <span><strong>{record.name}</strong>
        {record.workflowRevision && <span className="revision-tag">v{record.workflowRevision}</span>}
        <small>{dateFormat.format(record.startedAt)} · {completedTrials(record)}/{record.totalTrials} испытаний
          · {{ running: 'выполняется', done: 'завершён', stopped: 'остановлен', failed: 'ошибка' }[record.status]}
          {record.legacy && ' · старый демозапуск'}</small></span>
      </label>
      <div className="storage-actions">
        <button className="secondary" disabled={busy} aria-pressed={opened.includes(record.id)} onClick={() => toggle(record.id)}>
          {opened.includes(record.id) ? 'Скрыть' : 'Открыть'}
        </button>
        <button disabled={busy || loading || record.status === 'running'} onClick={() => void confirmDelete(record, true)}>
          Очистить журнал
        </button>
        <button className="danger" disabled={busy || loading || record.status === 'running'}
          aria-label={'Удалить запуск ' + record.name} title="Удалить запуск"
          onClick={() => void confirmDelete(record, false)}><Trash2 size={16}/></button>
      </div>
    </div>)}
  </div>;
}

export function RunWindow({ record, close, load, running, index, level, bringForward }: {
  record: RunRecord;
  close: () => void;
  load: () => void;
  running: boolean;
  index: number;
  level: number;
  bringForward: () => void;
}) {
  const [tab, setTab] = useState<'scores' | 'log'>('scores');
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  const windowRef = useRef<HTMLElement>(null);
  const drag = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  const title = record.name + (record.workflowRevision ? ' · v' + record.workflowRevision : '') + ' · ' + dateFormat.format(record.startedAt);

  function move(x: number, y: number) {
    const element = windowRef.current!;
    const parent = element.parentElement!;
    setPosition({
      x: Math.max(0, Math.min(x, parent.clientWidth - element.offsetWidth)),
      y: Math.max(0, Math.min(y, parent.clientHeight - element.offsetHeight)),
    });
  }

  function startMove(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || drag.current) return;
    const element = windowRef.current!;
    drag.current = { pointerId: event.pointerId, x: event.clientX - element.offsetLeft, y: event.clientY - element.offsetTop };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  const style = {
    '--window-column': index % 2, '--window-row': Math.floor(index / 2),
    '--window-x': position ? position.x + 'px' : undefined,
    '--window-y': position ? position.y + 'px' : undefined,
    zIndex: level,
  } as CSSProperties;
  return <section ref={windowRef} className={'run-window' + (position ? ' moved' : '')} role="dialog" aria-label={title}
    style={style} onPointerDown={bringForward} onFocus={bringForward}>
    <header className="panel-heading">
      <button className="window-grip" title="Перетащить окно" aria-label="Переместить окно. Используйте стрелки."
        onPointerDown={startMove}
        onPointerMove={event => {
          if (drag.current?.pointerId === event.pointerId)
            move(event.clientX - drag.current.x, event.clientY - drag.current.y);
        }}
        onLostPointerCapture={() => { drag.current = null; }}
        onKeyDown={event => {
          const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
            event.key as 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown'];
          if (!direction) return;
          event.preventDefault();
          const element = windowRef.current!;
          move(element.offsetLeft + direction[0] * 24, element.offsetTop + direction[1] * 24);
        }}>
        <GripHorizontal/>
      </button>
      <h2>{title}</h2>
      <button aria-label="Закрыть" onClick={close}><X size={18}/></button>
    </header>
    <div className="run-window-controls">
      <div className="tabs">
        <button aria-pressed={tab === 'scores'} onClick={() => setTab('scores')}>Метрики</button>
        <button aria-pressed={tab === 'log'} onClick={() => setTab('log')}>Журнал</button>
      </div>
      <button disabled={running || !record.workflow} title="Загрузить схему в редактор" aria-label="Загрузить схему в редактор" onClick={load}>
        <FolderOpen/>
      </button>
      <button disabled={!record.workflow} title="Скачать схему JSON" aria-label="Скачать схему JSON"
        onClick={() => downloadWorkflow(record.workflow, record.name)}><Download/></button>
    </div>
    <div className="run-window-content">
      {tab === 'log' ? <RunLog run={record}/> : <RunResults run={record}/>}
    </div>
  </section>;
}
