import type { Edge, Node, XYPosition } from '@xyflow/react';
import { parsePlugin } from './plugins';
import { metricGroups, metricKinds, isMetric, type MetricKind } from './metrics';

type Capability = string | boolean | string[];
export type Port = {
  name: string; type: string; label: string; many?: boolean; optional?: boolean; ordered?: boolean;
  acceptedTypes?: string[]; capabilities?: Record<string, Capability>; requires?: Record<string, Capability>;
};
type BlockPorts = Pick<Definition, 'inputs' | 'outputs'> & { dynamicOutputs?: boolean };
type ServerPort = {
  type: string; cardinality: 'single' | 'collection'; required: boolean;
} & Pick<Port, 'acceptedTypes' | 'ordered' | 'capabilities' | 'requires'>;
export type ServerBlockPorts = {
  type: string; version: string; inputs: Record<string, ServerPort>; outputs: Record<string, ServerPort>;
  dynamicOutputs?: boolean;
};
export type Value = number | string | boolean | null;
export type Field = {
  key: string; label: string; initial: Value;
  min?: number; max?: number; decimal?: boolean; choices?: string[]; allowEmpty?: boolean;
  multiline?: boolean; pattern?: RegExp; chatOptions?: boolean; multi?: boolean;
};
export type Definition = {
  type: string; title: string; color: string; fields: Field[];
  inputs: Port[]; outputs: Port[];
  description?: string;
};

const dataset = { name: 'dataset', type: 'TabularDataset', label: 'Датасет' };
const prepared = { ...dataset, type: 'TargetedDataset', label: 'Данные с целью' };
const folds = { name: 'folds', type: 'FoldCollection', label: 'Фолды' };
const estimator = { name: 'estimator', type: 'ClassifierDefinition', label: 'Модель' };
const trained = { name: 'trained', type: 'TrainedClassifier', label: 'Обученные модели' };
const predictions = { name: 'predictions', type: 'Predictions', label: 'Прогнозы' };
const metrics = { name: 'metrics', type: 'ClassificationMetrics', label: 'Метрики' };
const regression = { name: 'predictions', type: 'RegressionPredictions', label: 'Прогнозы регрессии' };
const clusters = { name: 'clusters', type: 'ClusterAssignments', label: 'Кластеры и признаки' };
const artifacts = { name: 'artifacts', type: 'ArtifactCollection', label: 'Матрица ошибок' };
const chatClient = { name: 'client', type: 'ChatClient', label: 'Подключение' };
const completion = { name: 'completion', type: 'ChatCompletion', label: 'Ответ модели' };
const systemPrompt = { name: 'prompt', type: 'SystemPrompt', label: 'Системный промпт' };
const connectionFields: Field[] = [
  { key: 'timeout', label: 'Тайм-аут, с', initial: 60, min: 1, max: 600 },
  { key: 'max_retries', label: 'Повторные попытки клиента', initial: 0, min: 0, max: 5 },
];
const models = { ...estimator, name: 'estimators', label: 'Модели', many: true };
const splitInput = { ...folds, many: true };
const dataInput = { ...dataset, many: true };
const learningFields: Field[] = [
  { key: 'repetitions', label: 'Повторов на фолд', initial: 1, min: 1, max: 20 },
  { key: 'seed', label: 'Seed обучения', initial: null, min: 0, max: 4294967295 },
];
const predictionFields: Field[] = [
  { key: 'threshold', label: 'Порог положительного класса', initial: 0.5, decimal: true, min: 0, max: 1 },
];
const columns: Field = { key: 'columns', label: 'Столбцы через запятую (пусто — все)', initial: '', allowEmpty: true };
function metricField(kind: MetricKind, defaults: readonly string[] = metricGroups[kind]): Field {
  return { key: 'metrics', label: 'Собираемые метрики', choices: [...metricGroups[kind]],
    initial: defaults.join(','), multi: true };
}

