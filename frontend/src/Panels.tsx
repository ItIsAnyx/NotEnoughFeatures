import { ArrowDown, ArrowUp, Check, ChevronDown, Copy, Download, FileUp, PackagePlus, Plus, Trash2, Unplug, X, CircleAlert, Play, FileSpreadsheet } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Connection, Edge } from '@xyflow/react';
import { blockPorts, catalog, caption, changeVariant, connectionError, families, familyFor, fieldError, portTypes,
  type Block, type Graph, type Kind, type Port } from './graph';
import { Glyph } from './Glyph';
import { completedTrials, type Dataset, type Measurement, type Plan, type Run } from './experiment';

export function Heading({ title, close }: { title: string; close: () => void }) {
  return <header className="panel-heading"><h2>{title}</h2>
    <button aria-label="Закрыть" onClick={close}><X size={18}/></button></header>;
}

export function Library({ add, importPlugin }: { add: (kind: Kind) => void; importPlugin: () => void }) {
  const [search, setSearch] = useState('');
  const query = search.toLowerCase().trim();
  const options = families.filter(({ title, variants }) => variants.length &&
    [title, ...variants.map(kind => catalog[kind].title + ' ' + kind)].some(value => value.toLowerCase().includes(query)));
  return <div className="panel-body">
    <input type="search" autoFocus placeholder="Поиск блоков" aria-label="Поиск блоков" value={search} onChange={e => setSearch(e.target.value)}/>
    <div className="library">
      {options.map(({ title, variants }) => <details className="library-family" key={title} open={query ? true : undefined}>
        <summary><Glyph kind={variants[0]}/><span>{title}</span><ChevronDown size={16}/></summary>
        <div className="library-items">
          {variants.filter(kind => !query || title.toLowerCase().includes(query) ||
            (catalog[kind].title + ' ' + kind).toLowerCase().includes(query)).map(kind =>
            <button key={kind} onClick={() => add(kind)}><span>{catalog[kind].title}</span><Plus size={16}/></button>)}
        </div>
      </details>)}
      {!options.length && <p>Совпадений нет</p>}
    </div>
    <button className="secondary wide" onClick={importPlugin}><PackagePlus size={17}/>Импорт плагинов</button>
  </div>;
}

type InspectorProps = {
  graph: Graph; node: Block; run: Run | null; change: (data: Block['data']) => void;
  remove: () => void; duplicate: () => void; detach: (id: string) => void;
  connect: (from: Block, port: string, out: string) => void; addDataset: () => void;
  openTable: () => void; chooseFile: () => void; reorder: (id: string, direction: -1 | 1) => void;
};

function PromptFile({ apply }: { apply: (text: string) => void }) {
  const fileInput = useRef<HTMLInputElement>(null);
  const applyRef = useRef(apply);
  applyRef.current = apply;
  const request = useRef(0);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  useEffect(() => () => { request.current += 1; }, []);

  async function load(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const id = ++request.current;
    try {
      if (!/\.(md|markdown)$/i.test(file.name)) throw new Error('Выберите файл .md или .markdown');
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      if (!text.trim()) throw new Error('В файле нет текста промпта');
      if (id !== request.current) return;
      applyRef.current(text);
      setNotice({ text: 'Загружен ' + file.name + '. Текст можно редактировать ниже.' });
    } catch (error) {
      if (id !== request.current) return;
      setNotice({ error: true, text: error instanceof TypeError ? 'Сохраните Markdown в кодировке UTF-8' :
        error instanceof Error ? error.message : 'Не удалось прочитать файл' });
    }
  }

  return <>
    <input ref={fileInput} type="file" accept=".md,.markdown,text/markdown" hidden
      onChange={event => void load(event.currentTarget)}/>
    <button className="secondary wide" onClick={() => fileInput.current?.click()}><FileUp size={16}/>Загрузить Markdown</button>
    {notice && <small className={notice.error ? 'error' : 'subtle'} role="status">{notice.text}</small>}
  </>;
}

