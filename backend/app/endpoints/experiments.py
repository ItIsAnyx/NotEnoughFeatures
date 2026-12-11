from datetime import UTC, datetime
from shutil import rmtree
from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import FileResponse
from pydantic import Field
from sqlalchemy import select

from ..db.models import ExperimentRecord, WorkflowVersionRecord
from ..db.workflow_schemas import WorkflowDocument
from ..domain import ContractModel, ValidationResult
from ..execution import planned_trials, read_report, run_dir, write_report
from ..registry import BlockRegistry
from ..run_review import validate_run
from .dependencies import get_registry
from .workflow_storage import Limit, Offset, Store

router = APIRouter(prefix="/api/experiments", tags=["Experiments"])


class PreviewResponse(ValidationResult):
    review_token: str | None = Field(default=None, alias="reviewToken")
    total_trials: int = Field(default=0, alias="totalTrials")


class StartRequest(ContractModel):
    workflow: WorkflowDocument
    review_token: str = Field(alias="reviewToken", min_length=1, max_length=128)


class StartResponse(ContractModel):
    id: UUID
    started_at: datetime = Field(alias="startedAt")
    mode: Literal["server"] = "server"
    workflow_revision: int = Field(alias="workflowRevision")
    total_trials: int = Field(alias="totalTrials")


class RunSummary(ContractModel):
    id: UUID
    workflow_id: UUID = Field(alias="workflowId")
    revision: int
    status: str
    total_trials: int = Field(alias="totalTrials")
    completed_trials: int = Field(alias="completedTrials")
    started_at: datetime = Field(alias="startedAt")
    finished_at: datetime | None = Field(alias="finishedAt")


class SavedRun(RunSummary):
    report: dict = Field(default_factory=dict)


class ListedRun(RunSummary):
    name: str


@router.post("/preview", response_model=PreviewResponse)
def preview(workflow: WorkflowDocument, request: Request,
            registry: Annotated[BlockRegistry, Depends(get_registry)]):
    validation = validate_run(workflow, registry)
    token = request.app.state.reviews.issue(workflow) if validation.valid else None
    total = planned_trials(workflow, validation.topological_order, registry) if token else 0
    return PreviewResponse(valid=validation.valid, diagnostics=validation.diagnostics,
                           topological_order=validation.topological_order, review_token=token, total_trials=total)


@router.post("/start", response_model=StartResponse, status_code=201)
async def start(payload: StartRequest, request: Request, store: Store,
                registry: Annotated[BlockRegistry, Depends(get_registry)]):
    if not request.app.state.reviews.consume(payload.review_token, payload.workflow):
        raise HTTPException(409, "Review is missing, expired, used, or belongs to a different workflow.")
    run_id, started_at = uuid4(), datetime.now(UTC)
    validation = validate_run(payload.workflow, registry)
    if not validation.valid:
        raise HTTPException(409, "Workflow validation has changed")
    total = planned_trials(payload.workflow, validation.topological_order, registry)
    with store.session.begin():
        version = store.save_snapshot(payload.workflow)
        store.session.add(ExperimentRecord(
            id=run_id, workflow_id=version.id, revision=version.revision, status="running",
            total_trials=total, completed_trials=0, started_at=started_at,
        ))
    request.app.state.executor.start(run_id, payload.workflow, validation.topological_order,
                                     registry, request.app.state.local_sessions)
    return StartResponse(id=run_id, started_at=started_at, workflow_revision=version.revision, total_trials=total)


@router.get("/{run_id}", response_model=SavedRun)
def read_run(run_id: UUID, store: Store):
    run = store.session.get(ExperimentRecord, run_id)
    if run is None:
        raise HTTPException(404, "Run not found")
    return SavedRun.model_validate(run, from_attributes=True).model_copy(update={"report": read_report(run_id)})


@router.get("", response_model=list[ListedRun])
def list_runs(store: Store, limit: Limit = 50, offset: Offset = 0):
    runs = store.session.execute(
        select(ExperimentRecord, WorkflowVersionRecord.document["name"].as_string())
        .join(WorkflowVersionRecord, (ExperimentRecord.workflow_id == WorkflowVersionRecord.workflow_id)
              & (ExperimentRecord.revision == WorkflowVersionRecord.revision))
        .order_by(ExperimentRecord.started_at.desc(), ExperimentRecord.id)
        .limit(limit).offset(offset)
    )
    return [ListedRun(**RunSummary.model_validate(record, from_attributes=True).model_dump(), name=name)
            for record, name in runs]


def lock_finished_run(run_id: UUID, store: Store):
    run = store.session.get(ExperimentRecord, run_id, with_for_update=True)
    if run is not None and run.status == "running":
        raise HTTPException(409, "Stop the experiment before deleting its data")
    return run


@router.delete("/{run_id}/logs", status_code=204)
def delete_logs(run_id: UUID, store: Store):
    with store.session.begin():
        if lock_finished_run(run_id, store) is not None:
            report = read_report(run_id)
            if report.get("steps"):
                report["steps"] = []
                write_report(run_id, report)
    return Response(status_code=204)


@router.delete("/{run_id}", status_code=204)
def delete_run(run_id: UUID, store: Store):
    path = run_dir(run_id)
    staged = path.with_name(f".deleted-{run_id}")
    moved = False
    try:
        with store.session.begin():
            run = lock_finished_run(run_id, store)
            if run is not None:
                if path.exists():
                    path.rename(staged)
                    moved = True
                store.session.delete(run)
    except Exception:
        if moved:
            staged.rename(path)
        raise
    if staged.is_dir():
        rmtree(staged)
    return Response(status_code=204)


@router.post("/{run_id}/stop", status_code=202)
async def stop_run(run_id: UUID, request: Request, store: Store):
    if store.session.get(ExperimentRecord, run_id) is None:
        raise HTTPException(404, "Run not found")
    request.app.state.executor.stop(run_id)
    return {"id": run_id}


@router.get("/{run_id}/artifacts/{artifact_id}")
def download_csv(run_id: UUID, artifact_id: int, store: Store):
    if store.session.get(ExperimentRecord, run_id) is None:
        raise HTTPException(404, "Run not found")
    items = read_report(run_id).get("artifacts", [])
    for item in items:
        if item["id"] == artifact_id:
            path = run_dir(run_id) / f"{artifact_id}.csv"
            if path.is_file():
                return FileResponse(path, filename=item["name"], media_type="text/csv")
    raise HTTPException(404, "Artifact not found")