export const catalog: Record<Kind, Definition> = {
  dataset: {
    type: 'nef.dataset.breast_cancer', title: 'Чтение файла', color: '#a492ff',
    fields: [{ key: 'dataset', label: 'Источник данных', initial: 'sklearn.breast_cancer' }],
    inputs: [], outputs: [dataset],
  },
  save: {
    type: 'nef.file.export_csv', title: 'Выгрузка CSV', color: '#a492ff',
    description: 'Подготавливает CSV из подключённых данных. Скачать его можно в параметрах блока.',
    fields: [
      { key: 'filename', label: 'Имя файла', initial: 'dataset.csv' },
      { key: 'delimiter', label: 'Разделитель', initial: ',', choices: [',', ';'] },
      { key: 'header', label: 'Включить заголовки', initial: true },
    ],
    inputs: [dataInput], outputs: [],
  },
  target: {
    type: 'nef.dataset.select_target', title: 'Выбор цели', color: '#70c4ff',
    fields: [{ key: 'target', label: 'Целевой столбец', initial: 'target' }],
    inputs: [dataInput], outputs: [prepared],
  },
  outliers: {
    type: 'nef.prepare.outliers', title: 'Чистка аномалий', color: '#70c4ff',
    description: 'Проверяет числовой столбец и удаляет строки или ограничивает значения заданным диапазоном.',
    fields: [
      { key: 'column', label: 'Числовой столбец', initial: 'radius_mean' },
      { key: 'minimum', label: 'Нижняя граница', initial: 0, decimal: true, min: -Infinity },
      { key: 'maximum', label: 'Верхняя граница', initial: 30, decimal: true, min: -Infinity },
      { key: 'mode', label: 'Действие', initial: 'Удалить строки', choices: ['Удалить строки', 'Ограничить значения'] },
    ],
    inputs: [dataInput], outputs: [dataset],
  },
  duplicates: {
    type: 'nef.prepare.deduplicate', title: 'Удаление дубликатов', color: '#70c4ff',
    fields: [columns, { key: 'keep', label: 'Какую строку оставить', initial: 'Первую', choices: ['Первую', 'Последнюю'] }],
    inputs: [dataInput], outputs: [dataset],
  },
  cast: {
    type: 'nef.prepare.cast', title: 'Изменение типов', color: '#70c4ff',
    fields: [
      { key: 'column', label: 'Столбец', initial: 'radius_mean' },
      { key: 'type', label: 'Тип данных', initial: 'Число',
        choices: ['Число', 'Текст', 'Логический', 'Категория', 'Порядковая категория'] },
      { key: 'category_order', label: 'Порядок категорий от низшей к высшей', initial: '', multiline: true, allowEmpty: true },
    ],
    inputs: [dataInput], outputs: [dataset],
  },
  missing: {
    type: 'nef.prepare.missing', title: 'Обработка пропусков', color: '#70c4ff',
    fields: [
      { key: 'column', label: 'Столбец', initial: 'texture_mean' },
      { key: 'mode', label: 'Действие', initial: 'Заполнить', choices: ['Заполнить', 'Удалить строки'] },
      { key: 'fill', label: 'Значение для замены', initial: '0' },
    ],
    inputs: [dataInput], outputs: [dataset],
  },
  columns: {
    type: 'nef.prepare.select_columns', title: 'Выбор столбцов', color: '#70c4ff',
    fields: [
      { key: 'mode', label: 'Действие', initial: 'Оставить указанные',
        choices: ['Оставить указанные', 'Оставить все, кроме указанных'] },
      columns,
    ],
    inputs: [dataInput], outputs: [dataset],
  },
  oneHot: {
    type: 'nef.prepare.one_hot', title: 'One-hot encoding', color: '#70c4ff',
    description: 'Укажи категориальные признаки и подключи блок перед разбиением. Категории определяются на обучающей части каждого фолда.',
    fields: [{ ...columns, label: 'Категориальные столбцы через запятую', allowEmpty: false }],
    inputs: [dataInput], outputs: [dataset],
  },
  split: {
    type: 'nef.split.stratified_kfold', title: 'Stratified K-Fold', color: '#50d6cb',
    fields: [
      { key: 'n_splits', label: 'Число фолдов', initial: 5, min: 2, max: 100 },
      { key: 'shuffle', label: 'Перемешивать', initial: true },
      { key: 'seed', label: 'Seed', initial: null, min: 0, max: 4294967295 },
    ],
    inputs: [prepared], outputs: [folds],
  },
  holdout: {
    type: 'nef.split.holdout', title: 'Holdout', color: '#50d6cb',
    fields: [
      { key: 'test_size', label: 'Доля тестовой выборки', initial: 0.2, decimal: true, max: 0.99 },
      { key: 'shuffle', label: 'Перемешивать', initial: true },
      { key: 'seed', label: 'Seed', initial: null, min: 0, max: 4294967295 },
    ],
    inputs: [prepared], outputs: [folds],
  },
  logistic: {
    type: 'nef.model.logistic_regression', title: 'Logistic Regression', color: '#ff92b4',
    fields: [
      { key: 'c', label: 'Параметр C', initial: 1, min: 0, decimal: true },
      { key: 'max_iter', label: 'Максимум итераций', initial: 1000, min: 1 },
    ],
    inputs: [], outputs: [estimator],
  },
  forest: {
    type: 'nef.model.random_forest', title: 'Random Forest', color: '#b2da68',
    fields: [
      { key: 'n_estimators', label: 'Число деревьев', initial: 100, min: 1 },
      { key: 'max_depth', label: 'Максимальная глубина', initial: null, min: 1 },
    ],
    inputs: [], outputs: [estimator],
  },
  neighbors: {
    type: 'nef.model.knn', title: 'K-Nearest Neighbors', color: '#ffcb75',
    fields: [{ key: 'n_neighbors', label: 'Число соседей', initial: 5, min: 1 }],
    inputs: [], outputs: [estimator],
  },
  train: {
    type: 'nef.training.train_predict', title: 'Обучение и предсказание', color: '#ffad66',
    description: 'Обучает модели на обучающей части каждого фолда и выдаёт прогнозы на его отложенной части.',
    fields: [...learningFields, ...predictionFields],
    inputs: [splitInput, models], outputs: [predictions],
  },
  fit: {
    type: 'nef.training.fit', title: 'Обучение', color: '#ffad66',
    description: 'Обучает каждую выбранную модель на обучающей части фолда. Выход хранит модель вместе с её отложенной выборкой.',
    fields: learningFields,
    inputs: [splitInput, models], outputs: [trained],
  },
  predict: {
    type: 'nef.training.predict', title: 'Предсказание', color: '#ffad66',
    description: 'Получает обученные модели и строит прогнозы на отложенных данных их фолдов.',
    fields: predictionFields,
    inputs: [{ ...trained, many: true }], outputs: [predictions],
  },
  metrics: {
    type: 'nef.metrics.classification', title: 'Метрики классификации', color: '#85abff',
    fields: [metricField('metrics', ['Accuracy', 'F1', 'ROC-AUC'])],
    inputs: [{ ...predictions, many: true }], outputs: [metrics, artifacts],
  },
  regressionMetrics: {
    type: 'nef.metrics.regression', title: 'Метрики регрессии', color: '#85abff',
    fields: [metricField('regressionMetrics')], inputs: [{ ...regression, many: true }],
    outputs: [{ ...metrics, type: 'RegressionMetrics' }],
  },
  clusterMetrics: {
    type: 'nef.metrics.clustering', title: 'Метрики кластеризации', color: '#85abff',
    fields: [metricField('clusterMetrics')], inputs: [{ ...clusters, many: true }],
    outputs: [{ ...metrics, type: 'ClusteringMetrics' }],
  },
  regressionSample: {
    type: 'nef.sample.regression_predictions', title: 'Прогнозы регрессии · демо', color: '#a492ff',
    fields: [], inputs: [], outputs: [regression],
  },
  clusterSample: {
    type: 'nef.sample.cluster_assignments', title: 'Разметка кластеров · демо', color: '#a492ff',
    fields: [], inputs: [], outputs: [clusters],
  },
  table: {
    type: 'nef.table', title: 'Таблица', color: '#e4b1ff', fields: [],
    description: 'Показывает входные данные. Через выход «Датасет» передаёт подключённые датасеты дальше.',
    inputs: [{ name: 'data', label: 'Данные', type: 'Table', many: true, optional: true }], outputs: [dataset],
  },
  ollama: {
    type: 'nef.ai.ollama', title: 'Ollama', color: '#b5c6e8',
    description: 'Подключение к запущенной Ollama по адресу и имени модели. GGUF и параметры запуска задаются в Modelfile при регистрации модели.',
    fields: [
      { key: 'base_url', label: 'Адрес Ollama API', initial: 'http://localhost:11434/v1/' },
      { key: 'model', label: 'Имя модели в Ollama', initial: 'nemotron-3.5:latest' },
      { key: 'num_ctx', label: 'Размер контекста (токены)', initial: 2048, min: 512, max: 131072 },
      ...connectionFields.map(field => field.key === 'timeout' ? { ...field, initial: 300 } : field),
    ],
    inputs: [], outputs: [chatClient],
  },
  openai: {
    type: 'nef.ai.openai', title: 'OpenAI', color: '#b5c6e8',
    description: 'Настройки AsyncOpenAI. Поле API-ключа содержит имя переменной окружения, которую будет читать бэкенд.',
    fields: [
      { key: 'api_key_ref', label: 'Переменная окружения с API-ключом', initial: 'OPENAI_API_KEY', pattern: /^[A-Z_][A-Z0-9_]*$/ },
      { key: 'base_url', label: 'Base URL', initial: 'https://api.openai.com/v1' },
      { key: 'organization', label: 'Organization ID', initial: '', allowEmpty: true },
      { key: 'project', label: 'Project ID', initial: '', allowEmpty: true },
      { key: 'model', label: 'Модель по умолчанию', initial: '', allowEmpty: true },
      ...connectionFields,
    ],
    inputs: [], outputs: [chatClient],
  },
  chat: {
    type: 'nef.ai.chat_completion', title: 'Chat Completions', color: '#dcb0f1',
    description: 'Готовит model и messages для client.chat.completions.create. Подключённые метрики добавляются к сообщению пользователя.',
    fields: [
      { key: 'model', label: 'Модель (пусто — из подключения)', initial: '', allowEmpty: true },
      { key: 'system', label: 'Запасной системный промпт', initial: '', allowEmpty: true, multiline: true },
      { key: 'prompt', label: 'Сообщение пользователя', initial: 'Оцени результаты классификации и сравни модели по F1 и ROC-AUC.', multiline: true },
      { key: 'temperature', label: 'Temperature', initial: null, decimal: true, min: 0, max: 2 },
      { key: 'max_completion_tokens', label: 'Максимум токенов ответа', initial: null, min: 1 },
      { key: 'options', label: 'Дополнительные параметры (JSON)', initial: '{}', multiline: true, chatOptions: true },
    ],
    inputs: [chatClient, { ...metrics, type: 'MetricResults', many: true, optional: true },
      { ...systemPrompt, name: 'system_prompts', label: 'Системные промпты', many: true, optional: true, ordered: true }],
    outputs: [completion],
  },
  systemPrompt: {
    type: 'nef.ai.system_prompt', title: 'System Prompt', color: '#b7c9fa',
    description: 'Передаёт текст для роли system. Подключите его к входу системных промптов блока с чат-моделью.',
    fields: [{ key: 'text', label: 'Текст промпта', initial: '', multiline: true }],
    inputs: [], outputs: [systemPrompt],
  },
  aiLog: {
    type: 'nef.ai.log', title: 'Логирование', color: '#9ad9b6',
    description: 'Записывает результат шага в журнал запуска.',
    fields: [{ key: 'include_response', label: 'Добавлять текст ответа', initial: true }],
    inputs: [{ ...completion, many: true }], outputs: [],
  },
};
export type PluginKind = `plugin.${string}`;
export type Kind = 'dataset' | 'save' | 'target' | 'outliers' | 'duplicates' | 'cast' | 'missing' | 'columns' | 'oneHot'
  | 'split' | 'holdout' | 'logistic' | 'forest' | 'neighbors' | 'train' | 'fit' | 'predict' | 'metrics' | 'table'
  | 'ollama' | 'openai' | 'chat' | 'systemPrompt' | 'aiLog' | MetricKind | 'regressionSample' | 'clusterSample' | PluginKind;