export function Inspector({ graph, node, run, change, remove, duplicate, detach, connect, addDataset, openTable, chooseFile, reorder }: InspectorProps) {
  const data = node.data;
  const def = catalog[data.kind];
  const { inputs, outputs } = blockPorts(data.kind);
  const family = familyFor(data.kind);
  return <div className="panel-body inspector">
    <div className="identity"><Glyph kind={data.kind}/><strong>{family.title}</strong></div>
    {family.switchable !== false && family.variants.length > 1 && <label>Реализация
      <select value={data.kind} onChange={event => change(changeVariant(data, event.target.value as Kind))}>
        {family.variants.map(kind => <option value={kind} key={kind}>{catalog[kind].title}</option>)}
      </select>
    </label>}
    {def.description && <p className="subtle">{def.description}</p>}
    <label>Название блока<input value={data.label} maxLength={64} onChange={e => change({ ...data, label: e.target.value })}/></label>
    {data.kind === 'systemPrompt' && <PromptFile key={node.id}
      apply={text => change({ ...data, config: { ...data.config, text } })}/>}
    {def.fields.map(field => {
      if (field.key === 'category_order' && data.kind === 'cast' && data.config.type !== 'Порядковая категория') return null;
      const value = data.config[field.key];
      const update = (next: typeof value) => change({ ...data, config: { ...data.config, [field.key]: next } });
      const error = fieldError(field, value);
      if (field.multi && field.choices) {
        const selected = String(value).split(',');
        return <fieldset className="metric-options" key={field.key}>
          <legend>{field.label}</legend>
          {field.choices.map(name => <label key={name}>
            <input type="checkbox" checked={selected.includes(name)}
              onChange={event => update(field.choices!.filter(key =>
                key === name ? event.target.checked : selected.includes(key)).join(','))}/>
            {name}
          </label>)}
          {error && <small className="error">{error}</small>}
        </fieldset>;
      }
      if (field.multiline) return <label key={field.key}>{field.label}
        <textarea value={String(value ?? '')} rows={data.kind === 'systemPrompt' ? 8 : 3}
          placeholder={field.key === 'category_order' ? 'Низкий\nСредний\nВысокий' : undefined}
          onChange={event => update(event.target.value)} aria-invalid={!!error}/>
        {error && <small className="error">{error}</small>}
      </label>;
      if (field.choices) return <label key={field.key}>{field.label}
        <select value={String(value)} onChange={event => update(event.target.value)}>
          {field.choices.map(option => <option key={option} value={option}>{option}</option>)}
        </select>
      </label>;
      if (typeof field.initial === 'boolean') return <label className="toggle" key={field.key}>{field.label}
        <input type="checkbox" checked={!!value} onChange={e => update(e.target.checked)}/></label>;
      const numeric = typeof field.initial !== 'string';
      return <label key={field.key}>{field.label}
        <input type={numeric ? 'number' : 'text'} min={Number.isFinite(field.min) ? field.min : undefined} max={field.max} step={field.decimal ? 'any' : 1}
          value={String(value ?? '')} placeholder={field.initial === null ? 'Автоматически' : ''}
          onChange={e => update(numeric && e.target.value ? e.target.valueAsNumber :
            numeric && field.initial === null ? null : e.target.value)} aria-invalid={!!error}/>
        {error && <small className="error">{error}</small>}
      </label>;
    })}
    {inputs.length > 0 && <h3>Входы</h3>}
    {inputs.map(port => {
      const links = graph.edges.filter(e => e.target === node.id && e.targetHandle === port.name);
      const choices = graph.nodes.flatMap(source => blockPorts(source.data.kind).outputs
        .filter(out => !connectionError(graph, {
          source: source.id, target: node.id, sourceHandle: out.name, targetHandle: port.name,
        }))
        .map(out => ({ source, out })));
      return <div className="port-list" key={port.name}>
        <span>{port.label}{port.many ? ' · несколько связей' : ''}{port.optional ? ' · опционально' : ''}</span>
        <small>{portTypes(port)}</small>
        {port.ordered && <small>{links.length ? 'Порядок сверху вниз. Подключённые промпты заменяют запасной.' :
          'Если ничего не подключено, используется запасной промпт из настроек блока.'}</small>}
        {links.map((link, index) => {
          const from = graph.nodes.find(n => n.id === link.source)!;
          return <div className="link-row" key={link.id}>
            {port.ordered && <code>{index + 1}</code>}
            <Glyph kind={from.data.kind}/><span>{from.data.label}<small>{data.kind === 'table'
              ? blockPorts(from.data.kind).outputs.find(out => out.name === link.sourceHandle)?.label
              : caption(from.data)}</small></span>
            <div className="link-actions">
              {port.ordered && <>
                <button title="Выше" aria-label={'Поднять промпт ' + (index + 1)} disabled={index === 0}
                  onClick={() => reorder(link.id, -1)}><ArrowUp size={15}/></button>
                <button title="Ниже" aria-label={'Опустить промпт ' + (index + 1)} disabled={index === links.length - 1}
                  onClick={() => reorder(link.id, 1)}><ArrowDown size={15}/></button>
              </>}
              <button title="Отключить" aria-label={'Отключить ' + from.data.label} onClick={() => detach(link.id)}><Unplug size={16}/></button>
            </div>
          </div>;
        })}
        {(!links.length || port.many) && choices.length > 0 && <select aria-label={'Подключить · ' + port.label} value=""
          onChange={e => {
            const choice = choices[Number(e.target.value)];
            connect(choice.source, port.name, choice.out.name);
          }}>
          <option value="" disabled>Подключить…</option>
          {choices.map(({ source, out }, i) => <option key={source.id + out.name} value={i}>{source.data.label} · {data.kind === 'table' ? out.label : caption(source.data)}</option>)}
        </select>}
        {!links.length && !choices.length && <small>Нет подключений</small>}
      </div>;
    })}
    {data.kind === 'dataset' && <button className="secondary wide" onClick={chooseFile}><FileSpreadsheet size={16}/>Выбрать CSV</button>}
    {data.kind === 'save' && <RunFiles run={run} nodeId={node.id}/>}
    {data.kind === 'table' && <button className="secondary wide" onClick={openTable}><FileSpreadsheet size={16}/>Открыть таблицу</button>}
    {outputs.length > 0 && <h3>Выходы</h3>}
    {outputs.map(port => <div className="port-list" key={port.name}>
      <span>{port.label}{port.many ? ' · коллекция' : ''}{port.optional ? ' · опционально' : ''}</span>
      <small>{portTypes(port)}</small>
    </div>)}
    {(data.kind === 'target' || data.kind === 'dataset') &&
      <button className="secondary wide" onClick={addDataset}><Plus size={16}/>Ещё датасет</button>}
    <div className="actions"><button className="secondary" onClick={duplicate}><Copy size={15}/>Дублировать</button>
      <button className="danger" onClick={remove}><Trash2 size={15}/>Удалить</button></div>
  </div>;
}

