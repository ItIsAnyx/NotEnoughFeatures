import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CloudUpload, FolderOpen, LogOut, Trash2 } from 'lucide-react';
import { requestJson, WorkflowApiError } from './api';
import { catalog, fieldError, parseGraph, serialize, type Graph } from './graph';

type Summary = { id: string; name: string; updatedAt: string; revision: number; editable?: boolean };
type Version = { revision: number; createdAt: string };
type Snapshot = { workflow: unknown; revision: number };
export type CloudSession = { token: string; owner: string; email: string };
export type CloudRevision = { owner: string; id: string; revision: number };
export type LibraryTab = 'local' | 'cloud';

const cloudPath = '/api/cloud/workflows';
const libraryPaths = { local: '/api/workflows', cloud: cloudPath };
const tabLabels = { local: 'Локальные схемы', cloud: 'Облако' };
const itemPath = (id: string) => cloudPath + '/' + encodeURIComponent(id);
const formatDate = (time: string) => new Date(time).toLocaleString('ru');

async function listAll<T>(path: string, signal: AbortSignal, token?: string) {
  const result: T[] = [];
  for (let offset = 0; ; offset += 100) {
    const page = await requestJson<T[]>(path + '?limit=100&offset=' + offset, { signal, token });
    result.push(...page);
    if (page.length < 100) return result;
  }
}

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
  tab: initialTab, graph, session, setSession, revision, setRevision, open, flushAutosave, onDelete,
}: {
  tab: LibraryTab; graph: Graph;
  session: CloudSession | null; setSession: (value: CloudSession | null) => void;
  revision: CloudRevision | null; setRevision: (value: CloudRevision) => void;
  open: (graph: Graph, revision?: CloudRevision, preserve?: boolean) => void;
  flushAutosave: () => Promise<void>;
  onDelete: (tab: LibraryTab, id: string) => void;
}) {
  const [tab, setTab] = useState(initialTab);
  const [local, setLocal] = useState<Summary[]>([]);
  const [cloud, setCloud] = useState<Summary[]>([]);
  const [versions, setVersions] = useState<{ id: string; items: Version[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [register, setRegister] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const active = useRef<AbortController | null>(null);
  const [picked, setPicked] = useState(new Set<string>());
  const rows = tab === 'cloud' ? cloud : local;
  const chosen = rows.filter(row => picked.has(row.id));
  const path = libraryPaths[tab];
  const token = tab === 'cloud' ? session?.token : undefined;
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
    setPicked(new Set());
    setVersions(null);
    setBusy(true);
    const ready = tab === 'local' ? flushAutosave() : Promise.resolve();
    ready.then(() => listAll<Summary>(path, request.signal, token))
      .then(rows => {
        if (request.signal.aborted) return;
        if (tab === 'cloud') setCloud(rows);
        else setLocal(rows);
      })
      .catch(error => { if (!request.signal.aborted) report(error); })
      .finally(() => { if (!request.signal.aborted) setBusy(false); });
    return () => request.abort();
  }, [tab, session, refresh, flushAutosave, path, token]);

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

  function openVersion(row: Summary, number = row.revision) {
    void action(async signal => {
      const result = await requestJson<Snapshot>(path + '/' + encodeURIComponent(row.id) + '/versions/' + number, { token, signal });
      if (signal.aborted) return;
      const cloudRevision = tab === 'cloud' && session ? { owner: session.owner, id: row.id, revision: result.revision } : undefined;
      open(parseGraph(JSON.stringify(result.workflow), { draft: true }), cloudRevision, tab === 'cloud' || number !== row.revision);
    });
  }

  function listVersions(id: string) {
    if (versions?.id === id) { setVersions(null); return; }
    void action(async signal => {
      const items = await listAll<Version>(path + '/' + encodeURIComponent(id) + '/versions', signal, token);
      if (!signal.aborted) setVersions({ id, items });
    });
  }

  function remove(items: Summary[]) {
    const what = items.length === 1 ? '«' + (items[0].name || 'Без названия') + '»' : 'выбранные схемы (' + items.length + ')';
    if (!items.length || !window.confirm('Удалить ' + what + ' и все версии из ' +
        (tab === 'cloud' ? 'облака' : 'локальной базы') + '?')) return;
    void action(async signal => {
      if (tab === 'local') await flushAutosave();
      const removed = new Set<string>();
      const reasons = new Set<string>();
      for (const row of items) {
        if (signal.aborted) break;
        try {
          const query = new URLSearchParams({ revision: String(row.revision) });
          if (tab === 'local') query.set('updatedAt', row.updatedAt);
          await requestJson(path + '/' + encodeURIComponent(row.id) + '?' + query, {
            method: 'DELETE', token, signal,
            conflict: tab === 'local' ? 'Схема изменилась или связана с сохранёнными запусками. Проверьте историю запусков.' :
              'Облачная схема изменилась. Обновите список перед удалением.',
          });
        } catch (error) {
          if (signal.aborted) return;
          if (error instanceof WorkflowApiError && error.status === 401) { report(error); break; }
          if (!(error instanceof WorkflowApiError && error.status === 404)) {
            reasons.add(error instanceof WorkflowApiError && error.status === 403 ?
              'В Supabase требуется право DELETE на nef_cloud.workflows.' :
              error instanceof Error ? error.message : 'Ошибка удаления');
            continue;
          }
        }
        removed.add(row.id);
        onDelete(tab, row.id);
      }
      if (signal.aborted) return;
      const update = tab === 'cloud' ? setCloud : setLocal;
      update(previous => previous.filter(row => !removed.has(row.id)));
      setVersions(previous => previous && removed.has(previous.id) ? null : previous);
      setPicked(previous => new Set([...previous].filter(id => !removed.has(id))));
      if (removed.size) setNotice('Удалено схем · ' + removed.size);
      if (reasons.size) setError('Не удалено · ' + (items.length - removed.size) + '. ' + [...reasons].join(' '));
    });
  }

  return <div className="panel-body workflow-library">
    <div className="tabs">
      {(['local', 'cloud'] as const).map(value => <button key={value} aria-pressed={tab === value}
        disabled={busy} onClick={() => {
          if (tab === value) return;
          setTab(value); setLocal([]); setPicked(new Set()); setVersions(null); setError(''); setNotice('');
        }}>
        {tabLabels[value]}
      </button>)}
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {notice && <p className="success" role="status">{notice}</p>}
    {tab === 'local' && <small>Правки сохраняются в рабочей версии. Запуск и команда «Сохранить версию схемы» фиксируют её. Следующие изменения попадут в новую версию.</small>}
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
    </>}
    {tab === 'local' && !local.length && !busy && <small>Первая правка на холсте создаст локальную схему.</small>}
    {(tab === 'local' || session) && !!rows.length && <>
      <div className="history-batch storage-batch">
        <label><input type="checkbox" checked={chosen.length === rows.length} disabled={busy}
          ref={box => { if (box) box.indeterminate = chosen.length > 0 && chosen.length < rows.length; }}
          onChange={() => setPicked(new Set(chosen.length === rows.length ? [] : rows.map(row => row.id)))}/>
          {chosen.length ? 'Выбрано ' + chosen.length + ' из ' + rows.length : 'Выбрать все · ' + rows.length}</label>
        {!!chosen.length && <button className="danger" disabled={busy} onClick={() => remove(chosen)}><Trash2/>Удалить выбранные</button>}
      </div>
      {rows.map(row => <div className="cloud-workflow" key={row.id}>
        <div className={'history-row' + (picked.has(row.id) ? ' picked' : '')}>
          <label className="history-choice">
            <input type="checkbox" checked={picked.has(row.id)} disabled={busy}
              onChange={() => setPicked(previous => {
                const next = new Set(previous);
                if (next.has(row.id)) next.delete(row.id); else next.add(row.id);
                return next;
              })}/>
            <span><strong>{row.name || 'Без названия'}</strong>
              <small>{row.editable ? 'Рабочая версия ' : 'Версия '}{row.revision} · {formatDate(row.updatedAt)}</small>
            </span>
          </label>
          <div className="storage-actions">
            <button disabled={busy} onClick={() => listVersions(row.id)} aria-expanded={versions?.id === row.id}>Версии</button>
            <button className="secondary" disabled={busy} onClick={() => openVersion(row)}><FolderOpen/>Открыть</button>
            <button className="danger" disabled={busy} aria-label={'Удалить ' + row.name} onClick={() => remove([row])}><Trash2 size={16}/></button>
          </div>
        </div>
        {versions?.id === row.id && versions.items.map(item => <button key={item.revision} disabled={busy}
          onClick={() => openVersion(row, item.revision)}>
          {row.editable && item.revision === row.revision ? 'Рабочая версия ' : 'Версия '}{item.revision}
          {' · ' + formatDate(item.revision === row.revision ? row.updatedAt : item.createdAt)}</button>)}
      </div>)}
    </>}
    {busy && <small role="status">Загрузка…</small>}
    {!busy && (tab === 'local' || session) && <button onClick={() => { setError(''); setRefresh(value => value + 1); }}>Обновить список</button>}
  </div>;
}