export const modelKinds: Kind[] = ['logistic', 'forest', 'neighbors'];
export const splitKinds: Kind[] = ['split', 'holdout'];
export const prepKinds: Kind[] = ['target', 'outliers', 'duplicates', 'cast', 'missing', 'columns', 'oneHot'];
export const families: { title: string; variants: Kind[]; switchable?: boolean }[] = [
  { title: 'Файл', variants: ['dataset', 'save'] },
  { title: 'Подготовка данных', variants: prepKinds },
  { title: 'Разбиение выборки', variants: splitKinds },
  { title: 'Классические ML-модели', variants: modelKinds },
  { title: 'Обучение и предсказание', variants: ['train', 'fit', 'predict'] },
  { title: 'Метрики', variants: metricKinds },
  { title: 'Демо-данные', variants: ['regressionSample', 'clusterSample'], switchable: false },
  { title: 'Просмотр данных', variants: ['table'] },
  { title: 'AI', variants: ['ollama', 'openai', 'chat', 'systemPrompt', 'aiLog'], switchable: false },
  { title: 'Плагины', variants: [], switchable: false },
];

export function familyFor(kind: Kind) {
  return families.find(family => family.variants.includes(kind))!;
}
export function accepts(input: Port, output: Port) {
  if (input.acceptedTypes?.length) return input.acceptedTypes.includes(output.type) ||
    (output.type === prepared.type && input.acceptedTypes.includes(dataset.type));
  const metricOutput = ['ClassificationMetrics', 'RegressionMetrics', 'ClusteringMetrics'].includes(output.type);
  return input.type === output.type || (input.type === dataset.type && output.type === prepared.type) ||
    (input.type === 'MetricResults' && metricOutput) ||
    (input.type === 'Table' && (metricOutput || [dataset.type, prepared.type, artifacts.type].includes(output.type)));
}