function Contract({ port }: { port: Port }) {
  return <dl className="port-contract">
    <div><dt>Имя порта</dt><dd><code>{port.name}</code></dd></div>
    <div><dt>Типы данных</dt><dd><code>{portTypes(port)}</code></dd></div>
    <div><dt>Кардинальность</dt><dd>{port.many ? 'Коллекция' : 'Один элемент'}</dd></div>
    {port.ordered && <div><dt>Порядок</dt><dd>Настраивается на входе блока</dd></div>}
    <div><dt>Обязательность</dt><dd>{port.optional ? 'Опциональный' : 'Обязательный'}</dd></div>
  </dl>;
}

export function EdgeInspector({ edge, graph, update, remove }: {
  edge: Edge; graph: Graph; update: (link: Connection) => void; remove: () => void;
}) {
  const source = graph.nodes.find(node => node.id === edge.source)!;
  const target = graph.nodes.find(node => node.id === edge.target)!;
  const output = blockPorts(source.data.kind).outputs.find(port => port.name === edge.sourceHandle);
  const input = blockPorts(target.data.kind).inputs.find(port => port.name === edge.targetHandle);
  if (!input || !output) return <div className="panel-body">
    <p>Порт отсутствует в текущем контракте блока.</p>
    <button className="danger" onClick={remove}><Trash2 size={16}/>Удалить связь</button>
  </div>;
  const base = { source: edge.source, target: edge.target, sourceHandle: output.name, targetHandle: input.name };
  const rest = { ...graph, edges: graph.edges.filter(item => item.id !== edge.id) };
  const outputs = graph.nodes.flatMap(node => blockPorts(node.data.kind).outputs.map(port =>
    ({ node, port, link: { ...base, source: node.id, sourceHandle: port.name } })))
    .filter(option => !connectionError(rest, option.link));
  const inputs = graph.nodes.flatMap(node => blockPorts(node.data.kind).inputs.map(port =>
    ({ node, port, link: { ...base, target: node.id, targetHandle: port.name } })))
    .filter(option => !connectionError(rest, option.link));
  return <div className="panel-body">
    <label>Откуда идёт связь
      <select value={source.id + ':' + output.name}
        onChange={event => { const next = outputs.find(i => i.node.id + ':' + i.port.name === event.target.value); if (next) update(next.link); }}>
        {outputs.map(({ node, port }) => <option key={node.id + ':' + port.name}
          value={node.id + ':' + port.name}>{node.data.label} · {port.label}</option>)}
      </select>
    </label>
    <Contract port={output}/>
    <label>Куда идёт связь
      <select value={target.id + ':' + input.name}
        onChange={event => { const next = inputs.find(i => i.node.id + ':' + i.port.name === event.target.value); if (next) update(next.link); }}>
        {inputs.map(({ node, port }) => <option key={node.id + ':' + port.name}
          value={node.id + ':' + port.name}>{node.data.label} · {port.label}</option>)}
      </select>
    </label>
    <Contract port={input}/>
    <button className="danger" onClick={remove}><Trash2 size={16}/>Удалить связь</button>
  </div>;
}

