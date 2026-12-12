"""Local, authenticated outputs of completed workflow nodes."""

import hashlib
import hmac
import json
import pickle
import secrets
import sys
from collections import defaultdict
from dataclasses import dataclass, field
from functools import lru_cache
from importlib.metadata import version
from pathlib import Path
from threading import Lock
from uuid import UUID

from .config import settings
from .domain import Diagnostic, Workflow
from .execution_data import dataset_path
from .execution_diagnostics import ExecutionError
from .registry import BlockRegistry
from .run_review import from_explicit_starts


def run_dir(run_id: UUID) -> Path:
    return settings.NEF_RUNTIME_DIR / "runs" / str(run_id)


def _digest(value) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True, default=str).encode()).hexdigest()


@lru_cache
def _runtime() -> str:
    root = Path(__file__).parent
    files = sorted(root.glob("execution*.py")) + sorted((root / "registry").rglob("*.py")) + [Path(__file__)]
    return _digest([sys.version, *(version(lib) for lib in ("numpy", "pandas", "scipy", "scikit-learn", "openai")),
                    *(hashlib.sha256(path.read_bytes()).hexdigest() for path in files)])


def _dataset_digest(reference: str) -> str | None:
    if reference.startswith("upload:"):
        try:
            with dataset_path(UUID(reference.split(":", 2)[1])).open("rb") as stream:
                return hashlib.file_digest(stream, "sha256").hexdigest()
        except (ValueError, OSError):
            # The dataset executor reports the actionable error during a full run.
            return "unavailable"
    return None


_lock = Lock()


def _secret() -> bytes:
    path = settings.NEF_RUNTIME_DIR / ".checkpoint.key"
    with _lock:
        if not path.exists():
            path.parent.mkdir(parents=True, exist_ok=True)
            with path.open("xb") as stream:
                path.chmod(0o600)
                stream.write(secrets.token_bytes(32))
        key = path.read_bytes()
        if len(key) != 32:
            raise ExecutionError("Повреждён ключ локальных контрольных точек.")
        return key


def _signature(run_id: UUID, node_id: UUID, key: str, data: bytes) -> bytes:
    mac = hmac.new(_secret(), run_id.bytes + node_id.bytes + key.encode(), "sha256")
    mac.update(data)
    return mac.digest()


def save_output(run_id: UUID, node_id: UUID, key: str, outputs: dict, artifacts: list):
    path = run_dir(run_id) / f"{node_id}.checkpoint"
    data = pickle.dumps((outputs, artifacts), protocol=5)
    with path.with_suffix(".tmp").open("wb") as stream:
        stream.write(_signature(run_id, node_id, key, data))
        stream.write(data)
    path.with_suffix(".tmp").replace(path)


def load_output(run_id: UUID, node_id: UUID, key: str):
    # Never deserialize uploaded files, workflow JSON or unsigned bytes.
    try:
        with (run_dir(run_id) / f"{node_id}.checkpoint").open("rb") as stream:
            signature, data = stream.read(32), stream.read()
        if hmac.compare_digest(signature, _signature(run_id, node_id, key, data)):
            return pickle.loads(data)
    except OSError as error:
        raise ExecutionError("Контрольная точка недоступна. Выполните полный запуск.") from error
    raise ExecutionError("Нарушена целостность контрольной точки. Выполните полный запуск.")


@dataclass
class CheckpointPlan:
    keys: dict[UUID, str]
    required: set[UUID]
    parents: dict[UUID, set[UUID]]
    source: UUID | None = None
    reused: list[UUID] = field(default_factory=list)

    def context(self, resume: bool) -> str:
        return _digest([resume, self.source, self.reused, list(self.keys.items())])

    def resolve(self, source: UUID | None, report: dict, resume: bool) -> list[Diagnostic]:
        self.source = source
        if resume and "checkpoints" not in report:
            return [Diagnostic(code="NO_INTERRUPTED_RUN", message=(
                "Нет контрольных точек прерванного запуска этой схемы. Отключите продолжение и запустите схему."
            ))]
        saved = report.get("checkpoints", {})
        errors = []
        available = set()
        for node_id, key in self.keys.items():
            if not resume and node_id not in self.required:
                continue
            if (source and saved.get(str(node_id)) == key and self.parents[node_id] <= available
                    and (run_dir(source) / f"{node_id}.checkpoint").is_file()):
                self.reused.append(node_id)
                available.add(node_id)
            elif node_id in self.required:
                errors.append(Diagnostic(code="MISSING_START_INPUT", nodeId=node_id, message=(
                    "Для выбранного старта нет совместимого результата этого блока. "
                    "Верните автоматический старт и выполните схему."
                )))
        return errors


def plan_outputs(workflow: Workflow, order: list[UUID], registry: BlockRegistry) -> CheckpointPlan:
    live = from_explicit_starts(workflow)
    nodes = {node.id: node for node in workflow.nodes}
    incoming = defaultdict(list)
    for edge in workflow.edges:
        incoming[edge.target_node_id].append(edge)
    keys = {}
    for node_id in order:
        node = nodes[node_id]
        spec = registry.get(node.block_type, node.block_version)
        config = spec.config_model.model_validate(node.config).model_dump(mode="json")
        # Preserve input order: node IDs, input indices and config determine the effective seeds.
        inputs = [(edge.target_port, edge.source_port, keys[edge.source_node_id]) for edge in incoming[node_id]]
        external = None
        if node.block_type == "nef.dataset.breast_cancer":
            external = _dataset_digest(config["dataset"])
        elif node.block_type in {"nef.ai.ollama", "nef.ai.openai"}:
            external = [settings.NEF_OLLAMA_URL, settings.NEF_OPENAI_URL]
        keys[node_id] = _digest([_runtime(), workflow.id, node.id, node.block_type, node.block_version,
                                 node.label, config, inputs, external])
    parents = {node_id: {edge.source_node_id for edge in incoming[node_id]} for node_id in order}
    return CheckpointPlan(keys, set(order) - live if live is not None else set(), parents)
