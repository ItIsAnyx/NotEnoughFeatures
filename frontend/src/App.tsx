import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import {
  ReactFlow, ReactFlowProvider, useReactFlow, useUpdateNodeInternals, Handle, Position, BaseEdge, EdgeLabelRenderer, getBezierPath,
  applyNodeChanges, type NodeProps, type EdgeProps, type Edge, type Connection, type NodeChange, type OnConnectStartParams,
} from '@xyflow/react';
import {
  Activity, BookOpen, Check, ChevronDown, ChevronRight, CircleCheck, CircleMinus, Cloud, Database, Download, FilePlus2, Flag, FolderOpen, Hand, History, Home, Info, LayoutTemplate,
  CircleAlert, Link2, MousePointer2, Pencil, Play, Plus, Redo2, Save, Square, Trash2, Undo2,
} from 'lucide-react';
import { Glyph, Logo } from './Glyph';
import { blockPorts, caption, catalog, connectionError, connectionIndex, example, fieldError, makeBlock, parseGraph, portTypes,
  registerPlugin, reorderInput, serialize, updateServerPorts, wire, workflowExamples,
  type Block, type Graph, type Kind, type ServerBlockPorts } from './graph';
import { EdgeInspector, Heading, Inspector, Library, NodeConnections, RunLog, Review, TableView, Viewer } from './Panels';
import { completedTrials, preview, workflowUsage, type Plan, type Run } from './experiment';
import { downloadWorkflow, readRunHistory, RunHistory, RunWindow, writeRunHistory, type RunRecord } from './RunHistory';
import { PublicPages } from './Pages';
import { cableLabel, nodeObstacles, routeCable } from './edgeRouting';
import { CanvasTooltip, GraphDisplay, maxZoom, minZoom, readDisplay, RunOptions, Zoom } from './CanvasTools';
import { deleteRun, getRun, getRunWorkflow, listRuns, requestJson, reviewWorkflow, startWorkflow, stopWorkflow, uploadCsv, WorkflowApiError } from './api';
import { WorkflowLibrary, type CloudRevision, type CloudSession, type LibraryTab } from './WorkflowLibrary';
import { useAutosave } from './useAutosave';

type Panel = 'library' | 'inspector' | 'connection' | 'nodeLinks' | 'preview' | null;
type DisplayNode = Block & { data: Block['data'] & {
  state?: string; start?: boolean; finish?: boolean; unused?: boolean; hideCaption?: boolean; hideMarkers?: boolean;
  ports: ReturnType<typeof blockPorts>; portHints?: Set<string>; linking?: boolean; cached?: boolean; error?: string;
} };
type DisplayEdge = Edge<{
  running: boolean; ports: string; select?: () => void; hideCaption: boolean; obstacles: ReturnType<typeof nodeObstacles>;
}>;

function Tile({ id, data, selected }: NodeProps<DisplayNode>) {
  const def = catalog[data.kind];
  const { inputs, outputs } = data.ports;
  const updatePorts = useUpdateNodeInternals();
  useEffect(() => updatePorts(id), [id, inputs, outputs, updatePorts]);
  const match = data.linking ? data.portHints?.size ? 'link-match' : 'link-dim' : '';
  return <div className={['tile', selected ? 'selected' : '', data.state, data.unused ? 'unused' : '', match].join(' ')}
    style={{ '--tint': def.color } as CSSProperties}>
    <Glyph kind={data.kind}/>
    {!data.hideMarkers && (data.start || data.finish || data.unused) && <div className="tile-markers">
      {data.start && <span className="tile-marker start-marker" data-tip="Старт" aria-label="Старт"><Play size={11} fill="currentColor"/></span>}
      {data.finish && <span className="tile-marker finish-marker" data-tip="Финиш" aria-label="Финиш"><Flag size={12}/></span>}
      {data.unused && <span className="tile-marker" data-tip="Вне запуска" aria-label="Вне запуска"><CircleMinus size={11}/></span>}
    </div>}
    {data.state === 'complete' && <span className="check" data-tip="Успешно в последнем запуске"><Check size={12} strokeWidth={3}/></span>}
    {data.state === 'failed' && <span className="check failure" tabIndex={0} data-tip={data.error || 'Ошибка выполнения'} aria-label="Ошибка выполнения"><CircleAlert size={16}/></span>}
    {(data.state === 'reused' || (!data.state && data.cached && !data.hideMarkers)) &&
      <span className="check restored" data-tip={data.state === 'reused' ? 'Восстановлено из прошлого запуска' : 'Потребуется сохранённый результат'}
        aria-label="Из прошлого запуска"><History size={13}/></span>}
    {[inputs, outputs].map((ports, i) => ports.map((port, j) => {
      const direction = i ? 'source' : 'target';
      const arity = port.many ? (i ? 'коллекция' : 'несколько связей') : 'один элемент';
      const info = [i ? 'Выход' : 'Вход', port.label, portTypes(port), arity,
        port.optional ? 'необязательный' : 'обязательный', ...(port.ordered ? ['упорядоченный'] : [])].join(' · ');
      const hint = data.portHints?.has(direction + ':' + port.name);
      return <Handle key={direction + port.name} id={port.name} data-tip={info} aria-label={info}
        className={['tile-port', port.many ? 'collection' : '', hint ? 'port-match' : '',
          data.portHints && !hint ? 'port-muted' : ''].join(' ')}
        type={direction} position={i ? Position.Right : Position.Left}
        style={{ top: (ports.length === 1 ? 50 : 16 + (j + 0.5) * 68 / ports.length) + '%' }}>
        <span className="tile-port-label" aria-hidden="true">{port.label}{port.many && <b>×N</b>}</span>
      </Handle>;
    }))}
    {!data.hideCaption && <div className="tile-label" data-tip={data.label}><strong>{data.label || def.title}</strong>
      <small>{caption(data)}</small></div>}
  </div>;
}