export function NodeConnections({ node, graph, connect }: { node: Block; graph: Graph; connect: (link: Connection) => void }) {
  const [picked, setPicked] = useState('');
  const choices = graph.nodes.flatMap(other => [[node, other], [other, node]].flatMap(([source, target]) =>
    blockPorts(source.data.kind).outputs.flatMap(output => blockPorts(target.data.kind).inputs.map(input => ({
      source, target, output, input,
      link: { source: source.id, target: target.id, sourceHandle: output.name, targetHandle: input.name },
    }))))).filter(choice => !connectionError(graph, choice.link));
  const keyOf = ({ link }: typeof choices[number]) => [link.source, link.sourceHandle, link.target, link.targetHandle].join(':');
  const current = choices.find(choice => keyOf(choice) === picked);
  return <div className="panel-body">
    <strong>{node.data.label}</strong>
    {!choices.length ? <p>Свободных совместимых подключений нет.</p> : <label>Совместимые порты
      <select value={current ? picked : ''} onChange={event => setPicked(event.target.value)}>
        <option value="" disabled>Выберите связь</option>
        {choices.map(choice => <option key={keyOf(choice)} value={keyOf(choice)}>
          {choice.source.data.label} · {choice.output.label} → {choice.target.data.label} · {choice.input.label}
        </option>)}
      </select>
    </label>}
    {current && <button className="primary" onClick={() => connect(current.link)}>Соединить</button>}
  </div>;
}

export function Viewer({ title, close, children, resizable }: { title: string; close: () => void; children: ReactNode; resizable?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
  }, []);
  return <dialog ref={ref} className={'viewer' + (resizable ? ' viewer-resizable' : '')} aria-label={title} onCancel={event => {
    event.preventDefault();
    close();
  }}>
    <Heading title={title} close={close}/>
    {children}
  </dialog>;
}

