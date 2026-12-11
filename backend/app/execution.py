import asyncio
import json
import logging
from collections import defaultdict
from datetime import UTC, datetime
from pathlib import Path
from time import perf_counter
from uuid import UUID

from . import execution_ml as ml
from .config import settings
from .db.models import ExperimentRecord
from .domain import Workflow
from .execution_ai import check_ollama, complete, verify_client
from .execution_data import Dataset, load_dataset, transform
from .execution_diagnostics import ExecutionError, format_trace
from .registry import BlockRegistry

logger = logging.getLogger(__name__)


def incoming_edges(workflow: Workflow):
    incoming = defaultdict(list)
    for edge in workflow.edges:
        incoming[edge.target_node_id].append(edge)
    return incoming


def describe(workflow: Workflow, order: list[UUID], registry: BlockRegistry):
    nodes = {node.id: node for node in workflow.nodes}
    for identifier in order:
        node = nodes[identifier]
        spec = registry.get(node.block_type, node.block_version)
        yield node, spec.config_model.model_validate(node.config)


def planned_trials(workflow: Workflow, order: list[UUID], registry: BlockRegistry) -> int:
    counts = {}
    total = 0
    incoming = incoming_edges(workflow)
    for node, config in describe(workflow, order, registry):
        counts_by_port = defaultdict(int)
        for edge in incoming[node.id]:
            counts_by_port[edge.target_port] += counts.get((edge.source_node_id, edge.source_port), 0)
        kind = node.block_type
        if kind == "nef.dataset.breast_cancer":
            counts[node.id, "dataset"] = 1
        elif kind == "nef.table":
            counts[node.id, "dataset"] = sum(counts.get((edge.source_node_id, "dataset"), 0)
                for edge in incoming[node.id] if edge.source_port == "dataset")
        elif kind == "nef.dataset.select_target" or kind.startswith("nef.prepare."):
            counts[node.id, "dataset"] = counts_by_port["dataset"]
        elif kind.startswith("nef.split."):
            counts[node.id, "folds"] = counts_by_port["dataset"] * getattr(config, "n_splits", 1)
        elif kind.startswith("nef.model."):
            counts[node.id, "estimator"] = 1
        elif kind in {"nef.training.fit", "nef.training.train_predict"}:
            total += counts_by_port["folds"] * counts_by_port["estimators"] * config.repetitions
    return total


def run_dir(run_id: UUID) -> Path:
    return settings.NEF_RUNTIME_DIR / "runs" / str(run_id)


def read_report(run_id: UUID) -> dict:
    path = run_dir(run_id) / "report.json"
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}


def write_report(run_id: UUID, report: dict):
    directory = run_dir(run_id)
    directory.mkdir(parents=True, exist_ok=True)
    temp = directory / "report.tmp"
    with temp.open("w", encoding="utf-8") as file:
        json.dump(report, file, ensure_ascii=False, allow_nan=False)
    temp.replace(directory / "report.json")


class Cancelled(Exception):
    pass


def dataset_context(datasets: list[Dataset], focus: tuple[str, ...]) -> str:
    parts = [data.summary(focus) for data in datasets[:3]]
    if len(datasets) > 3:
        parts.append(f"Других наборов: {len(datasets) - 3}")
    return "\n\n".join(parts)