function Cable(props: EdgeProps<DisplayEdge>) {
  const obstacles = props.data?.obstacles;
  const route = useMemo(() => routeCable({ x: props.sourceX, y: props.sourceY },
    { x: props.targetX, y: props.targetY }, obstacles ?? []),
    [props.sourceX, props.sourceY, props.targetX, props.targetY, obstacles]);
  const [curve, x, y] = getBezierPath({ ...props, curvature: 0.45 });
  const vertical = Math.abs(props.targetY - props.sourceY) > Math.abs(props.targetX - props.sourceX);
  const fallback = vertical ? { a: { x, y: y - 20 }, b: { x, y: y + 20 } } :
    { a: { x: x - 20, y }, b: { x: x + 20, y } };
  const path = route?.path ?? curve;
  const label = props.data && !props.data.hideCaption
    ? cableLabel(route?.segments ?? [fallback], props.data.obstacles, props.data.ports.length)
    : undefined;
  return <>
    <BaseEdge path={path} style={props.style} interactionWidth={20}/>
    {props.data?.running === true && <path className="pulse" d={path} pathLength={100}/>}
    {props.data && label && <EdgeLabelRenderer>
      <button className={'edge-caption nodrag nopan' + (props.selected ? ' selected' : '')}
        style={{ maxWidth: label.width, transform: `translate(-50%, -50%) translate(${label.x}px, ${label.y}px)` }}
        data-tip={props.data.ports} aria-label={'Изменить связь · ' + props.data.ports}
        disabled={!props.data.select} onClick={event => {
          event.stopPropagation();
          props.data?.select?.();
        }}>{props.data.ports}</button>
    </EdgeLabelRenderer>}
  </>;
}

const nodeTypes = { block: Tile };
const edgeTypes = { cable: Cable };