export function RunLog({ run }: { run: Run | null }) {
  if (!run) return <div className="panel-body"><p>Здесь появятся события после запуска сценария.</p></div>;
  const events = run.report.steps ?? [];
  const labels = { done: 'Завершено', stopped: 'Остановлено', failed: 'Ошибка', running: 'Выполняется' };
  return <div className="panel-body">
    <div className="run-state"><strong>{labels[run.status]}</strong>
      <code>{completedTrials(run)} / {run.totalTrials}</code></div>
    {run.legacy && <p className="subtle">Журнал старого демозапуска.</p>}
    {run.totalTrials > 0 && <progress aria-label="Обученные модели по фолдам"
      value={completedTrials(run)} max={run.totalTrials}/>}
    {run.status === 'running' && <p role="status" className="running-line">{events.at(-1)?.label ?? 'Ожидание запуска…'}</p>}
    <ol className="logs">{events.slice().reverse().map((item, i) => {
      const summary = item.level === 'error' && item.detail ? item.label + ' · ' + item.detail.split('\n')[0] : item.label;
      const short = summary.length > 100 ? summary.slice(0, 99).trimEnd() + '…' : summary;
      return <li key={events.length - i} data-level={item.level}>
        {item.at && <time dateTime={item.at} title={new Date(item.at).toLocaleString('ru-RU')}>
          {new Date(item.at).toLocaleTimeString('ru-RU')}
        </time>}
        {short !== item.label || item.detail || item.context || item.trace ? <details className="log-entry">
          <summary>{short}</summary>
          <div className="log-detail">
            {item.label.length > 100 && <p>{item.label}</p>}
            {item.detail && <p>{item.detail}</p>}
            {item.context && <p>{item.context}</p>}
            {item.trace && <details className="log-trace">
              <summary>Трассировка Python</summary>
              <pre tabIndex={0}>{item.trace}</pre>
            </details>}
          </div>
        </details> : <span>{short}</span>}
        {item.durationMs !== undefined && <small className="log-duration">{item.durationMs < 1000
          ? item.durationMs + ' мс' : (item.durationMs / 1000).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' с'}</small>}
      </li>;
    })}</ol>
    <RunFiles run={run}/>
  </div>;
}

function DataTable({ columns, rows, target, categories }: {
  columns: string[]; rows: Dataset['rows']; target?: string; categories?: Dataset['categories'];
}) {
  return <div className="table-scroll" tabIndex={0} role="region" aria-label="Табличные данные">
    <table><thead><tr>{columns.map(column => <th key={column} scope="col">
      {column}{target === column && <small className="target-column">цель</small>}
      {categories?.[column] && <small title={categories[column].levels.join(categories[column].ordered ? ' → ' : ', ')}>
        {categories[column].ordered ? 'порядковая категория' : 'категория'}
      </small>}</th>)}</tr></thead>
      <tbody>{rows.map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j}>{cell === null ? '—' : String(cell)}</td>)}</tr>)}</tbody>
    </table>
  </div>;
}

function RunFiles({ run, nodeId }: { run: Run | null; nodeId?: string }) {
  const files = run?.report.artifacts?.filter(file => !nodeId || file.nodeId === nodeId) ?? [];
  if (!run || !files.length) return nodeId ? <p className="subtle">Файл появится после выполнения блока.</p> : null;
  return <div className="port-list">{files.map(file =>
    <a key={file.id} className="secondary" href={'/api/experiments/' + encodeURIComponent(run.id) + '/artifacts/' + file.id}>
      <Download size={16}/> {file.name}
    </a>)}</div>;
}

function MetricTable({ measurements, matrix = false }: { measurements: Measurement[]; matrix?: boolean }) {
  if (!measurements.length) return <p className="subtle">Метрики пока недоступны.</p>;
  const keys = [...new Set(measurements.flatMap(row => Object.keys(row.values)))];
  const columns = matrix ? ['TN', 'FP', 'FN', 'TP'] : keys;
  return <DataTable columns={['Датасет', 'Модель', 'Разбиение', 'Фолды', ...columns]}
    rows={measurements.map(row => [row.dataset, row.model, row.split, row.count, ...(matrix
      ? row.matrix ?? ['—', '—', '—', '—']
      : keys.map(key => row.values[key] === undefined ? '—' : key === 'MAPE'
        ? (100 * row.values[key]).toFixed(2) + '%' : row.values[key].toFixed(4)))])}/>;
}