export function selectedMetrics(node: Block) {
  if (!isMetric(node.data.kind)) return [];
  return String(node.data.config.metrics).split(',').filter(Boolean);
}
export const kinds = Object.keys(catalog) as Kind[];
const pluginDefinitions = new Map<PluginKind, ReturnType<typeof parsePlugin>>();
let serverPorts = new Map<string, BlockPorts>();

export function updateServerPorts(blocks: ServerBlockPorts[]) {
  function ports(contracts: Record<string, ServerPort>, fallback: Port[]): Port[] {
    return Object.entries(contracts).map(([name, { cardinality, required, ...contract }]) => ({
      ...contract, name, many: cardinality === 'collection', optional: !required,
      label: fallback.find(port => port.name === name)?.label ?? name.replaceAll('_', ' '),
    }));
  }
  serverPorts = new Map(blocks.map(block => {
    const local = kinds.find(kind => catalog[kind].type === block.type);
    const definition = local ? catalog[local] : undefined;
    return [block.type + '@' + block.version, {
      inputs: ports(block.inputs, definition?.inputs ?? []),
      outputs: ports(block.outputs, definition?.outputs ?? []),
      dynamicOutputs: block.dynamicOutputs,
    }];
  }));
}

export function blockPorts(kind: Kind): BlockPorts {
  const definition = catalog[kind];
  const version = pluginDefinitions.get(kind as PluginKind)?.version ?? '1.0.0';
  return serverPorts.get(definition.type + '@' + version) ?? definition;
}