function Editor({ exampleName, visible }: { exampleName: string | null; visible: boolean }) {
  const [, refreshPorts] = useState(0);
  const [linkStart, setLinkStart] = useState<OnConnectStartParams | null>(null);
  const reconnecting = useRef<string | null>(null);
  useEffect(() => {
    const request = new AbortController();
    void requestJson<ServerBlockPorts[]>('/api/blocks', { signal: request.signal })
      .then(blocks => {
        if (request.signal.aborted) return;
        updateServerPorts(blocks);
        refreshPorts(revision => revision + 1);
      }).catch(() => { /* Keep the bundled contracts when the catalog is unavailable. */ });
    return () => request.abort();
  }, []);

  const [records, setRecords] = useState(readRunHistory);
  const [restored] = useState(() => {
    const activeRun = exampleName ? undefined : records.find(record => record.status === 'running');
    if (!activeRun) return null;
    try { return { id: activeRun.id, graph: parseGraph(activeRun.workflow, { draft: true }) }; } catch { return null; }
  });
  const [runId, setRunId] = useState(restored?.id ?? '');
  const [graph, setGraph] = useState(() => restored?.graph ??
    (workflowExamples.find(item => item.id === exampleName)?.create ?? example)());
  const liveGraph = useRef(graph);
  liveGraph.current = graph;
  const [autosaveEnabled, setAutosaveEnabled] = useState(false);
  const { status: autosaveStatus, flush: flushAutosave, switchProject, saveVersion } = useAutosave(graph, autosaveEnabled);
  const [savingVersion, setSavingVersion] = useState(false);
  const [storageTab, setStorageTab] = useState<LibraryTab>('local');
  const [cloudSession, setCloudSession] = useState<CloudSession | null>(null);
  const [cloudRevisions, setCloudRevisions] = useState<CloudRevision[]>([]);
  const lastExample = useRef(exampleName);
  const [loadVersion, setLoadVersion] = useState(0);
  const [panel, setPanel] = useState<Panel>(null);
  const [active, setActive] = useState('');
  const [selection, setSelection] = useState<Set<string>>(() => new Set());
  const [edgeId, setEdgeId] = useState('');
  const [hand, setHand] = useState(false);
  const [menu, setMenu] = useState(false);
  const [display, setDisplay] = useState(readDisplay);
  const [context, setContext] = useState<{ x: number; y: number; position: { x: number; y: number }; id?: string } | null>(null);
  const placement = useRef<{ x: number; y: number } | null>(null);
  const [message, setMessage] = useState('');
  const [plan, setPlan] = useState<Plan | null>(null);
  const [resume, setResume] = useState(false);
  const [approved, setApproved] = useState<{ token: string; workflow: string } | null>(null);
  const [requestStage, setRequestStage] = useState<'review' | 'start' | null>(null);
  const [apiError, setApiError] = useState('');
  const apiRequest = useRef<AbortController | null>(null);
  const [opened, setOpened] = useState<string[]>([]);
  const [windowOrder, setWindowOrder] = useState<string[]>([]);
  const [dialog, setDialog] = useState<'log' | 'table' | 'history' | 'storage' | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const clearedLogs = useRef(new Set<string>());
  const [tableId, setTableId] = useState('');
  const past = useRef<Graph[]>([]);
  const future = useRef<Graph[]>([]);
  const dragStart = useRef<Graph | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const pluginFile = useRef<HTMLInputElement>(null);
  const sourceFile = useRef<HTMLInputElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const { getNodes, setViewport, viewportInitialized, screenToFlowPosition } = useReactFlow<Block>();
  const selected = graph.nodes.find(n => n.id === active);
  const selectedEdge = graph.edges.find(edge => edge.id === edgeId);
  const usage = useMemo(() => workflowUsage(graph), [graph]);
  const { byId: nodesById, used, starts, finishes, required } = usage;
  const startIds = new Set(starts), finishIds = new Set(finishes);
  const reconnectId = reconnecting.current;
  const hintIndex = useMemo(() => {
    if (!linkStart?.nodeId) return;
    const candidate = reconnectId ? { ...graph, edges: graph.edges.filter(edge => edge.id !== reconnectId) } : graph;
    return connectionIndex(candidate, linkStart.nodeId, linkStart.handleType === 'source');
  }, [graph, linkStart, reconnectId]);
  function portHints(node: Block, ports: ReturnType<typeof blockPorts>) {
    if (!linkStart?.nodeId || !linkStart.handleId) return;
    const { nodeId, handleId, handleType } = linkStart;
    const hints = new Set<string>();
    if (node.id === nodeId) {
      hints.add(handleType + ':' + handleId);
      return hints;
    }
    const fromSource = handleType === 'source';
    for (const port of fromSource ? ports.inputs : ports.outputs) {
      const link = fromSource
        ? { source: nodeId, sourceHandle: handleId, target: node.id, targetHandle: port.name }
        : { source: node.id, sourceHandle: port.name, target: nodeId, targetHandle: handleId };
      if (!connectionError(graph, link, hintIndex)) hints.add((fromSource ? 'target:' : 'source:') + port.name);
    }
    return hints;
  }
  const obstacles = useMemo(() => nodeObstacles(graph.nodes, !display.hideNodes), [graph.nodes, display.hideNodes]);
  const run = records.find(record => record.id === runId) ?? null;
  const running = run?.status === 'running';
  const editingLocked = running || savingVersion || requestStage === 'start';
  const current = running ? run.report.active : null;
  const completed = new Set(run?.report.finished);
  const reused = new Set(run?.report.reused);
  const errors = useMemo(() => {
    const details = new Map<string, string>();
    for (const id of run?.report.failed ?? []) details.set(id, 'Ошибка выполнения');
    for (const step of run?.report.steps ?? []) {
      if (step.level === 'error') for (const id of step.ids) details.set(id, step.detail || step.label);
    }
    return details;
  }, [run?.report]);
  const previousStatus = useRef<{ id: string; status: Run['status'] } | null>(null);
  useEffect(() => {
    const previous = previousStatus.current;
    previousStatus.current = run ? { id: run.id, status: run.status } : null;
    if (!run || previous?.id !== run.id || previous.status !== 'running' || run.status === 'running') return;
    setMessage({ done: 'Успех · сценарий выполнен', failed: 'Выполнение завершилось с ошибкой', stopped: 'Выполнение остановлено' }[run.status]);
  }, [run?.id, run?.status]);
  useEffect(() => {
    if (autosaveStatus === 'error') setMessage('Не удалось сохранить локальную схему');
  }, [autosaveStatus]);
  const expectedCache = approved && plan?.reused ? new Set(plan.reused.map(node => node.id)) : required;
  const pendingRuns = records.filter(record => !record.legacy && record.status === 'running').map(record => record.id).join(',');
  const table = graph.nodes.find(n => n.id === tableId);
  const titles = { library: 'Добавить блок', inspector: 'Параметры', connection: 'Связь', nodeLinks: 'Соединить блок', preview: 'План запуска' };

  const hasPanel = panel === 'inspector' ? !!selected && selection.size === 1 && selection.has(selected.id) : panel !== null;
  const fit = useCallback((duration = 0) => {
    const nodes = getNodes();
    if (!canvas.current || !viewportInitialized) return;
    if (!nodes.length) return void setViewport({ x: 0, y: 0, zoom: 1 });
    const { clientWidth, clientHeight } = canvas.current;
    const width = clientWidth - (hasPanel && clientWidth > 720 ? 354 : 0);
    const height = clientHeight - (clientWidth <= 720 ? 112 : 70);
    // Include the captions outside the 106 × 102 node and leave room for the dock.
    const xs = nodes.map(n => n.position.x);
    const ys = nodes.map(n => n.position.y);
    const left = Math.min(...xs) - 41, right = Math.max(...xs) + 147;
    const top = Math.min(...ys), bottom = Math.max(...ys) + 156;
    const zoom = Math.max(minZoom, Math.min(1.15, (width - 36) / (right - left), (height - 60) / (bottom - top)));
    void setViewport({ x: (width - (left + right) * zoom) / 2, y: (height - (top + bottom) * zoom) / 2, zoom }, { duration });
  }, [getNodes, setViewport, viewportInitialized, hasPanel]);

  useEffect(() => {
    const observer = new ResizeObserver(() => fit());
    observer.observe(canvas.current!);
    return () => observer.disconnect();
  }, [fit, graph.id, graph.nodes.length, loadVersion]);

  useEffect(() => {
    try {
      writeRunHistory(records);
    } catch {
      setMessage('История доступна до закрытия страницы. Браузер не смог сохранить её.');
    }
  }, [records]);

  function applyRun(id: string, result: Run) {
    const { status, totalTrials, completedTrials, report } = result;
    setRecords(previous => previous.map(item => item.id === id
      ? { ...item, status, totalTrials, completedTrials,
        report: clearedLogs.current.has(id) ? { ...report, steps: [] } : report } : item));
  }

  useEffect(() => {
    if (!visible || dialog !== 'history') return;
    const request = new AbortController();
    setHistoryLoading(true);
    setHistoryError('');
    void listRuns(request.signal).then(rows => {
      if (request.signal.aborted) return;
      setRecords(previous => {
        const byId = new Map(previous.map(record => [record.id, record]));
        return [
          ...rows.map(({ workflowId, revision, startedAt, ...row }) => {
            const cached = byId.get(row.id);
            return { ...row, workflowId, workflowRevision: revision, startedAt: Date.parse(startedAt),
              workflow: cached?.workflow ?? '', report: cached?.report ?? {} };
          }),
          ...previous.filter(record => record.legacy),
        ].sort((a, b) => b.startedAt - a.startedAt);
      });
    }).catch(error => {
      if (!request.signal.aborted) setHistoryError(error instanceof Error ? error.message : 'История недоступна.');
    }).finally(() => {
      if (!request.signal.aborted) setHistoryLoading(false);
    });
    return () => request.abort();
  }, [dialog, visible]);

  useEffect(() => {
    if (!pendingRuns) return;
    const controller = new AbortController();
    let timer: number;
    async function poll() {
      await Promise.all(pendingRuns.split(',').map(async id => {
        try {
          const result = await getRun(id, controller.signal);
          if (!controller.signal.aborted) applyRun(id, result);
        } catch (error) {
          if (controller.signal.aborted) return;
          if (error instanceof WorkflowApiError && error.status === 404) {
            setRecords(previous => previous.map(item => item.id === id ? { ...item, status: 'failed' } : item));
          } else setMessage('Статус запуска временно недоступен. Повторяем запрос.');
        }
      }));
      if (!controller.signal.aborted) timer = window.setTimeout(poll, 800);
    }
    void poll();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [pendingRuns]);

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(''), 3500);
    return () => window.clearTimeout(timer);
  }, [message]);

  function resetReview() {
    if (requestStage === 'start') return;
    apiRequest.current?.abort();
    apiRequest.current = null;
    setApproved(null);
    setRequestStage(null);
    setApiError('');
  }

  function close() {
    resetReview();
    setPanel(null);
    setActive('');
    setSelection(new Set());
    setEdgeId('');
    setMenu(false);
    setContext(null);
    placement.current = null;
  }

  function invalidate() {
    resetReview();
    setPlan(null);
    // Keep the last failed or stopped execution visible while correcting the same graph.
    if (run?.status === 'done') setRunId('');
    if (panel === 'preview') setPanel(null);
  }

  function edit(next: Graph, previous = graph) {
    if (editingLocked) return;
    if (next.id !== graph.id) { setResume(false); setRunId(''); }
    past.current = [...past.current.slice(-49), previous];
    future.current = [];
    invalidate();
    if (next.boundaries && next.nodes.length < graph.nodes.length) {
      const ids = new Set(next.nodes.map(node => node.id));
      next = { ...next, boundaries: {
        starts: next.boundaries.starts?.filter(id => ids.has(id)),
        finishes: next.boundaries.finishes?.filter(id => ids.has(id)),
      } };
    }
    setGraph(next);
    setAutosaveEnabled(true);
  }

  function history(redo: boolean) {
    if (editingLocked) return;
    const stack = redo ? future : past;
    const next = stack.current.pop();
    if (!next) return;
    if (next.id !== graph.id) { setResume(false); setRunId(''); }
    (redo ? past : future).current.push(graph);
    setGraph(next);
    setAutosaveEnabled(true);
    invalidate();
    close();
  }

  function remove() {
    if (running || hand || (!selection.size && !edgeId)) return;
    edit({ ...graph, nodes: graph.nodes.filter(node => !selection.has(node.id)),
      edges: graph.edges.filter(edge => edge.id !== edgeId && !selection.has(edge.source) && !selection.has(edge.target)) });
    close();
  }

  function openContext(event: { preventDefault(): void; clientX: number; clientY: number }, id?: string) {
    event.preventDefault();
    setMenu(false);
    setContext({ x: Math.max(4, Math.min(event.clientX, window.innerWidth - 214)),
      y: Math.max(4, Math.min(event.clientY, window.innerHeight - (id ? 215 : 132))),
      position: screenToFlowPosition({ x: event.clientX, y: event.clientY }), id });
  }

  function moveBoundary(key: 'starts' | 'finishes', id: string) {
    const points = key === 'starts' ? starts : finishes;
    edit({ ...graph, boundaries: { ...graph.boundaries,
      [key]: points.includes(id) ? points.filter(point => point !== id) : [id],
    } });
    setContext(null);
  }

  useEffect(() => {
    function keys(event: KeyboardEvent) {
      if (dialog || canvas.current?.closest('[hidden]')) return;
      if (event.target instanceof HTMLElement && event.target.closest('.run-window')) return;
      if (event.key === 'Escape') close();
      if (running || (event.target instanceof HTMLElement && event.target.matches('input, textarea, select'))) return;
      if (!hand && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
        event.preventDefault();
        close();
        setSelection(new Set(graph.nodes.map(node => node.id)));
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        history(event.shiftKey);
      }
      if (event.key === 'Delete' || event.key === 'Backspace') remove();
    }
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  });

  function focus(id: string) {
    const node = graph.nodes.find(n => n.id === id);
    if (!node) return;
    if (running) {
      if (node.data.kind === 'table') openTable(node.id);
      return;
    }
    if (panel === 'preview') resetReview();
    setEdgeId('');
    setSelection(new Set([id]));
    setActive(id);
    setPanel('inspector');
  }

  function openTable(id: string) {
    setTableId(id);
    setDialog('table');
  }

  function changes(changes: NodeChange<Block>[]) {
    const selections = changes.filter(change => change.type === 'select');
    if (!running && !hand && selections.length) setSelection(previous => {
      const next = new Set(previous);
      for (const change of selections) {
        if (change.selected) next.add(change.id);
        else next.delete(change.id);
      }
      return next;
    });
    const updates = changes.filter(c => c.type === 'dimensions' || (!editingLocked && c.type === 'position'));
    if (!updates.length) return;
    const next = { ...graph, nodes: applyNodeChanges(updates, graph.nodes) };
    if (updates.some(c => c.type === 'position')) {
      if (dragStart.current) {
        invalidate();
        setGraph(next);
        setAutosaveEnabled(true);
      } else edit(next);
    } else setGraph(next);
  }

  function connect(link: Connection, old?: Edge) {
    const edges = graph.edges.filter(e => e.id !== old?.id);
    const error = connectionError({ ...graph, edges }, link);
    if (error) return setMessage(error);
    const next = { ...link, id: old?.id ?? crypto.randomUUID() };
    const nextEdges = old && old.target === link.target && old.targetHandle === link.targetHandle
      ? graph.edges.map(edge => edge.id === old.id ? next : edge)
      : [...edges, next];
    edit({ ...graph, edges: nextEdges });
    if (!old) setEdgeId('');
  }

  function showEdge(id: string) {
    if (hand || running) return;
    if (panel === 'preview') resetReview();
    setSelection(new Set());
    setActive('');
    setEdgeId(id);
    setPanel('connection');
  }

  function changeBlock(node: Block, data: Block['data']) {
    const nodes = graph.nodes.map(item => item.id === node.id ? { ...item, data } : item);
    if (node.data.kind === data.kind) {
      edit({ ...graph, nodes });
      return;
    }
    const edges = graph.edges.filter(edge => edge.source !== node.id && edge.target !== node.id);
    for (const edge of graph.edges) {
      if (edge.source !== node.id && edge.target !== node.id) continue;
      if (!connectionError({ ...graph, nodes, edges }, edge)) edges.push(edge);
    }
    edit({ ...graph, nodes, edges });
    const removed = graph.edges.length - edges.length;
    if (removed) setMessage('Снято несовместимых связей · ' + removed + '. Изменение можно отменить.');
  }

  function add(kind: Kind, copy?: Block) {
    const rect = canvas.current!.getBoundingClientRect();
    const point = placement.current;
    placement.current = null;
    const destination = point ?? screenToFlowPosition({ x: rect.left + rect.width * 0.43, y: rect.top + rect.height * 0.45 });
    const nodes = [...graph.nodes];
    const edges = [...graph.edges];
    const target = kind === 'dataset' && !point ? (selected?.data.kind === 'target' ? selected :
      nodes.find(n => n.id === edges.find(e => e.source === selected?.id)?.target && n.data.kind === 'target')
      ?? nodes.find(n => n.data.kind === 'target')) : undefined;
    const position = copy ? { x: copy.position.x, y: copy.position.y + 184 } :
      target ? { x: target.position.x - 202, y: target.position.y } :
      { x: destination.x - 55, y: destination.y - 55 };
    while (nodes.some(n => Math.abs(n.position.x - position.x) < 180 && Math.abs(n.position.y - position.y) < 174))
      position.y += 188;
    const added = makeBlock(kind, position);
    if (copy) added.data = { ...copy.data, label: copy.data.label + ' · копия' };
    nodes.push(added);
    if (target) edges.push(wire(added, target));
    edit({ ...graph, nodes, edges });
    setActive(added.id);
    setSelection(new Set([added.id]));
    setEdgeId('');
    setHand(false);
    setPanel('inspector');
  }

  function load(next: Graph, preserve = true) {
    if (editingLocked) return;
    switchProject(preserve);
    setRunId('');
    setResume(false);
    edit(next);
    setAutosaveEnabled(false);
    setLoadVersion(version => version + 1);
    close();
    setHand(false);
  }

  useEffect(() => {
    if (!visible || exampleName === lastExample.current) return;
    lastExample.current = exampleName;
    if (!exampleName) return;
    if (running) {
      setMessage('Сначала завершите текущий запуск');
      return;
    }
    load((workflowExamples.find(item => item.id === exampleName)?.create ?? example)());
  }, [exampleName, visible]);

  async function openFile(input: HTMLInputElement) {
    const item = input.files?.[0];
    input.value = '';
    if (!item) return;
    try {
      load(parseGraph(await item.text()));
    } catch (err) {
      setMessage(err instanceof Error && !(err instanceof SyntaxError || err instanceof TypeError)
        ? err.message : 'Не удалось прочитать схему. Проверьте JSON.');
    }
  }

  async function importPlugin(input: HTMLInputElement) {
    const item = input.files?.[0];
    input.value = '';
    if (!item) return;
    try {
      if (item.size > 64 * 1024) throw new Error('Манифест должен занимать не больше 64 КБ');
      const manifest = JSON.parse((await item.text()).replace(/^\uFEFF/, ''));
      const plugin = registerPlugin(manifest);
      setMessage('Добавлен в категорию «Плагины» · ' + plugin.title);
    } catch (error) {
      setMessage(error instanceof SyntaxError ? 'Манифест должен быть в формате JSON' :
        error instanceof Error ? error.message : 'Не удалось импортировать плагин');
    }
  }

  function download() {
    setMenu(false);
    if (!graph.name.trim()) return setMessage('Укажите название схемы перед сохранением');
    for (const node of graph.nodes) {
      const { kind, config, label } = node.data;
      const invalid = catalog[kind].fields.find(field => fieldError(field, config[field.key]));
      if (invalid || !label.trim()) {
        focus(node.id);
        return setMessage('Перед сохранением проверьте поле «' + (invalid?.label ?? 'Название блока') + '»');
      }
    }
    downloadWorkflow(serialize(graph), graph.name);
  }

  async function pinVersion() {
    if (editingLocked) return;
    setMenu(false);
    if (!graph.name.trim()) return setMessage('Укажите название схемы перед сохранением');
    setSavingVersion(true);
    try {
      const result = await saveVersion();
      setMessage('Сохранена версия ' + result.revision + ' · ' + graph.name);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Не удалось сохранить версию схемы');
    } finally {
      setSavingVersion(false);
    }
  }

  async function review() {
    if (running || apiRequest.current) return;
    close();
    const localPlan = preview(graph, usage);
    setPlan(localPlan);
    setPanel('preview');
    if (localPlan.issues.length) { setMessage('Проверка выявила ошибки · ' + localPlan.issues.length); return; }

    const workflow = serialize(graph);
    const request = new AbortController();
    apiRequest.current = request;
    setRequestStage('review');
    try {
      const result = await reviewWorkflow(workflow, request.signal, resume);
      if (apiRequest.current !== request) return;
      const diagnostics = (severity: 'error' | 'warning') => result.diagnostics
        .filter(diagnostic => diagnostic.severity === severity)
        .map(diagnostic => ({ node: diagnostic.nodeId ? nodesById.get(diagnostic.nodeId) : undefined,
          text: [diagnostic.configPath?.join('.') || diagnostic.port, diagnostic.message].filter(Boolean).join(' · ') }));
      const saved = new Set(result.reused);
      const ordered = result.topologicalOrder.map(id => nodesById.get(id)!);
      setPlan({ ...localPlan, total: result.totalTrials, issues: diagnostics('error'),
        source: result.sourceStartedAt ? 'версия ' + result.sourceRevision + ' · ' + new Date(result.sourceStartedAt).toLocaleString('ru') : undefined,
        execute: ordered.filter(node => !saved.has(node.id)), reused: ordered.filter(node => saved.has(node.id)),
        warnings: [...localPlan.warnings, ...diagnostics('warning')] });
      if (!result.valid) setMessage('Проверка выявила ошибки · ' + diagnostics('error').length);
      if (result.valid && result.reviewToken) setApproved({ token: result.reviewToken, workflow });
      else if (!diagnostics('error').length) setApiError('Сервер не подтвердил схему.');
    } catch (error) {
      if (apiRequest.current === request) setApiError(error instanceof Error ? error.message : 'Ошибка проверки схемы');
    } finally {
      if (apiRequest.current === request) {
        apiRequest.current = null;
        setRequestStage(null);
      }
    }
  }

  async function start() {
    if (running || apiRequest.current) return;
    if (!approved || !plan || plan.issues.length || panel !== 'preview') return review();
    const request = new AbortController();
    apiRequest.current = request;
    setRequestStage('start');
    setApiError('');
    try {
      await flushAutosave();
      if (apiRequest.current !== request) return;
      const result = await startWorkflow(approved.workflow, approved.token, request.signal, resume);
      if (apiRequest.current !== request) return;
      const startedAt = Date.parse(result.startedAt);
      if (result.mode !== 'server' || !result.id || !Number.isFinite(startedAt) || !result.workflowRevision)
        throw new WorkflowApiError('Сервер вернул неполные данные запуска.');
      const record: RunRecord = {
        id: result.id, name: graph.name, startedAt,
        workflow: approved.workflow, workflowId: graph.id, workflowRevision: result.workflowRevision,
        totalTrials: result.totalTrials, completedTrials: 0, report: {}, status: 'running',
      };
      setRecords(previous => [record, ...previous]);
      setResume(false);
      setRunId(record.id);
      setMessage('Сценарий запущен');
      close();
    } catch (error) {
      if (apiRequest.current === request) {
        setApproved(null);
        setApiError(error instanceof Error ? error.message : 'Ошибка запуска');
      }
    } finally {
      if (apiRequest.current === request) {
        apiRequest.current = null;
        setRequestStage(null);
      }
    }
  }

  async function stop() {
    try {
      await stopWorkflow(runId);
      setMessage('Запрошена остановка. Сервер завершает текущую операцию.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Не удалось остановить запуск.');
    }
  }

  function fetchWindow(id: string) {
    const record = records.find(item => item.id === id);
    if (!opened.includes(id) && record && !record.legacy) {
      if (record.status !== 'running') void getRun(id).then(result => applyRun(id, result))
        .catch(() => setMessage('Не удалось загрузить результаты с бэкенда.'));
      if (!record.workflow && record.workflowId && record.workflowRevision)
        void getRunWorkflow(record.workflowId, record.workflowRevision).then(workflow =>
          setRecords(previous => previous.map(item => item.id === id ? { ...item, workflow } : item)))
          .catch(() => setMessage('Не удалось загрузить сохранённую схему.'));
    }
  }

  function toggleWindow(id: string) {
    fetchWindow(id);
    setOpened(previous => previous.includes(id) ? previous.filter(value => value !== id) : [...previous, id]);
    setWindowOrder(previous => [...previous.filter(value => value !== id), ...(opened.includes(id) ? [] : [id])]);
  }

  function compareWindows(ids: string[]) {
    ids.forEach(fetchWindow);
    setOpened(ids);
    setWindowOrder(ids);
    setDialog(null);
  }

  async function removeRun(record: RunRecord, logsOnly: boolean) {
    if (!record.legacy) await deleteRun(record.id, logsOnly);
    if (logsOnly) {
      clearedLogs.current.add(record.id);
      setRecords(previous => previous.map(item => item.id === record.id
        ? { ...item, report: { ...item.report, steps: [] } } : item));
      return;
    }
    setRecords(previous => previous.filter(item => item.id !== record.id));
    setOpened(previous => previous.filter(id => id !== record.id));
    setWindowOrder(previous => previous.filter(id => id !== record.id));
    setRunId(previous => previous === record.id ? '' : previous);
  }

  async function importCsv(input: HTMLInputElement) {
    const csv = input.files?.[0];
    input.value = '';
    if (!csv || selected?.data.kind !== 'dataset') return;
    try {
      const result = await uploadCsv(csv, AbortSignal.timeout(12000));
      if (liveGraph.current !== graph) {
        setMessage('Схема изменилась во время загрузки. Выберите файл ещё раз.');
        return;
      }
      changeBlock(selected, { ...selected.data, config: { ...selected.data.config, dataset: result.reference } });
      setMessage('CSV загружен · ' + csv.name);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Не удалось загрузить CSV.');
    }
  }

  function loadRun(record: RunRecord) {
    if (running) return;
    try {
      load(parseGraph(record.workflow));
      setRunId(record.id);
      setMessage('Загружена схема выбранного запуска');
    } catch {
      setMessage('Схема запуска несовместима с текущей версией редактора');
    }
  }

  function showStorage(tab: LibraryTab) {
    if (editingLocked) return;
    setMenu(false);
    setStorageTab(tab);
    setDialog('storage');
  }

  function rememberRevision(value: CloudRevision) {
    setCloudRevisions(previous => [value, ...previous.filter(item => item.owner !== value.owner || item.id !== value.id)]);
  }

  return <main className="app">
    <header className="topbar">
      <a className="brand-link" data-route href="/" aria-label="На главную"><Logo/></a><i/>
      <div className="files">
        <button className="file-name" aria-expanded={menu} onClick={() => setMenu(!menu)}>
          <span>{graph.name || 'Без названия'}</span><ChevronDown size={15}/>
        </button>
        {menu && <>
          <div className="backdrop" onClick={() => setMenu(false)}/>
          <div className="menu">
            <label>Название схемы<input value={graph.name} disabled={running} maxLength={100}
              onChange={e => edit({ ...graph, name: e.target.value })}/></label>
            {autosaveEnabled && <small className="autosave-status" role="status">{{ idle: '', saving: 'Сохраняем изменения…',
              saved: 'Изменения сохранены локально', error: 'Ошибка локального сохранения' }[autosaveStatus]}</small>}
            <button disabled={running} onClick={() => load({ id: crypto.randomUUID(), name: 'Новая схема', nodes: [], edges: [] })}><FilePlus2/>Новая схема</button>
            <button disabled={editingLocked} onClick={() => void pinVersion()}><Save/>Сохранить версию схемы</button>
            <button disabled={running} onClick={() => file.current?.click()}><FolderOpen/>Импорт JSON</button>
            <button onClick={download}><Download/>Скачать JSON</button>
            <button disabled={editingLocked} onClick={() => showStorage('local')}><Database/>Локальные схемы</button>
            <button disabled={editingLocked} onClick={() => showStorage('cloud')}><Cloud/>Облачные схемы</button>
            <details className="examples-submenu">
              <summary><LayoutTemplate size={17}/>Примеры схем<ChevronRight size={16} className="submenu-arrow"/></summary>
              <div className="examples-list">
                {workflowExamples.map(item => <button key={item.id} disabled={editingLocked}
                  onClick={() => load(item.create())}>{item.title}</button>)}
              </div>
            </details>
            <hr/>
            <a data-route href="/"><Home/>Главная</a>
            <a data-route href="/docs"><BookOpen/>Документация</a>
            <a data-route href="/about"><Info/>О нас</a>
          </div>
        </>}
      </div>
      <div className="bar-actions">
        <GraphDisplay options={display} change={setDisplay}/>
        <button className="secondary review" aria-label="Проверить и показать план" disabled={editingLocked || !!requestStage} onClick={review}><CircleCheck/><span>Проверить</span></button>
        <div className="launch-group">
          {running ? <button className="primary stop" onClick={stop}>
            <Square fill="currentColor"/>Остановить</button> :
            <button className="primary" disabled={savingVersion || !!requestStage} onClick={start}><Play fill="currentColor"/>{resume ? 'Продолжить' : 'Запустить'}</button>}
          <RunOptions graph={graph} required={required.size} resume={resume} disabled={editingLocked}
            onBounds={boundaries => edit({ ...graph, boundaries })}
            onResume={value => { resetReview(); setPlan(null); if (panel === 'preview') setPanel(null); setResume(value); }}/>
        </div>
      </div>
    </header>
    <input type="file" hidden ref={file} accept=".json,application/json" onChange={e => void openFile(e.currentTarget)}/>
    <input type="file" hidden ref={sourceFile} accept=".csv,text/csv" onChange={event => void importCsv(event.currentTarget)}/>
    <input type="file" hidden ref={pluginFile} accept=".json,application/json" onChange={event => void importPlugin(event.currentTarget)}/>
    <div className={'canvas retro-surface' + (running ? ' is-running' : '')} ref={canvas}>
      <div className="retro-light" aria-hidden="true"/>
      <CanvasTooltip/>
      <ReactFlow<DisplayNode>
        nodes={graph.nodes.map(n => {
          const ports = blockPorts(n.data.kind);
          const failed = errors.has(n.id);
          return { ...n, selected: selection.has(n.id), ariaLabel: n.data.label + (failed ? ' · ошибка' : ''),
          data: { ...n.data, ports, portHints: portHints(n, ports),
            linking: !!linkStart?.handleId && linkStart.nodeId !== n.id, cached: expectedCache.has(n.id),
            error: errors.get(n.id),
            start: startIds.has(n.id), finish: finishIds.has(n.id), unused: !used.has(n),
            hideCaption: display.hideNodes, hideMarkers: display.hideMarkers,
            state: failed ? 'failed' : current === n.id ? 'active' : reused.has(n.id) ? 'reused' : completed.has(n.id) ? 'complete' : '' } };
        })}
        edges={graph.edges.map(e => {
          const output = blockPorts(nodesById.get(e.source)!.data.kind).outputs.find(port => port.name === e.sourceHandle);
          const input = blockPorts(nodesById.get(e.target)!.data.kind).inputs.find(port => port.name === e.targetHandle);
          const many = output?.many || input?.many;
          const state = current === e.target ? 'live' : reused.has(e.target) ? 'restored-edge' : completed.has(e.target) ? 'passed' : '';
          return { ...e, type: 'cable', selected: edgeId === e.id,
            data: { running: current === e.target, ports: (output?.label ?? e.sourceHandle) + ' → ' + (input?.label ?? e.targetHandle), obstacles,
              hideCaption: display.hideEdges,
              select: hand || running ? undefined : () => showEdge(e.id) },
            className: state + (many ? ' collection-edge' : '') };
        })}
        nodeTypes={nodeTypes} edgeTypes={edgeTypes} onNodesChange={changes}
        onNodeDragStart={() => { dragStart.current = graph; }}
        onNodeDragStop={() => {
          if (dragStart.current) {
            past.current = [...past.current.slice(-49), dragStart.current];
            future.current = [];
            dragStart.current = null;
          }
        }}
        onNodeClick={(event, node) => {
          if (!hand && !event.shiftKey && !event.ctrlKey && !event.metaKey) focus(node.id);
        }}
        onSelectionEnd={() => {
          setActive('');
          setEdgeId('');
          if (panel === 'connection' || panel === 'inspector') setPanel(null);
        }}
        onPaneClick={close}
        onPaneContextMenu={event => openContext(event)}
        onNodeContextMenu={(event, node) => openContext(event, node.id)}
        onEdgeClick={(_, edge) => showEdge(edge.id)}
        onConnect={link => connect(link)} onReconnect={(edge, link) => connect(link, edge)}
        onConnectStart={(_, params) => setLinkStart(params)}
        onConnectEnd={() => { reconnecting.current = null; setLinkStart(null); }}
        onClickConnectStart={(_, params) => setLinkStart(params)}
        onClickConnectEnd={() => setLinkStart(null)}
        onReconnectStart={(_, edge) => { reconnecting.current = edge.id; }}
        nodesDraggable={!editingLocked && !hand} nodesConnectable={!editingLocked && !hand} edgesReconnectable={!editingLocked && !hand}
        elementsSelectable={!running && !hand} panOnDrag={hand || running ? [0, 1] : [1]}
        selectionOnDrag={!running && !hand} selectionKeyCode={null}
        multiSelectionKeyCode={['Shift', 'Control', 'Meta']} deleteKeyCode={null}
        colorMode="dark" minZoom={minZoom} maxZoom={maxZoom}
        proOptions={{ hideAttribution: true }} className={hand ? 'hand' : ''}>
      </ReactFlow>
      {panel && hasPanel && <aside className="sheet" aria-label={titles[panel]}>
        <Heading title={titles[panel]} close={close}/>
        {panel === 'library' && <Library add={add} importPlugin={() => pluginFile.current?.click()}/>}
        {panel === 'connection' && selectedEdge && <EdgeInspector edge={selectedEdge} graph={graph}
          update={link => connect(link, selectedEdge)} remove={remove}/>}
        {panel === 'nodeLinks' && selected && <NodeConnections key={selected.id} node={selected} graph={graph}
          connect={link => { connect(link); focus(selected.id); }}/>}
        {panel === 'inspector' && selected && selection.size === 1 && <Inspector node={selected} graph={graph} run={run}
          change={data => changeBlock(selected, data)}
          remove={remove} duplicate={() => add(selected.data.kind, selected)}
          detach={id => edit({ ...graph, edges: graph.edges.filter(e => e.id !== id) })}
          reorder={(id, direction) => {
            const next = reorderInput(graph, id, direction);
            if (next !== graph) edit(next);
          }}
          connect={(from, port, out) => connect({ source: from.id, sourceHandle: out, target: selected.id, targetHandle: port })}
          addDataset={() => add('dataset')} openTable={() => openTable(selected.id)} chooseFile={() => sourceFile.current?.click()}/>}
        {panel === 'preview' && plan && <Review plan={plan} focus={focus} launch={start} retry={review}
          approved={!!approved} stage={requestStage} apiError={apiError}/>}
      </aside>}
      {!hand && !running && selection.size > 1 && <button className="disconnect" onClick={remove}>
        <Trash2/>Удалить выделенные блоки · {selection.size}</button>}
      {message && <div role="status" className="toast" onClick={() => setMessage('')}>
        {message.includes('ошиб') || message.startsWith('Не удалось') ? <CircleAlert/> :
          /^(Успех|Сохранена|Загружена|CSV загружен)/.test(message) ? <CircleCheck/> : <Info/>}
        <span>{message}</span>
      </div>}
      <div className="bottom">
        <Zoom fit={() => fit(240)}/>
        <div className="dock tools">
          <button title="Выбор" aria-label="Выбор" aria-pressed={!hand} onClick={() => setHand(false)}><MousePointer2/></button>
          <button title="Перемещение холста" aria-label="Перемещение холста" aria-pressed={hand} onClick={() => { close(); setHand(true); }}><Hand/></button>
          <i/><button className="add" disabled={running} onClick={() => { close(); if (panel !== 'library') setPanel('library'); }}><Plus/>Блок</button><i/>
          <button title="Отменить" aria-label="Отменить" disabled={!past.current.length || running} onClick={() => history(false)}><Undo2/></button>
          <button title="Повторить" aria-label="Повторить" disabled={!future.current.length || running} onClick={() => history(true)}><Redo2/></button>
        </div>
        <div className="dock run-dock">
          <button title="История запусков" aria-label="История запусков" onClick={() => setDialog('history')}><History/></button>
          <i/>
          <button title="Журнал запуска" aria-label="Журнал запуска" onClick={() => setDialog('log')}
            className={running ? 'in-progress' : ''}>
            <Activity/>{running && run.totalTrials > 0 && <span>{completedTrials(run)}/{run.totalTrials}</span>}
          </button>
        </div>
      </div>
      {opened.some(id => records.some(record => record.id === id)) && <div className="run-windows" aria-label="Сравнение запусков">
        {opened.map((id, index) => {
          const record = records.find(value => value.id === id);
          return record && <RunWindow key={id} record={record} running={running} index={index}
            level={windowOrder.indexOf(id) + 1}
            bringForward={() => setWindowOrder(previous => previous.at(-1) === id
              ? previous : [...previous.filter(value => value !== id), id])}
            close={() => toggleWindow(id)} load={() => loadRun(record)}/>;
        })}
      </div>}
    </div>
    {context && visible && <>
      <div className="context-dismiss" onClick={() => setContext(null)} onContextMenu={event => {
        event.preventDefault(); setContext(null);
      }}/>
      <div className="menu canvas-menu" style={{ left: context.x, top: context.y }} aria-label="Действия на холсте">
        {context.id ? <>
          <button autoFocus disabled={running} onClick={() => { setContext(null); setHand(false); focus(context.id!); }}><Pencil/>Редактировать</button>
          <button disabled={running} onClick={() => {
            setContext(null); setHand(false); focus(context.id!); setPanel('nodeLinks');
          }}><Link2/>Соединить</button>
          <button disabled={running} onClick={() => moveBoundary('starts', context.id!)}><Play/>
            {starts.includes(context.id) ? 'Снять старт' : starts.length ? 'Перенести старт сюда' : 'Назначить старт'}
          </button>
          <button disabled={running} onClick={() => moveBoundary('finishes', context.id!)}><Flag/>
            {finishes.includes(context.id) ? 'Снять финиш' : finishes.length ? 'Перенести финиш сюда' : 'Назначить финиш'}
          </button>
          <button className="danger" disabled={running} onClick={() => {
            const id = context.id!;
            edit({ ...graph, nodes: graph.nodes.filter(node => node.id !== id),
              edges: graph.edges.filter(edge => edge.source !== id && edge.target !== id) });
            close();
          }}><Trash2/>Удалить блок</button>
        </> : <>
          <button autoFocus disabled={running} onClick={() => {
            close(); placement.current = context.position; setPanel('library');
          }}><Plus/>Добавить блок</button>
          <button disabled={running} onClick={() => { setContext(null); file.current?.click(); }}><FolderOpen/>Импорт JSON</button>
          <button onClick={() => { setContext(null); download(); }}><Download/>Экспорт схемы</button>
        </>}
      </div>
    </>}
    {visible && dialog === 'log' && <Viewer key="log" title="Журнал запуска" close={() => setDialog(null)} resizable><RunLog run={run}/></Viewer>}
    {visible && dialog === 'history' && <Viewer key="history" title="История запусков" close={() => setDialog(null)}>
      <RunHistory records={records} workflowId={graph.id} compare={compareWindows} opened={opened} toggle={toggleWindow} close={() => setDialog(null)}
        loading={historyLoading} loadError={historyError} remove={removeRun}/>
    </Viewer>}
    {visible && dialog === 'storage' && <Viewer key="storage" title="Хранилище схем" close={() => setDialog(null)}>
      <WorkflowLibrary tab={storageTab} graph={graph} session={cloudSession} setSession={setCloudSession} flushAutosave={flushAutosave}
        onDelete={(tab, id) => {
          if (tab === 'local' && id === graph.id) setAutosaveEnabled(false);
          if (tab === 'cloud') setCloudRevisions(previous =>
            previous.filter(item => item.owner !== cloudSession?.owner || item.id !== id));
        }}
        revision={cloudRevisions.find(item => item.owner === cloudSession?.owner && item.id === graph.id) ?? null}
        setRevision={rememberRevision} open={(next, revision, preserve) => {
          load(next, preserve);
          setMessage('Загружена схема · ' + (next.name || 'Без названия'));
          if (revision) rememberRevision(revision);
          setDialog(null);
        }}/>
    </Viewer>}
    {visible && dialog === 'table' && table && <Viewer key="table" title={table.data.label || 'Таблица'} close={() => setDialog(null)}>
      <TableView graph={graph} node={table} run={run}/>
    </Viewer>}
  </main>;
}