export function RunResults({ run }: { run: Run }) {
  return <div className="panel-body">
    <p className="subtle">{completedTrials(run)}/{run.totalTrials} завершённых испытаний</p>
    {run.legacy ? <p>Результаты старого демозапуска доступны в журнале.</p> :
      <MetricTable measurements={run.report.measurements ?? []}/>}
    <RunFiles run={run}/>
  </div>;
}

export function TableView({ node, graph, run }: { node: Block; graph: Graph; run: Run | null }) {
  const links = graph.edges.filter(edge => edge.target === node.id);
  const datasets = run?.report.tables?.[node.id] ?? [];
  const measurements = run?.report.measurements ?? [];
  return <div className="panel-body table-view">
    {!links.length && <p>Подключите датасет или выход блока метрик к входу «Данные».</p>}
    {links.length > 0 && !run && <p>Запустите граф, чтобы увидеть данные этой таблицы.</p>}
    {datasets.map((data, i) => <section className="table-source" key={i}>
      <strong>{data.name} · {data.rowCount} строк</strong>
      {data.rows.length < data.rowCount && <small>Показаны первые {data.rows.length} строк</small>}
      {!!data.oneHot?.length && <small>One-hot при обучении · {data.oneHot.join(', ')}</small>}
      <DataTable columns={data.columns} rows={data.rows} target={data.target} categories={data.categories}/>
    </section>)}
    {links.filter(edge => edge.sourceHandle === 'metrics' || edge.sourceHandle === 'artifacts').map(edge => {
      const source = graph.nodes.find(n => n.id === edge.source);
      return <section className="table-source" key={edge.id}>
        <strong>{source?.data.label}</strong>
        <MetricTable measurements={measurements.filter(row => row.nodeId === edge.source)}
          matrix={edge.sourceHandle === 'artifacts'}/>
      </section>;
    })}
  </div>;
}

export function Review({ plan, focus, launch, retry, approved, stage, apiError }: {
  plan: Plan; focus: (id: string) => void; launch: () => void; retry: () => void;
  approved: boolean; stage: 'review' | 'start' | null; apiError: string;
}) {
  return <div className="panel-body">
    {stage && <p role="status">{stage === 'review' ? 'Проверка на сервере…' : 'Подтверждение запуска…'}</p>}
    {apiError && <p className="error" role="alert">{apiError}</p>}
    {plan.issues.length === 0 && <>
      {approved && <div className="success"><Check size={17}/>Сервер подтвердил схему</div>}
      {approved && <div className="plan-summary">
        <div className="total">{plan.total} <span>новых испытаний</span></div>
        {plan.source && <small>Источник данных · {plan.source}</small>}
        {plan.execute && <details open={plan.execute.length <= 8}>
          <summary>Выполнятся · {plan.execute.length}</summary>
          <p>{plan.execute.map(node => node.data.label).join(' → ') || 'Все результаты уже сохранены'}</p>
        </details>}
        {!!plan.reused?.length && <details className="from-cache" open>
          <summary>Из прошлого запуска · {plan.reused.length}</summary>
          <p>{plan.reused.map(node => node.data.label).join(', ')}</p>
        </details>}
      </div>}
    </>}
    {[...plan.issues, ...plan.warnings].map((issue, i) => (
      <button className={'issue ' + (i < plan.issues.length ? 'error' : '')} key={i}
        disabled={!issue.node} onClick={() => issue.node && focus(issue.node.id)}>
        <CircleAlert size={16}/><span>{issue.node?.data.label}<small>{issue.text}</small></span>
      </button>
    ))}
    <button className="primary wide" disabled={!approved || !!stage || !!plan.issues.length} onClick={launch}>
      <Play size={16} fill="currentColor"/>Запустить сценарий
    </button>
    {apiError && <button className="secondary wide" onClick={retry}>Повторить проверку</button>}
  </div>;
}


