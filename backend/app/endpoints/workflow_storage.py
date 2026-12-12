from datetime import datetime
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, Response
from sqlalchemy.exc import IntegrityError, OperationalError

from ..db.workflow_schemas import EditableDocument, SavedVersion, SavedWorkflow, VersionSummary, WorkflowDocument, WorkflowSummary
from ..db.workflow_store import WorkflowStore

router = APIRouter(prefix="/api/workflows", tags=["Saved workflows"])


def get_store(request: Request):
    session_factory = request.app.state.local_sessions
    if session_factory is None:
        raise HTTPException(503, "Local PostgreSQL is not configured")
    try:
        with session_factory() as session:
            yield WorkflowStore(session)
    except OperationalError as error:
        raise HTTPException(503, "Local PostgreSQL is unavailable") from error


Store = Annotated[WorkflowStore, Depends(get_store)]
Limit = Annotated[int, Query(ge=1, le=100)]
Offset = Annotated[int, Query(ge=0)]


def require_workflow(store: WorkflowStore, workflow_id: UUID, *, lock: bool = False):
    record = store.find(workflow_id, lock=lock)
    if record is None:
        raise HTTPException(404, "Workflow not found")
    return record


@router.get("", response_model=list[WorkflowSummary])
def list_workflows(store: Store, limit: Limit = 50, offset: Offset = 0):
    return store.list_workflows(limit, offset)


@router.post("", response_model=SavedWorkflow, status_code=201)
def create_workflow(document: WorkflowDocument, store: Store, response: Response):
    try:
        with store.session.begin():
            saved = store.create(document)
    except IntegrityError as error:
        if getattr(error.orig, "sqlstate", None) == "23505":
            raise HTTPException(409, "A workflow with this ID already exists") from error
        raise
    response.headers["Location"] = f"/api/workflows/{saved.id}"
    return saved


@router.get("/{workflow_id}", response_model=SavedWorkflow)
def get_workflow(workflow_id: UUID, store: Store):
    saved = store.read(workflow_id)
    if saved is None:
        raise HTTPException(404, "Workflow not found")
    return saved


@router.put("/{workflow_id}", response_model=SavedWorkflow)
def replace_workflow(workflow_id: UUID, document: WorkflowDocument, store: Store):
    if workflow_id != document.id:
        raise HTTPException(422, "Workflow ID in the body must match the URL")
    with store.session.begin():
        return store.replace(require_workflow(store, workflow_id, lock=True), document)


@router.delete("/{workflow_id}", status_code=204)
def delete_workflow(workflow_id: UUID, store: Store, revision: int | None = None,
                    updated_at: Annotated[datetime | None, Query(alias="updatedAt")] = None):
    try:
        with store.session.begin():
            record = require_workflow(store, workflow_id, lock=True)
            if ((revision is not None and record.revision != revision)
                    or (updated_at is not None and record.updated_at != updated_at)):
                raise HTTPException(409, "Workflow has changed since listing")
            store.delete(record)
    except IntegrityError as error:
        if getattr(getattr(error.orig, "diag", None), "constraint_name", None) == "experiment_workflow_version_fk":
            raise HTTPException(409, "Saved runs reference versions of this workflow") from error
        raise
    return Response(status_code=204)


@router.get("/{workflow_id}/versions", response_model=list[VersionSummary])
def list_versions(workflow_id: UUID, store: Store, limit: Limit = 50, offset: Offset = 0):
    require_workflow(store, workflow_id)
    return store.list_versions(workflow_id, limit, offset)


@router.put("/{workflow_id}/current", response_model=WorkflowSummary)
def autosave(workflow_id: UUID, document: EditableDocument, store: Store, preserve: bool = False):
    if workflow_id != document.id:
        raise HTTPException(422, "Workflow ID in the body must match the URL")
    with store.session.begin():
        return store.save_snapshot(document, editable=True, preserve=preserve)


@router.post("/{workflow_id}/versions", response_model=WorkflowSummary)
def save_version(workflow_id: UUID, document: WorkflowDocument, store: Store):
    if workflow_id != document.id:
        raise HTTPException(422, "Workflow ID in the body must match the URL")
    with store.session.begin():
        return store.save_snapshot(document, preserve=True)


@router.get("/{workflow_id}/versions/{revision}", response_model=SavedVersion)
def get_version(workflow_id: UUID, revision: Annotated[int, Path(ge=1)], store: Store):
    version = store.read_version(workflow_id, revision)
    if version is None:
        raise HTTPException(404, "Workflow version not found")
    return version
