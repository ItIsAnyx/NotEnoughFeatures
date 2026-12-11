import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CloudUpload, FolderOpen, LogOut, Trash2 } from 'lucide-react';
import { requestJson, WorkflowApiError } from './api';
import { catalog, fieldError, parseGraph, serialize, type Graph } from './graph';

type Summary = { id: string; name: string; updatedAt: string };
type CloudSummary = Summary & { revision: number };
type Version = { revision: number; createdAt: string };
type Snapshot = { workflow: unknown; revision: number };
export type CloudSession = { token: string; owner: string; email: string };
export type CloudRevision = { owner: string; id: string; revision: number };
export type LibraryTab = 'local' | 'saved' | 'cloud';

const cloudPath = '/api/cloud/workflows';
const libraryPaths = { local: '/api/drafts', saved: '/api/workflows', cloud: cloudPath };
const tabLabels = { local: 'Черновики', saved: 'Локальные схемы', cloud: 'Облако' };
const itemPath = (id: string) => cloudPath + '/' + encodeURIComponent(id);
const formatDate = (time: string) => new Date(time).toLocaleString('ru');

async function authenticate(email: string, password: string, register: boolean, signal: AbortSignal): Promise<CloudSession | null> {
  const { projectUrl, publishableKey } = await requestJson<{ projectUrl: string; publishableKey: string }>(
    cloudPath + '/auth-config', { signal },
  ).catch(error => {
    if (error instanceof WorkflowApiError && error.status === 503)
      throw new Error('Включите облако и укажите NEF_SUPABASE_PUBLISHABLE_KEY в .env.');
    throw error;
  });
  const endpoint = register ? '/auth/v1/signup' : '/auth/v1/token?grant_type=password';
  const response = await fetch(new URL(endpoint, projectUrl), {
    method: 'POST', credentials: 'omit', redirect: 'error',
    headers: { apikey: publishableKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
  });
  if (!response.ok) throw new Error(register ? 'Регистрация не удалась. Проверьте email и требования к паролю.' :
    'Вход не удался. Проверьте email, пароль и подтверждение почты.');
  const session = await response.json();
  if (register && !session.access_token) return null;
  if (!session.access_token || !session.user?.id) throw new Error('Supabase не вернул данные сессии.');
  return { token: session.access_token, owner: session.user.id, email: session.user.email || email };
}

export function WorkflowLibrary({
  tab: initialTab, graph, session, setSession, revision, setRevision, open, flushDraft, onDelete,
}: {
  tab: LibraryTab; graph: Graph;
  session: CloudSession | null; setSession: (value: CloudSession | null) => void;
  revision: CloudRevision | null; setRevision: (value: CloudRevision) => void;
  open: (graph: Graph, revision?: CloudRevision) => void;
  flushDraft: () => Promise<void>;
  onDelete: (tab: LibraryTab, id: string) => void;
}) {
  const [tab, setTab] = useState(initialTab);
  const [local, setLocal] = useState<Summary[]>([]);
  const [cloud, setCloud] = useState<CloudSummary[]>([]);
  const [versions, setVersions] = useState<{ id: string; items: Version[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [register, setRegister] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const active = useRef<AbortController | null>(null);
  const latest = cloud.find(row => row.id === graph.id)?.revision;
  const known = revision?.owner === session?.owner && revision?.id === graph.id ? revision.revision : 0;

  function report(error: unknown) {
    if (error instanceof WorkflowApiError && error.status === 401) {
      setSession(null);
      setCloud([]);
      setVersions(null);
    }
    setError(error instanceof Error ? error.message : 'Операцию не удалось выполнить.');
  }

  useEffect(() => {
    if (tab === 'cloud' && !session) {
      setBusy(false);
      return;
    }
    const request = new AbortController();
    const path = libraryPaths[tab] + (tab === 'saved' ? '?limit=100' : '');
    setBusy(true);
    const ready = tab === 'local' ? flushDraft() : Promise.resolve();
    ready.then(() => requestJson<CloudSummary[]>(path, { signal: request.signal, token: tab === 'cloud' ? session?.token : undefined }))
      .then(rows => {
        if (request.signal.aborted) return;
        if (tab === 'cloud') setCloud(rows);
        else setLocal(rows);
      })
      .catch(error => { if (!request.signal.aborted) report(error); })
      .finally(() => { if (!request.signal.aborted) setBusy(false); });
    return () => request.abort();
  }, [tab, session, refresh, flushDraft]);

  useEffect(() => () => active.current?.abort(), []);

  async function action(run: (signal: AbortSignal) => Promise<void>) {
    if (busy || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await run(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) report(error);
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    void action(async signal => {
      const state = await authenticate(String(values.get('email')), String(values.get('password')), register, signal);
      form.reset();
      if (signal.aborted) return;
      if (state) setSession(state);
      else {
        setRegister(false);
        setNotice('Подтвердите адрес по ссылке из письма Supabase, затем войдите.');
      }
    });
  }

  function publish(expectedRevision = known) {
    if (!session) return;
    if (!graph.name.trim()) { setError('Укажите название схемы перед публикацией.'); return; }
    for (const { data } of graph.nodes) {
      const field = catalog[data.kind].fields.find(field => fieldError(field, data.config[field.key]));
      if (field || !data.label.trim()) {
        setError(`Проверьте поле «${field?.label ?? 'Название блока'}» в блоке «${data.label || catalog[data.kind].title}».`);
        return;
      }
    }
    void action(async signal => {
      const result = await requestJson<Snapshot>(itemPath(graph.id), {
        method: 'PUT', token: session.token, signal,
        body: JSON.stringify({ expectedRevision, workflow: JSON.parse(serialize(graph)) }),
        conflict: 'Облачная схема уже изменилась. Обновите список версий перед публикацией.',
      });
      if (signal.aborted) return;
      setRevision({ owner: session.owner, id: graph.id, revision: result.revision });
      setNotice('Сохранено в облаке · версия ' + result.revision);
      setVersions(null);
      setRefresh(value => value + 1);
    });
  }

  function openCloud(id: string, number: number) {
    if (!session) return;
    void action(async signal => {
      const result = await requestJson<Snapshot>(itemPath(id) + '/versions/' + number, { token: session.token, signal });
      if (!signal.aborted) open(parseGraph(JSON.stringify(result.workflow), { draft: true }),
        { owner: session.owner, id, revision: result.revision });
    });
  }

  function listVersions(id: string) {
    if (!session) return;
    if (versions?.id === id) { setVersions(null); return; }
    void action(async signal => {
      const items = await requestJson<Version[]>(itemPath(id) + '/versions', { token: session.token, signal });
      if (!signal.aborted) setVersions({ id, items });
    });
  }

  function remove(row: Summary, cloudRevision?: number) {
    const name = row.name || 'Без названия';
    const message = tab === 'local' ? `Удалить черновик «${name}»?` :
      `Удалить схему «${name}» и все её версии ${tab === 'cloud' ? 'из облака' : 'из локальной базы'}?`;
    if (!window.confirm(message)) return;
    void action(async signal => {
      if (tab === 'local') await flushDraft();
      const path = libraryPaths[tab] + '/' + encodeURIComponent(row.id) +
        (tab === 'cloud' ? '?revision=' + cloudRevision : '');
      try {
        await requestJson(path, {
          method: 'DELETE', token: tab === 'cloud' ? session?.token : undefined, signal,
          conflict: tab === 'saved' ? 'На версии схемы ссылаются запуски. Сначала удалите эти записи в истории запусков.' :
            'Схема изменилась с момента загрузки списка. Обновите список перед удалением.',
        });
      } catch (error) {
        if (tab === 'cloud' && error instanceof WorkflowApiError && error.status === 403)
          throw new Error('В Supabase нужно выдать роли приложения право DELETE на nef_cloud.workflows.');
        if (tab !== 'saved' || !(error instanceof WorkflowApiError) || error.status !== 404) throw error;
      }
      onDelete(tab, row.id);
      if (signal.aborted) return;
      if (tab === 'cloud') {
        setCloud(rows => rows.filter(item => item.id !== row.id));
        setVersions(current => current?.id === row.id ? null : current);
      } else setLocal(rows => rows.filter(item => item.id !== row.id));
      setNotice('Удалено · ' + name);
    });
  }

  return <div className="panel-body workflow-library">
    <div className="tabs">
      {(['local', 'saved', 'cloud'] as const).map(value => <button key={value} aria-pressed={tab === value}
        disabled={busy} onClick={() => { setTab(value); setLocal([]); setError(''); setNotice(''); }}>
        {tabLabels[value]}
      </button>)}
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {notice && <p className="success" role="status">{notice}</p>}
    {tab !== 'cloud' && <>
      {!local.length && !busy && <p className="subtle">{tab === 'local'
        ? 'Черновик появится после изменений в редакторе.' : 'Схема появится после первого запуска.'}</p>}
      {local.map(row => <div className="history-row" key={row.id}>
        <div><strong>{row.name || 'Без названия'}</strong><small>{formatDate(row.updatedAt)}</small></div>
        <div className="storage-actions">
          <button className="secondary" disabled={busy} onClick={() => void action(async signal => {
            const path = libraryPaths[tab] + '/' + encodeURIComponent(row.id);
            const document = tab === 'local' ? await requestJson(path, { signal }) :
              (await requestJson<Snapshot>(path, { signal })).workflow;
            if (!signal.aborted) open(parseGraph(JSON.stringify(document), { draft: true }));
          })}><FolderOpen/>Открыть</button>
          <button className="danger" disabled={busy} aria-label={'Удалить ' + row.name} onClick={() => remove(row)}><Trash2 size={16}/></button>
        </div>
      </div>)}
    </>}
    {tab === 'cloud' && !session && <form className="storage-form" onSubmit={login}>
      <label>Email<input type="email" name="email" required autoComplete="username"/></label>
      <label>Пароль<input type="password" name="password" required autoComplete={register ? 'new-password' : 'current-password'}/></label>
      <div className="storage-actions">
        <button className="primary" type="submit" disabled={busy}>{register ? 'Создать аккаунт' : 'Войти в Supabase'}</button>
        <button type="button" disabled={busy} onClick={() => { setRegister(!register); setError(''); setNotice(''); }}>
          {register ? 'У меня есть аккаунт' : 'Регистрация'}
        </button>
      </div>
    </form>}
    {tab === 'cloud' && session && <>
      <div className="run-state"><strong>{session.email}</strong>
        <button disabled={busy} onClick={() => { setSession(null); setCloud([]); setVersions(null); setNotice(''); }}>
          <LogOut/>Выйти
        </button>
      </div>
      {latest && latest !== known ? <>
        <small>На холсте другая редакция этой схемы. Публикация добавит версию после №{latest}.</small>
        <button className="secondary" disabled={busy} onClick={() => publish(latest)}><CloudUpload/>Опубликовать после версии {latest}</button>
      </> : <button className="primary" disabled={busy} onClick={() => publish()}><CloudUpload/>Опубликовать текущую схему</button>}
      {!cloud.length && !busy && <p className="subtle">В облаке пока нет схем.</p>}
      {cloud.map(row => <div className="cloud-workflow" key={row.id}>
        <div className="history-row">
          <div><strong>{row.name}</strong><small>Версия {row.revision} · {formatDate(row.updatedAt)}</small></div>
          <div className="storage-actions">
            <button disabled={busy} onClick={() => listVersions(row.id)} aria-expanded={versions?.id === row.id}>Версии</button>
            <button className="secondary" disabled={busy} onClick={() => openCloud(row.id, row.revision)}>Открыть</button>
            <button className="danger" disabled={busy} aria-label={'Удалить ' + row.name}
              onClick={() => remove(row, row.revision)}><Trash2 size={16}/></button>
          </div>
        </div>
        {versions?.id === row.id && versions.items.map(item => <button key={item.revision} disabled={busy}
          onClick={() => openCloud(row.id, item.revision)}>Открыть версию {item.revision} · {formatDate(item.createdAt)}</button>)}
      </div>)}
    </>}
    {busy && <small role="status">Загрузка…</small>}
    {!busy && session && tab === 'cloud' && <button onClick={() => { setError(''); setRefresh(value => value + 1); }}>Обновить список</button>}
  </div>;
}