export function portTypes(port: Port) {
  return port.acceptedTypes?.length ? port.acceptedTypes.join(' / ') : port.type;
}

export function registerPlugin(manifest: unknown) {
  const plugin = parsePlugin(manifest);
  for (const field of plugin.fields) {
    const error = fieldError(field, field.initial);
    if (error) throw new Error(field.label + ' · ' + error);
  }
  const previous = pluginDefinitions.get(plugin.type);
  if (previous && JSON.stringify(previous) !== JSON.stringify(plugin))
    throw new Error('Этот идентификатор плагина уже занят другой схемой');
  if (!previous) {
    pluginDefinitions.set(plugin.type, plugin);
    catalog[plugin.type] = plugin;
    kinds.push(plugin.type);
    families.find(family => family.title === 'Плагины')!.variants.push(plugin.type);
  }
  return plugin;
}
export type Block = Node<{
  kind: Kind; label: string; config: Record<string, Value>; group?: string | null;
}, 'block'>;
export type Boundaries = { starts?: string[]; finishes?: string[] };
export type Graph = { id: string; name: string; nodes: Block[]; edges: Edge[]; boundaries?: Boundaries };

export function reorderInput(graph: Graph, id: string, direction: -1 | 1): Graph {
  const edge = graph.edges.find(item => item.id === id);
  const target = graph.nodes.find(node => node.id === edge?.target);
  if (!edge || !target || !blockPorts(target.data.kind).inputs.some(port => port.name === edge.targetHandle && port.ordered))
    return graph;
  const matching = graph.edges.flatMap((item, index) =>
    item.target === edge.target && item.targetHandle === edge.targetHandle ? [index] : []);
  const current = matching.findIndex(index => graph.edges[index].id === id);
  const swap = matching[current + direction];
  if (swap === undefined) return graph;
  const edges = graph.edges.slice();
  [edges[matching[current]], edges[swap]] = [edges[swap], edges[matching[current]]];
  return { ...graph, edges };
}

export function makeBlock(kind: Kind, position: XYPosition): Block {
  const def = catalog[kind];
  const config = Object.fromEntries(def.fields.map(f => [f.key, f.initial]));
  return { id: crypto.randomUUID(), position, type: 'block', data: { kind, label: def.title, config } };
}

export function changeVariant(data: Block['data'], kind: Kind): Block['data'] {
  const def = catalog[kind];
  const config = Object.fromEntries(def.fields.map(field => {
    const value = data.config[field.key];
    return [field.key, value !== undefined && !fieldError(field, value) ? value : field.initial];
  }));
  const label = data.label === catalog[data.kind].title ? def.title : data.label;
  return { ...data, kind, config, label };
}

export function wire(from: Block, to: Block, output = 0, input = 0): Edge {
  return {
    id: crypto.randomUUID(), source: from.id, target: to.id,
    sourceHandle: catalog[from.data.kind].outputs[output].name,
    targetHandle: catalog[to.data.kind].inputs[input].name,
  };
}

export function example(): Graph {
  const nodes = [
    makeBlock('dataset', { x: 0, y: 0 }), makeBlock('target', { x: 202, y: 0 }),
    makeBlock('split', { x: 404, y: 0 }), makeBlock('logistic', { x: 404, y: 188 }),
    makeBlock('forest', { x: 404, y: 376 }), makeBlock('train', { x: 614, y: 188 }),
    makeBlock('metrics', { x: 816, y: 188 }), makeBlock('table', { x: 1018, y: 188 }),
  ];
  const [data, target, split, lr, rf, train, score, out] = nodes;
  return {
    id: crypto.randomUUID(), name: 'Бинарная классификация', nodes,
    edges: [wire(data, target), wire(target, split), wire(split, train), wire(lr, train, 0, 1),
      wire(rf, train, 0, 1), wire(train, score), wire(score, out), wire(score, out, 1)],
  };
}

export function datasetExample(): Graph {
  const source = makeBlock('dataset', { x: 0, y: 0 });
  const table = makeBlock('table', { x: 226, y: 0 });
  return { id: crypto.randomUUID(), name: 'Просмотр датасета', nodes: [source, table], edges: [wire(source, table)] };
}

export function aiExample(): Graph {
  const graph = example();
  const metric = graph.nodes.find(node => node.data.kind === 'metrics')!;
  const provider = makeBlock('ollama', { x: 816, y: 400 });
  const request = makeBlock('chat', { x: 1018, y: 400 });
  const logger = makeBlock('aiLog', { x: 1220, y: 400 });
  const prompt = makeBlock('systemPrompt', { x: 816, y: 588 });
  prompt.data.config.text = 'Оценивай модели только по переданным метрикам. Кратко объясни вывод и укажи ограничения.';
  request.data.config.options = '{"reasoning_effort":"none"}';
  return {
    ...graph, name: 'Бинарная классификация · AI-оценка',
    nodes: [...graph.nodes, provider, request, prompt, logger],
    edges: [...graph.edges, wire(provider, request), wire(metric, request, 0, 1), wire(prompt, request, 0, 2), wire(request, logger)],
  };
}