function readLocation() {
  const path = location.pathname.replace(/\/$/, '') || '/';
  return { path, exampleName: new URLSearchParams(location.search).get('example') };
}

export default function App() {
  const [route, setRoute] = useState(readLocation);
  const [visitedEditor, setVisitedEditor] = useState(route.path === '/editor');
  const inEditor = route.path === '/editor';

  useEffect(() => {
    function onNavigate() {
      const next = readLocation();
      setRoute(next);
      if (next.path === '/editor') setVisitedEditor(true);
    }
    window.addEventListener('popstate', onNavigate);
    return () => window.removeEventListener('popstate', onNavigate);
  }, []);

  useEffect(() => {
    const title = inEditor ? 'Редактор' : route.path === '/docs' ? 'Документация' : route.path === '/about' ? 'О нас' : '';
    document.title = title ? title + ' · NotEnoughFeatures' : 'NotEnoughFeatures';
  }, [inEditor, route.path]);

  function navigate(event: MouseEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const link = (event.target as Element).closest<HTMLAnchorElement>('a[data-route]');
    if (!link) return;
    event.preventDefault();
    window.history.pushState(null, '', link.href);
    const next = readLocation();
    setRoute(next);
    if (next.path === '/editor') setVisitedEditor(true);
    window.scrollTo(0, 0);
  }

  const publicPath = route.path === '/docs' || route.path === '/about' ? route.path : '/';
  return <div onClick={navigate}>
    {visitedEditor && <div hidden={!inEditor}><ReactFlowProvider>
      <Editor exampleName={route.exampleName} visible={inEditor}/>
    </ReactFlowProvider></div>}
    {!inEditor && <PublicPages path={publicPath}/>}
  </div>;
}