class Execution:
    def __init__(self, run_id: UUID):
        self.run_id = run_id
        self.path = run_dir(run_id)
        self.cancel = asyncio.Event()
        self.completed = 0
        self.active = None
        self.finished: list[str] = []
        self.events: list[dict] = []
        self.measurements: list[dict] = []
        self.tables: dict[str, list[dict]] = {}
        self.artifacts: list[dict] = []

    def check_cancelled(self):
        if self.cancel.is_set():
            raise Cancelled()

    def save(self):
        write_report(self.run_id, {"active": self.active, "finished": self.finished, "steps": self.events,
                                  "measurements": self.measurements, "tables": self.tables, "artifacts": self.artifacts,
                                  "completedTrials": self.completed})

    def event(self, label: str, detail: str | None = None, *, level="info", context="", duration=None, trace=""):
        step = {"ids": [self.active] if self.active else [], "label": label, "completed": self.completed,
                "at": datetime.now(UTC).isoformat(), "level": level}
        if detail:
            step["detail"] = detail
        if context:
            step["context"] = context[:8000]
        if duration is not None:
            step["durationMs"] = round(duration * 1000)
        if trace:
            step["trace"] = trace
        self.events.append(step)
        self.save()

    def failure(self, label, error, *, context="", duration=None):
        message = str(error) if isinstance(error, ExecutionError) else (
            f"Сбой бэкенда ({type(error).__name__}). Место возникновения указано в трассировке."
        )
        self.event(label, message[:2000], level="error", context=context, duration=duration, trace=format_trace(error))

    async def interruptible(self, operation):
        call = asyncio.create_task(operation)
        stop = asyncio.create_task(self.cancel.wait())
        try:
            await asyncio.wait({call, stop}, return_when=asyncio.FIRST_COMPLETED)
            self.check_cancelled()
            return await call
        finally:
            for task in (call, stop):
                if not task.done():
                    task.cancel()
            await asyncio.gather(call, stop, return_exceptions=True)

    async def fit_models(self, node, config, inputs, *, predict):
        outputs = []
        for data_index, folds in enumerate(inputs["folds"]):
            for model_index, model in enumerate(inputs["estimators"]):
                group = (str(node.id), data_index, model_index)
                for repetition in range(config.repetitions):
                    for fold in range(len(folds.splits)):
                        self.check_cancelled()
                        seed = ml.seed_for(config.seed, *group, repetition, fold)
                        trial = f"{folds.data.name} · фолд {fold + 1}/{len(folds.splits)} · повтор {repetition + 1} · seed {seed}"
                        try:
                            fitted = await asyncio.to_thread(ml.fit, folds, model, group, fold, seed)
                            output = await asyncio.to_thread(ml.predict, fitted, config.threshold) if predict else fitted
                        except ValueError as error:
                            raise ExecutionError(f"{model.label} · {trial}\n{error}") from error
                        outputs.append(output)
                        self.completed += 1
                        self.event(
                            ("Обучение и предсказание" if predict else "Обучение") + " · " + model.label,
                            trial,
                        )
        return {"predictions" if predict else "trained": outputs}

    async def run_node(self, node, config, inputs):
        _, family, *variant = node.block_type.split(".", 2)
        kind = variant[0] if variant else family
        label = node.label or kind
        args = config.model_dump()
        if kind == "breast_cancer":
            return {"dataset": [await asyncio.to_thread(load_dataset, config.dataset, label)]}
        if kind == "select_target" or family == "prepare":
            return {"dataset": [await asyncio.to_thread(transform, data, kind, args) for data in inputs["dataset"]]}
        if family == "split":
            return {"folds": [await asyncio.to_thread(ml.split_dataset, data, kind, args, label, node.id, i)
                              for i, data in enumerate(inputs["dataset"])]}
        if family == "model":
            return {"estimator": [ml.Model(label, kind, args)]}
        if kind in {"fit", "train_predict"}:
            return await self.fit_models(node, config, inputs, predict=kind == "train_predict")
        if kind == "predict":
            predictions = []
            for fitted in inputs["trained"]:
                self.check_cancelled()
                try:
                    predictions.append(await asyncio.to_thread(ml.predict, fitted, config.threshold))
                except ValueError as error:
                    dataset, model, split = fitted.labels
                    raise ExecutionError(f"{model} · {dataset} · {split} · seed {fitted.seed}\n{error}") from error
            return {"predictions": predictions}
        if kind == "regression_predictions":
            return {"predictions": [await asyncio.to_thread(ml.regression_sample)]}
        if kind == "cluster_assignments":
            return {"clusters": [await asyncio.to_thread(ml.clustering_sample)]}
        if family == "metrics":
            selected = config.metrics.split(",")
            if kind == "classification":
                rows = await asyncio.to_thread(ml.classification, inputs["predictions"], selected)
            else:
                port = "predictions" if kind == "regression" else "clusters"
                rows = await asyncio.to_thread(ml.other_metrics, inputs[port], kind, selected)
            rows = [{**row, "nodeId": str(node.id)} for row in rows]
            self.measurements.extend(rows)
            return {"metrics": rows, "artifacts": rows} if kind == "classification" else {"metrics": rows}
        if node.block_type == "nef.table":
            return {"dataset": [data for data in inputs["data"] if isinstance(data, Dataset)]}
        if node.block_type == "nef.results":
            return {}
        if kind == "export_csv":
            for index, data in enumerate(inputs["dataset"], 1):
                name = config.filename.removesuffix(".csv")
                filename = f"{name}-{index}.csv" if len(inputs["dataset"]) > 1 else f"{name}.csv"
                identifier = len(self.artifacts)
                await asyncio.to_thread(data.frame.to_csv, self.path / f"{identifier}.csv", index=False,
                                        header=config.header, sep=config.delimiter, encoding="utf-8-sig")
                self.artifacts.append({"id": identifier, "name": filename, "nodeId": str(node.id)})
                self.event("Сохранён CSV · " + filename)
            return {}
        if kind in {"ollama", "openai"}:
            base, _key = verify_client(config)
            if kind == "ollama":
                version = await self.interruptible(check_ollama(base))
                self.event("Подключена Ollama " + version)
            return {"client": [config]}
        if kind == "system_prompt":
            return {"prompt": [config.text]}
        if kind == "chat_completion":
            model, replies = await self.interruptible(
                complete(config, inputs["client"][0], inputs["system_prompts"], inputs["metrics"]),
            )
            self.event("Ответ модели · " + model, "\n\n".join(replies))
            return {"completion": [(model, replies)]}
        if kind == "log":
            for model, replies in inputs["completion"]:
                self.event("Ответ записан в журнал · " + model, "\n\n".join(replies) if config.include_response else None)
            return {}
        raise ExecutionError(f"Исполнитель блока «{label}» отсутствует.")

    async def run(self, workflow, order, registry):
        incoming = incoming_edges(workflow)
        nodes = {node.id: node for node in workflow.nodes}
        values = {}
        failed = set()
        for node, config in describe(workflow, order, registry):
            self.check_cancelled()
            label = node.label or node.block_type
            self.active = str(node.id)
            links = incoming[node.id]
            blocked = [edge for edge in links if edge.source_node_id in failed]
            if blocked:
                failed.add(node.id)
                sources = [f"«{nodes[edge.source_node_id].label or nodes[edge.source_node_id].block_type}» → {edge.target_port}"
                           for edge in blocked]
                self.event("Пропущено · " + label, "Нет данных на входе:\n" + "\n".join(sources), level="warning")
                continue
            inputs = defaultdict(list)
            for edge in links:
                inputs[edge.target_port].extend(values.get((edge.source_node_id, edge.source_port), []))
            datasets = [value for items in inputs.values() for value in items if isinstance(value, Dataset)]
            focus = tuple(dict.fromkeys(name for name in (
                getattr(config, "column", None), getattr(config, "target", None),
                *(data.target for data in datasets[:3]),
                *(part.strip() for part in getattr(config, "columns", "").split(",")[:8]),
            ) if name))
            context = node.block_type
            if hasattr(config, "n_splits"):
                context += f" · фолдов {config.n_splits}"
            if hasattr(config, "test_size"):
                context += f" · доля контрольной выборки {config.test_size:g}"
            if node.block_type == "nef.prepare.cast":
                context += f" · тип «{config.type}»"
            if datasets:
                context += "\n\nВходные данные\n" + dataset_context(datasets, focus)
            self.event("Выполняется · " + label, context=context)
            started = perf_counter()
            try:
                outputs = await self.run_node(node, config, inputs)
                self.check_cancelled()
                for port, output in outputs.items():
                    values[node.id, port] = output
                if node.block_type == "nef.table":
                    previews = [data.preview() for data in outputs["dataset"]]
                    self.tables[str(node.id)] = previews
                self.finished.append(str(node.id))
                output_datasets = outputs.get("dataset", [])
                detail = ""
                if output_datasets:
                    detail = dataset_context(output_datasets, focus)
                    if node.block_type.startswith("nef.prepare."):
                        changes = [f"«{before.name}» · строк {len(before.frame)} → {len(after.frame)}"
                                   for before, after in zip(datasets[:3], output_datasets)]
                        detail = "\n".join(changes) + "\n\n" + detail
                self.event("Готово · " + label, context=detail, duration=perf_counter() - started)
            except Cancelled:
                raise
            except Exception as error:
                failed.add(node.id)
                self.failure("Ошибка · " + label, error, context=context, duration=perf_counter() - started)
        return "failed" if failed else "done"