export const workflowExamples = [
  { id: 'classification', title: 'Бинарная классификация', create: example },
  { id: 'dataset', title: 'Просмотр датасета', create: datasetExample },
  { id: 'ai', title: 'Классификация с AI-оценкой', create: aiExample },
];

export function caption({ kind, config: c }: Block['data']) {
  switch (kind) {
    case 'dataset': return c.dataset === 'sklearn.breast_cancer' ? 'Breast Cancer' :
      String(c.dataset).replace(/^upload:[^:]+:/, '');
    case 'save': return String(c.filename);
    case 'target': return String(c.target);
    case 'split': return 'n_splits = ' + c.n_splits;
    case 'holdout': return 'test_size = ' + c.test_size;
    case 'logistic': return 'C = ' + c.c;
    case 'forest': return 'n_estimators = ' + c.n_estimators;
    case 'neighbors': return 'n_neighbors = ' + c.n_neighbors;
    case 'train': return 'fit → predict';
    case 'fit': return 'fit · ×' + c.repetitions;
    case 'predict': return 'порог = ' + c.threshold;
    case 'outliers': return String(c.column) + ' · ' + c.minimum + '–' + c.maximum;
    case 'cast': return String(c.column) + ' → ' + c.type;
    case 'missing': return String(c.column);
    case 'columns': return c.columns
      ? (c.mode === 'Оставить все, кроме указанных' ? 'Исключить · ' : '') + c.columns : 'Все столбцы';
    case 'oneHot': return String(c.columns || 'Укажите столбцы');
    case 'duplicates': return String(c.columns || 'Все столбцы');
    case 'metrics':
    case 'regressionMetrics':
    case 'clusterMetrics': return String(c.metrics).replaceAll(',', ' · ');
    case 'regressionSample':
    case 'clusterSample': return 'Кластеризация Iris';
    case 'table': return 'Просмотр данных';
    case 'ollama':
    case 'openai': return String(c.model || 'AI API');
    case 'chat': return 'model · messages';
    case 'systemPrompt': return String(c.text).length + ' символов';
    case 'aiLog': return 'Журнал запуска';
    default: return 'Импортированная схема';
  }
}

// For a dragged port, every candidate shares one endpoint. Walk its ancestors
// (or descendants when dragging backwards) once to exclude cycles.
export function connectionIndex(graph: Graph, origin: string, fromSource: boolean) {
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const occupied = new Set<string>(), connections = new Set<string>();
  const neighbors = new Map<string, string[]>();
  function add(edge: Edge) {
    const port = edge.target + ':' + edge.targetHandle;
    occupied.add(port);
    connections.add(port + ':' + edge.source + ':' + edge.sourceHandle);
    const first = fromSource ? edge.target : edge.source;
    if (!neighbors.has(first)) neighbors.set(first, []);
    neighbors.get(first)!.push(fromSource ? edge.source : edge.target);
  }
  graph.edges.forEach(add);
  const blocked = new Set([origin]);
  for (const id of blocked) for (const next of neighbors.get(id) ?? []) blocked.add(next);
  return { nodes, occupied, connections, blocked, fromSource, add, neighbors };
}

export function connectionError(graph: Graph, edge: Pick<Edge, 'source' | 'target' | 'sourceHandle' | 'targetHandle'>,
  index?: ReturnType<typeof connectionIndex>) {
  const source = index ? index.nodes.get(edge.source) : graph.nodes.find(n => n.id === edge.source);
  const target = index ? index.nodes.get(edge.target) : graph.nodes.find(n => n.id === edge.target);
  if (!source || !target) return 'В связи указан неизвестный блок';
  const sourcePorts = blockPorts(source.data.kind);
  const output = sourcePorts.outputs.find(p => p.name === edge.sourceHandle);
  const input = blockPorts(target.data.kind).inputs.find(p => p.name === edge.targetHandle);
  if (!output || !input) return 'В схеме указан неизвестный порт';
  const canCarryTarget = input.type === prepared.type && output.type === dataset.type &&
    (source.data.kind === 'table' || prepKinds.includes(source.data.kind));
  if (!accepts(input, output) && !canCarryTarget)
    return 'Несовместимые порты. Для входа «' + input.label + '» нужен тип ' + portTypes(input);
  if (output.many && !input.many) return 'Этот вход принимает один элемент, а выход отдаёт коллекцию';
  // Data-dependent output guarantees are resolved during backend review.
  const dynamicOutputs = sourcePorts.dynamicOutputs ?? source.data.kind === 'table';
  if (!dynamicOutputs && output.optional && !input.optional)
    return 'Обязательному входу нужен гарантированный выход';
  if (!dynamicOutputs && output.capabilities && input.requires) {
    for (const [key, required] of Object.entries(input.requires)) {
      const actual = output.capabilities[key];
      const accepted: (string | boolean)[] = Array.isArray(required) ? required : [required];
      const produced = Array.isArray(actual) ? actual : [actual];
      if (!produced.length || !produced.every(value => value !== undefined && accepted.includes(value)))
        return 'Вход «' + input.label + '» требует ' + key + ' = ' + accepted.join(' / ');
    }
  }
  const links = index ?? connectionIndex(graph, source.id, true);
  const port = target.id + ':' + input.name;
  if (links.connections.has(port + ':' + source.id + ':' + output.name)) return 'Такая связь уже есть';
  if (!input.many && links.occupied.has(port)) return 'Вход «' + input.label + '» уже занят';
  if (links.blocked.has(links.fromSource ? target.id : source.id)) return 'Связь создаёт цикл';
}

