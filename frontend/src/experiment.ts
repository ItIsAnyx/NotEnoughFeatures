import { blockPorts, catalog, fieldError, type Block, type Graph } from './graph';
import { isMetric } from './metrics';

type Issue = { node?: Block; text: string };
export type Plan = {
  issues: Issue[]; warnings: Issue[]; total: number;
  execute?: Block[]; reused?: Block[]; source?: string;
};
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
  failed?: string[]; reused?: string[]; sourceRunId?: string;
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
  const parents = new Map<string, Block[]>(), children = new Map<string, string[]>();
  const byPort = new Map<string, Block[]>();
  for (const edge of graph.edges) {
    const source = byId.get(edge.source);
    if (!source || !byId.has(edge.target)) continue;
    const port = edge.target + ':' + edge.targetHandle;
    if (!parents.has(edge.target)) parents.set(edge.target, []);
    if (!byPort.has(port)) byPort.set(port, []);
    if (!children.has(edge.source)) children.set(edge.source, []);
    parents.get(edge.target)!.push(source);
    byPort.get(port)!.push(source);
    children.get(edge.source)!.push(edge.target);
  }
  const incoming = (node: Block, port?: string) =>
    (port ? byPort.get(node.id + ':' + port) : parents.get(node.id)) ?? [];
  const explicitStarts = graph.boundaries?.starts;
  const reachable = new Set(explicitStarts);
  for (const id of reachable) {
    for (const target of children.get(id) ?? []) reachable.add(target);
  }

  const explicitFinishes = graph.boundaries?.finishes;
  const endpoints = new Set(explicitFinishes);
  const sinks = graph.nodes.filter(node => explicitFinishes ? endpoints.has(node.id) :
    (!explicitStarts || reachable.has(node.id)) && (
      isMetric(node.data.kind) || ['save', 'fit', 'train', 'predict', 'chat', 'aiLog'].includes(node.data.kind) ||
      (node.data.kind === 'table' && parents.has(node.id))));
  // A Set iterator visits additions exactly once even when many paths meet.
  const used = new Set(sinks);
  for (const node of used) {
    for (const parent of incoming(node)) used.add(parent);
  }
  const starts = explicitStarts ?? [...used].filter(node => !parents.has(node.id)).map(node => node.id);
  const finishes = explicitFinishes ?? sinks.filter(node =>
    !children.get(node.id)?.some(id => used.has(byId.get(id)!))).map(node => node.id);
  const required = new Set<string>();
  if (explicitStarts) for (const node of used) if (!reachable.has(node.id)) required.add(node.id);
  return { byId, incoming, used, starts, finishes, reachable, required };
}

export function preview(graph: Graph, usage = workflowUsage(graph)): Plan {
  const issues: Issue[] = [];
  const warnings: Issue[] = [];
  const { byId, incoming, used, starts, finishes, reachable } = usage;
  if (!starts.length) issues.push({ text: 'Назначьте старт через ПКМ на блоке' });
  if (!finishes.length) issues.push({ text: 'Назначьте финиш через ПКМ на блоке' });
  if (starts.length && finishes.length) {
    for (const id of starts) if (!used.has(byId.get(id)!))
      issues.push({ node: byId.get(id), text: 'От этого старта нет пути до финиша' });
    for (const id of finishes) if (graph.boundaries?.starts && !reachable.has(id))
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