class Executor:
    def __init__(self):
        self.jobs: dict[UUID, tuple[Execution, asyncio.Task]] = {}

    def start(self, run_id, workflow, order, registry, sessions):
        job = Execution(run_id)
        task = asyncio.create_task(self.execute(job, workflow, order, registry, sessions))
        self.jobs[run_id] = job, task

    def stop(self, run_id):
        entry = self.jobs.get(run_id)
        if entry:
            entry[0].cancel.set()
        return entry is not None

    async def close(self):
        entries = list(self.jobs.values())
        for job, _task in entries:
            job.cancel.set()
        await asyncio.gather(*(task for _job, task in entries), return_exceptions=True)

    async def execute(self, job, workflow, order, registry, sessions):
        status = "failed"
        try:
            status = await job.run(workflow, order, registry)
        except Cancelled:
            status = "stopped"
        except Exception as error:
            logger.exception("Workflow execution failed for %s", job.run_id)
            job.failure("Сбой исполнения сценария", error)
        finally:
            job.active = None
            try:
                job.event({"done": "Сценарий завершён", "stopped": "Сценарий остановлен",
                           "failed": "Сценарий завершён с ошибкой"}[status],
                          level={"done": "info", "stopped": "warning", "failed": "error"}[status])
            finally:
                try:
                    with sessions.begin() as session:
                        record = session.get(ExperimentRecord, job.run_id)
                        record.status = status
                        record.finished_at = datetime.now(UTC)
                        record.completed_trials = job.completed
                finally:
                    self.jobs.pop(job.run_id, None)