export function fieldError(field: Field, value: Value) {
  if (field.initial === null && value === null) return;
  if (typeof field.initial === 'boolean') return typeof value === 'boolean' ? undefined : 'Ожидается переключатель';
  if (typeof field.initial === 'string') {
    if (typeof value !== 'string' || (!field.allowEmpty && !value.trim())) return 'Введите значение';
    if (field.choices && field.multi && value.split(',').some(key => !field.choices!.includes(key)))
      return 'Выберите метрики из списка';
    if (field.choices && !field.multi && !field.choices.includes(value)) return 'Выберите значение из списка';
    if (field.pattern && !field.pattern.test(value)) return 'Укажите имя переменной окружения';
    if (field.chatOptions) return chatOptionsError(value);
    return;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'Введите число';
  if (field.decimal) {
    if (field.min === undefined ? value <= 0 : value < field.min)
      return field.min === undefined ? 'Число должно быть больше нуля' : 'Минимум ' + field.min;
    if (field.max !== undefined && value > field.max) return 'Максимум ' + field.max;
    return;
  }
  if (!Number.isSafeInteger(value)) return 'Введите целое число';
  if (value < field.min! || (field.max !== undefined && value > field.max))
    return field.max === undefined ? 'Минимум ' + field.min : 'От ' + field.min + ' до ' + field.max;
}

function chatOptionsError(raw: string) {
  const range = (value: unknown, min: number, max: number) =>
    typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
  const checks: Record<string, (value: unknown) => boolean> = {
    top_p: value => range(value, 0, 1),
    frequency_penalty: value => range(value, -2, 2),
    presence_penalty: value => range(value, -2, 2),
    seed: value => Number.isSafeInteger(value),
    stop: value => typeof value === 'string' ||
      (Array.isArray(value) && value.length <= 4 && value.every(item => typeof item === 'string')),
    n: value => Number.isSafeInteger(value) && range(value, 1, 128),
    reasoning_effort: value => typeof value === 'string' &&
      ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(value),
    response_format: value => {
      if (!value || typeof value !== 'object' || !('type' in value)) return false;
      return value.type === 'text' || value.type === 'json_object' ||
        (value.type === 'json_schema' && 'json_schema' in value && !!value.json_schema && typeof value.json_schema === 'object');
    },
  };
  try {
    const options = JSON.parse(raw);
    if (!options || typeof options !== 'object' || Array.isArray(options)) return 'Ожидается объект JSON';
    for (const [key, value] of Object.entries(options)) {
      if (!Object.hasOwn(checks, key)) return 'Неподдерживаемый параметр · ' + key;
      if (!checks[key](value)) return 'Неверное значение · ' + key;
    }
  } catch {
    return 'Введите корректный объект JSON';
  }
}

export function serialize(graph: Graph) {
  const plugins = [...new Set(graph.nodes.map(node => node.data.kind))]
    .flatMap(kind => pluginDefinitions.get(kind as PluginKind) ?? []);
  return JSON.stringify({
    schemaVersion: '1', applicationVersion: '0.1', id: graph.id, name: graph.name,
    ...(plugins.length ? { plugins } : {}),
    ...(graph.boundaries ? { boundaries: graph.boundaries } : {}),
    nodes: graph.nodes.map(({ id, data, position }) => ({
      id, blockType: catalog[data.kind].type, blockVersion: pluginDefinitions.get(data.kind as PluginKind)?.version ?? '1.0.0',
      label: data.label, config: data.config, position, group: data.group ?? null,
    })),
    edges: graph.edges.map(e => ({
      sourceNodeId: e.source, sourcePort: e.sourceHandle, targetNodeId: e.target, targetPort: e.targetHandle,
    })),
  }, null, 2);
}

const uuid = (id: unknown) => typeof id === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id);

