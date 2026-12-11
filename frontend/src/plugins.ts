import type { Definition, Field, PluginKind, Port, Value } from './graph';

type Plugin = Definition & { type: PluginKind; version: string };

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Ожидается объект JSON');
  return value as Record<string, unknown>;
}

function string(value: unknown, label: string, pattern = /^.{1,140}$/u) {
  if (typeof value !== 'string' || !pattern.test(value.trim())) throw new Error('Проверьте поле ' + label);
  return value.trim();
}

function list<T>(value: unknown, parse: (item: unknown) => T & { name?: string; key?: string }): T[] {
  if (!Array.isArray(value) || value.length > 16) throw new Error('Ожидается список до 16 элементов');
  const parsed = value.map(parse);
  const keys = parsed.map(item => item.name ?? item.key);
  if (new Set(keys).size !== parsed.length) throw new Error('Имена в списке должны быть уникальными');
  return parsed;
}

function port(value: unknown): Port {
  const item = object(value);
  const name = string(item.name, 'name', /^[a-z][a-z0-9_]*$/);
  const type = string(item.type, 'type', /^[A-Za-z][A-Za-z0-9_.]*$/);
  return { name, type, label: string(item.label ?? name, 'label'),
    many: item.many === true, optional: item.optional === true };
}

function field(value: unknown): Field {
  const item = object(value);
  const key = string(item.key, 'key', /^[a-z][a-z0-9_]*$/);
  if (/password|secret|token|key|credential/i.test(key)) throw new Error('Поля с секретами в плагинах запрещены');
  const initial = item.initial;
  if (!['string', 'number', 'boolean'].includes(typeof initial) ||
      (typeof initial === 'number' && !Number.isFinite(initial))) throw new Error('Недопустимое значение по умолчанию');
  return { key, initial: initial as Value, label: string(item.label ?? key, 'label'),
    ...(typeof initial === 'number' ? { decimal: true, min: typeof item.min === 'number' ? item.min : -Number.MAX_VALUE,
      max: typeof item.max === 'number' ? item.max : undefined } : {}) };
}

export function parsePlugin(value: unknown): Plugin {
  const item = object(value);
  const { type, title, version, fields = [], inputs = [], outputs = [], description } = item;
  return {
    type: string(type, 'type', /^plugin\.[a-z][a-z0-9_.-]{1,79}$/) as PluginKind,
    title: string(title, 'title'),
    version: string(version, 'version', /^\d+\.\d+\.\d+$/),
    color: '#b5c6e8',
    description: description ? string(description, 'description', /^[\s\S]{1,500}$/u) : undefined,
    fields: list<Field>(fields, field), inputs: list<Port>(inputs, port), outputs: list<Port>(outputs, port),
  };
}
