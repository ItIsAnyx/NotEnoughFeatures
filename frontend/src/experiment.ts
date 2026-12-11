import { blockPorts, catalog, fieldError, type Block, type Graph } from './graph';
import { isMetric } from './metrics';

type Issue = { node?: Block; text: string };
export type Plan = { issues: Issue[]; warnings: Issue[]; total: number };
export type Step = {
  ids: string[]; label: string; completed: number; detail?: string;
  at?: string; level?: 'info' | 'warning' | 'error'; context?: string; durationMs?: number; trace?: string;
};
export type Cell = string | number | boolean | null;
export type Dataset = {
  name: string; columns: string[]; rows: Cell[][]; target?: string; rowCount: number;
  categories?: Record<string, { ordered: boolean; levels: string[] }>;
  oneHot?: string[];
};
export type Measurement = {
  nodeId: string; dataset: string; model: string; split: string; count: number;
  values: Record<string, number>; matrix?: number[];
};
export type RunReport = {
  active?: string | null; finished?: string[]; steps?: Step[]; completedTrials?: number;
  measurements?: Measurement[]; tables?: Record<string, Dataset[]>;
  artifacts?: { id: number; name: string; nodeId: string }[];
};
export type Run = {
  id: string; totalTrials: number; completedTrials: number;
  status: 'running' | 'stopped' | 'done' | 'failed';
  report: RunReport; legacy?: boolean;
};

export function completedTrials(run: Run) {
  return run.report.completedTrials ?? run.completedTrials;
}

export function workflowUsage(graph: Graph) {
  const byId = new Map(graph.nodes.map(node => [node.id, node]));
  const incoming = (node: Block, port?: string) => graph.edges
    .filter(e => e.target === node.id && (!port || e.targetHandle === port))
    .map(e => byId.get(e.source)!);
  const used = new Set<Block>();
  const ordered: Block[] = [];
  function visit(node: Block) {
    if (used.has(node)) return;
    used.add(node);
    incoming(node).forEach(visit);
    ordered.push(node);
  }
  const explicitFinishes = graph.boundaries?.finishes;
  const sinks = graph.nodes.filter(node => explicitFinishes ? explicitFinishes.includes(node.id) :
    isMetric(node.data.kind) || ['save', 'fit', 'train', 'predict', 'chat', 'aiLog'].includes(node.data.kind) ||
    (node.data.kind === 'table' && incoming(node).length > 0));
  sinks.forEach(visit);
  const downstream = new Map<string, string[]>();
  const hasInput = new Set<string>();
  for (const edge of graph.edges) {
    if (!used.has(byId.get(edge.source)!) || !used.has(byId.get(edge.target)!)) continue;
    const targets = downstream.get(edge.source) ?? [];
    targets.push(edge.target);
    downstream.set(edge.source, targets);
    hasInput.add(edge.target);
  }
  const starts = graph.boundaries?.starts ?? ordered.filter(node => !hasInput.has(node.id)).map(node => node.id);
  const finishes = explicitFinishes ?? sinks.filter(node => !downstream.has(node.id)).map(node => node.id);
  return { byId, incoming, used, ordered, starts, finishes, downstream };
}

export function preview(graph: Graph): Plan {
  const issues: Issue[] = [];
  const warnings: Issue[] = [];
  const { byId, incoming, used, starts, finishes, downstream } = workflowUsage(graph);
  if (!starts.length) issues.push({ text: 'Назначьте старт через ПКМ на блоке' });
  if (!finishes.length) issues.push({ text: 'Назначьте финиш через ПКМ на блоке' });
  if (starts.length && finishes.length) {
    const visited = new Set<string>();
    const pending = [...starts];
    while (pending.length) {
      const id = pending.pop()!;
      if (visited.has(id)) continue;
      visited.add(id);
      pending.push(...(downstream.get(id) ?? []));
    }
    for (const id of starts) if (!used.has(byId.get(id)!))
      issues.push({ node: byId.get(id), text: 'От этого старта нет пути до финиша' });
    for (const id of finishes) if (!visited.has(id))
      issues.push({ node: byId.get(id), text: 'До этого финиша нет пути от старта' });
  }
  if (!graph.name.trim()) issues.push({ text: 'Укажите название схемы' });
  for (const node of graph.nodes) {
    if (!used.has(node)) {
      warnings.push({ node, text: 'Блок не участвует в запуске' });
      continue;
    }
    const def = catalog[node.data.kind];
    if (!node.data.label.trim()) issues.push({ node, text: 'Введите название блока' });
    for (const field of def.fields) {
      const reason = fieldError(field, node.data.config[field.key]);
      if (reason) issues.push({ node, text: field.label + ' — ' + reason });
    }
    if (node.data.kind === 'cast' && node.data.config.type === 'Порядковая категория') {
      const levels = String(node.data.config.category_order ?? '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
      if (!levels.length || new Set(levels).size !== levels.length)
        issues.push({ node, text: 'Укажите порядок категорий. По одному уникальному значению на строку.' });
    }
    for (const port of blockPorts(node.data.kind).inputs) {
      if (!port.optional && !incoming(node, port.name).length)
        issues.push({ node, text: 'Подключите вход «' + port.label + '»' });
    }
    if (used.has(node) && node.data.kind.startsWith('plugin.'))
      issues.push({ node, text: 'Импортирован контракт блока. Для запуска нужен исполнитель плагина.' });
    if (node.data.kind === 'chat') {
      const [client] = incoming(node, 'client');
      if (client && !String(node.data.config.model || client.data.config.model || '').trim())
        issues.push({ node, text: 'Укажите модель в запросе или в подключении' });
    }
  }
  return { issues, warnings, total: 0 };
}