export function parseGraph(text: string, { draft = false }: { draft?: boolean } = {}): Graph {
  const before = new Set(pluginDefinitions.keys());
  try {
    return parseGraphDocument(JSON.parse(text.replace(/^\uFEFF/, '')), draft);
  } catch (error) {
    const variants = families.find(family => family.title === 'Плагины')!.variants;
    for (const type of pluginDefinitions.keys()) {
      if (before.has(type)) continue;
      pluginDefinitions.delete(type);
      delete catalog[type];
      kinds.splice(kinds.indexOf(type), 1);
      variants.splice(variants.indexOf(type), 1);
    }
    throw error;
  }
}

function parseGraphDocument(doc: any, draft: boolean): Graph {
  if (doc?.schemaVersion !== '1' || doc.applicationVersion !== '0.1' || !uuid(doc.id)
      || typeof doc.name !== 'string' || (!draft && !doc.name.trim()) || !Array.isArray(doc.nodes) || !Array.isArray(doc.edges))
    throw new Error('Ожидается схема Workflow версии 1');
  const graph: Graph = { id: doc.id, name: doc.name, nodes: [], edges: [] };
  if (doc.plugins !== undefined) {
    if (!Array.isArray(doc.plugins) || doc.plugins.length > 64) throw new Error('Некорректный список плагинов');
    doc.plugins.forEach(registerPlugin);
  }
  const legacyTables = new Set<string>();
  const nodeIds = new Set<string>();
  for (const item of doc.nodes) {
    const legacy = item?.blockType === 'nef.results';
    const kind = legacy ? 'table' : kinds.find(k => catalog[k].type === item?.blockType);
    if (!kind || item.blockVersion !== (pluginDefinitions.get(kind as PluginKind)?.version ?? '1.0.0'))
      throw new Error('Неизвестный блок или версия');
    if (!uuid(item.id) || nodeIds.has(item.id)
      || !Number.isFinite(item.position?.x) || !Number.isFinite(item.position.y)
      || (item.label != null && typeof item.label !== 'string') || (item.group != null && typeof item.group !== 'string'))
      throw new Error('Проверьте ID, название и координаты блоков');
    nodeIds.add(item.id);
    const node = makeBlock(kind, { x: item.position.x, y: item.position.y });
    node.id = item.id;
    const standardLegacyLabel = (legacy && item.label === 'Результаты') ||
      (kind === 'dataset' && item.label === 'Датасет') || (kind === 'train' && item.label === 'Обучение');
    node.data.label = standardLegacyLabel ? node.data.label : draft
      ? item.label ?? node.data.label : item.label || node.data.label;
    node.data.group = item.group;
    const config = item.config === undefined ? {} : item.config;
    if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('Неверный формат параметров');
    for (const [key, value] of Object.entries(config)) {
      const field = catalog[kind].fields.find(f => f.key === key);
      if (!field || (value !== null && !['string', 'number', 'boolean'].includes(typeof value))
        || (!draft && fieldError(field, value as Value))) throw new Error('Проверьте параметр ' + key);
      node.data.config[key] = value as Value;
    }
    graph.nodes.push(node);
    if (legacy) legacyTables.add(node.id);
  }
  // Import checks all edges together. Empty origin defers cycle detection to the single pass below.
  const index = connectionIndex(graph, '', false);
  const degree = new Map(graph.nodes.map(node => [node.id, 0]));
  for (const link of doc.edges) {
    const legacy = legacyTables.has(link.targetNodeId) && ['metrics', 'artifacts'].includes(link.targetPort);
    const edge = { id: crypto.randomUUID(), source: link.sourceNodeId, sourceHandle: link.sourcePort,
      target: link.targetNodeId, targetHandle: legacy ? 'data' : link.targetPort };
    const error = connectionError(graph, edge, index);
    if (error) throw new Error(error);
    graph.edges.push(edge);
    index.add(edge);
    degree.set(edge.target, degree.get(edge.target)! + 1);
  }
  const queue = [...nodeIds].filter(id => !degree.get(id));
  for (const id of queue) {
    for (const target of index.neighbors.get(id) ?? []) {
      const count = degree.get(target)! - 1;
      degree.set(target, count);
      if (count === 0) queue.push(target);
    }
  }
  if (queue.length !== nodeIds.size) throw new Error('Связь создаёт цикл');
  if (doc.boundaries !== undefined) {
    if (!doc.boundaries || typeof doc.boundaries !== 'object' || Array.isArray(doc.boundaries))
      throw new Error('Проверьте настройки старта и финиша');
    const boundaries: Boundaries = {};
    for (const key of ['starts', 'finishes'] as const) {
      const points = doc.boundaries[key];
      if (points === undefined) continue;
      if (!Array.isArray(points) || points.some(id => !nodeIds.has(id)) || new Set(points).size !== points.length)
        throw new Error('Точка старта или финиша указывает на неизвестный или повторяющийся блок');
      boundaries[key] = points;
    }
    graph.boundaries = boundaries;
  }
  return graph;
}
