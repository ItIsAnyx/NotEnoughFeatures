import type { Run } from './experiment';

type Diagnostic = {
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
  nodeId?: string | null;
  configPath?: (string | number)[] | null;
  port?: string | null;
};

type ReviewResponse = {
  topologicalOrder: string[];
  reused: string[];
  sourceRevision?: number | null;
  sourceStartedAt?: string | null;
  valid: boolean;
  diagnostics: Diagnostic[];
  reviewToken: string | null;
  totalTrials: number;
};

type StartResponse = { id: string; startedAt: string; mode: 'server'; workflowRevision: number; totalTrials: number };

export class WorkflowApiError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

export async function requestJson<T>(path: string, {
  method = 'GET', body, token, signal, keepalive, conflict,
}: {
  method?: string; body?: string | Blob; token?: string; signal?: AbortSignal;
  keepalive?: boolean; conflict?: string;
} = {}): Promise<T> {
  const timeout = AbortSignal.timeout(12000);
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers: { ...(typeof body === 'string' ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      keepalive,
    });
  } catch {
    if (signal?.aborted) throw signal.reason;
    throw new WorkflowApiError('Сервер не ответил. Проверьте запуск бэкенда и повторите попытку.');
  }
  if (response.status === 409) throw new WorkflowApiError(conflict ?? 'Данные уже изменились. Обновите список.', 409);
  if (response.status === 401) throw new WorkflowApiError('Сессия истекла. Войдите в облако заново.', 401);
  if (response.status === 413) throw new WorkflowApiError('CSV должен занимать не больше 4 МБ.', 413);
  if (response.status === 422) throw new WorkflowApiError('Сервер не принял формат схемы. Проверьте настройки блоков.', 422);
  if (!response.ok) throw new WorkflowApiError('Ошибка сервера · HTTP ' + response.status, response.status);
  if (response.status === 204) return undefined as T;
  try {
    return await response.json() as T;
  } catch {
    throw new WorkflowApiError('Сервер вернул ответ в неожиданном формате.');
  }
}

export function reviewWorkflow(workflow: string, signal: AbortSignal, resume = false) {
  return requestJson<ReviewResponse>('/api/experiments/preview?resume=' + resume, { method: 'POST', body: workflow, signal });
}

export function startWorkflow(workflow: string, reviewToken: string, signal: AbortSignal, resume = false) {
  return requestJson<StartResponse>('/api/experiments/start', {
    method: 'POST', body: JSON.stringify({ workflow: JSON.parse(workflow), reviewToken, resume }), signal,
    conflict: 'Проверка устарела. Проверьте схему ещё раз.',
  });
}

export function getRun(id: string, signal?: AbortSignal) {
  return requestJson<Run>('/api/experiments/' + encodeURIComponent(id), { signal });
}

export type RunSummary = Omit<Run, 'report' | 'legacy'> & {
  name: string; workflowId: string; revision: number; startedAt: string;
};

export async function listRuns(signal: AbortSignal) {
  const rows: RunSummary[] = [];
  for (let offset = 0; ; offset += 100) {
    const page = await requestJson<RunSummary[]>('/api/experiments?limit=100&offset=' + offset, { signal });
    rows.push(...page);
    if (page.length < 100) return rows;
  }
}

export function deleteRun(id: string, logsOnly: boolean) {
  return requestJson('/api/experiments/' + encodeURIComponent(id) + (logsOnly ? '/logs' : ''), {
    method: 'DELETE', conflict: 'Сначала остановите запуск и дождитесь завершения.',
  });
}

export async function getRunWorkflow(workflowId: string, revision: number) {
  const result = await requestJson<{ workflow: unknown }>(
    '/api/workflows/' + encodeURIComponent(workflowId) + '/versions/' + revision,
  );
  return JSON.stringify(result.workflow);
}

export function stopWorkflow(id: string) {
  return requestJson('/api/experiments/' + encodeURIComponent(id) + '/stop', { method: 'POST' });
}

export function uploadCsv(file: File, signal: AbortSignal) {
  return requestJson<{ reference: string }>('/api/datasets?name=' + encodeURIComponent(file.name),
    { method: 'POST', body: file, signal });
}
