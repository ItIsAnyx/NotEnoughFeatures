from collections import defaultdict
from dataclasses import dataclass
from hashlib import sha256
from json import dumps
from secrets import token_urlsafe
from threading import Lock
from time import monotonic
from uuid import UUID

from .domain import Diagnostic, ValidationResult, Workflow
from .registry import BlockRegistry
from .validation import validate_workflow

FINISH_TYPES = {
    "nef.results", "nef.file.export_csv", "nef.training.fit", "nef.training.predict",
    "nef.training.train_predict", "nef.metrics.classification", "nef.metrics.regression",
    "nef.metrics.clustering", "nef.ai.chat_completion", "nef.ai.log",
}


def _reachable(start, neighbors):
    pending = list(start)
    seen = set()
    while pending:
        node_id = pending.pop()
        if node_id not in seen:
            seen.add(node_id)
            pending.extend(neighbors.get(node_id, ()))
    return seen


def from_explicit_starts(workflow: Workflow) -> set[UUID] | None:
    if not workflow.boundaries or workflow.boundaries.starts is None:
        return None
    outgoing = defaultdict(set)
    for edge in workflow.edges:
        outgoing[edge.source_node_id].add(edge.target_node_id)
    return _reachable(workflow.boundaries.starts, outgoing)


def validate_run(workflow: Workflow, registry: BlockRegistry) -> ValidationResult:
    node_ids = {node.id for node in workflow.nodes}
    if len(node_ids) != len(workflow.nodes) or any(
        edge.source_node_id not in node_ids or edge.target_node_id not in node_ids for edge in workflow.edges
    ):
        return validate_workflow(workflow, registry)

    incoming, outgoing = defaultdict(set), defaultdict(set)
    for edge in workflow.edges:
        incoming[edge.target_node_id].add(edge.source_node_id)
        outgoing[edge.source_node_id].add(edge.target_node_id)
    boundaries = workflow.boundaries
    requested_starts = boundaries.starts if boundaries else None
    requested_finishes = boundaries.finishes if boundaries else None
    inferred = {node.id for node in workflow.nodes if node.block_type in FINISH_TYPES or (
        node.block_type == "nef.table" and incoming.get(node.id)
    )}
    if requested_finishes is None and requested_starts is not None:
        inferred &= from_explicit_starts(workflow)
    endpoints = set(requested_finishes) if requested_finishes is not None else inferred
    used = _reachable(endpoints & node_ids, incoming)
    finishes = endpoints if requested_finishes is not None else {
        node_id for node_id in inferred if not (outgoing[node_id] & used)
    }
    starts = set(requested_starts) if requested_starts is not None else {
        node_id for node_id in used if not incoming.get(node_id)
    }
    scoped = workflow.model_copy(update={
        "nodes": [node for node in workflow.nodes if node.id in used],
        "edges": [edge for edge in workflow.edges if edge.source_node_id in used and edge.target_node_id in used],
        "boundaries": None,
    })
    result = validate_workflow(scoped, registry)
    diagnostics = result.diagnostics
    for node in scoped.nodes:
        spec = registry.get(node.block_type, node.block_version)
        if spec is not None and not spec.definition.execution_supported:
            diagnostics.append(Diagnostic(code="NO_EXECUTOR", message="No runtime executor for this block.",
                                          nodeId=node.id))
    for role, requested, resolved in (("start", requested_starts, starts), ("finish", requested_finishes, finishes)):
        if not resolved:
            diagnostics.append(Diagnostic(code="MISSING_BOUNDARY", message=f"Select a {role} block."))
        if requested is not None and len(requested) != len(resolved):
            diagnostics.append(Diagnostic(code="DUPLICATE_BOUNDARY", message=f"Duplicate {role} block."))
        for node_id in sorted(resolved - node_ids):
            diagnostics.append(Diagnostic(code="UNKNOWN_BOUNDARY_NODE",
                                          message=f"The {role} references a missing node.", nodeId=node_id))
    if starts and finishes:
        from_starts = _reachable(starts & used, {node: targets & used for node, targets in outgoing.items()})
        for node_id in sorted((starts & node_ids) - used):
            diagnostics.append(Diagnostic(code="UNREACHABLE_FINISH", message="No finish can be reached from this start.",
                                          nodeId=node_id))
        for node_id in sorted((finishes & node_ids) - from_starts):
            diagnostics.append(Diagnostic(code="UNREACHABLE_FINISH", message="No start leads to this finish.", nodeId=node_id))
    valid = not any(item.severity == "error" for item in diagnostics)
    return ValidationResult(valid=valid, diagnostics=diagnostics, topologicalOrder=result.topological_order if valid else [])


def workflow_digest(workflow: Workflow) -> str:
    data = workflow.model_dump(mode="json", by_alias=True)
    return sha256(dumps(data, sort_keys=True, ensure_ascii=True, separators=(",", ":")).encode()).hexdigest()


@dataclass(frozen=True)
class Review:
    digest: str
    expires: float


class ReviewTickets:
    """Short-lived, single-use approvals for this local backend process."""

    def __init__(self, lifetime: int = 900, capacity: int = 128):
        self.lock = Lock()
        self.pending: dict[str, Review] = {}
        self.lifetime = lifetime
        self.capacity = capacity

    def issue(self, workflow: Workflow, context: str = "") -> str:
        digest = workflow_digest(workflow) + context
        token = token_urlsafe(24)
        with self.lock:
            now = monotonic()
            self.pending = {key: value for key, value in self.pending.items() if value.expires > now}
            if len(self.pending) >= self.capacity:
                self.pending.pop(next(iter(self.pending)))
            self.pending[token] = Review(digest, now + self.lifetime)
        return token

    def consume(self, token: str, workflow: Workflow, context: str = "") -> bool:
        digest = workflow_digest(workflow) + context
        with self.lock:
            review = self.pending.get(token)
            if review is None or review.expires <= monotonic() or review.digest != digest:
                return False
            del self.pending[token]
        return True
