from datetime import datetime
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, HTTPException, Response
from pydantic import Field, StringConstraints
from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import insert

from ..db.models import WorkflowDraftRecord
from ..db.workflow_schemas import WorkflowDocument
from ..domain import ContractModel
from .workflow_storage import Store

router = APIRouter(prefix="/api/drafts", tags=["Local drafts"])


class DraftDocument(WorkflowDocument):
    name: Annotated[str, StringConstraints(max_length=200)]


class DraftSummary(ContractModel):
    id: UUID
    name: str
    updated_at: datetime = Field(alias="updatedAt")


@router.get("", response_model=list[DraftSummary])
def list_drafts(store: Store):
    rows = store.session.scalars(select(WorkflowDraftRecord)
                                .order_by(WorkflowDraftRecord.updated_at.desc()).limit(100))
    return [DraftSummary(id=row.id, name=row.name, updated_at=row.updated_at) for row in rows]


@router.get("/{workflow_id}", response_model=DraftDocument)
def get_draft(workflow_id: UUID, store: Store):
    row = store.session.get(WorkflowDraftRecord, workflow_id)
    if row is None:
        raise HTTPException(404, "Draft not found")
    return DraftDocument.model_validate(row.document)


@router.delete("/{workflow_id}", status_code=204)
def delete_draft(workflow_id: UUID, store: Store):
    with store.session.begin():
        store.session.execute(delete(WorkflowDraftRecord).where(WorkflowDraftRecord.id == workflow_id))
    return Response(status_code=204)


@router.put("/{workflow_id}", status_code=204)
def save_draft(workflow_id: UUID, document: DraftDocument, store: Store):
    if workflow_id != document.id:
        raise HTTPException(422, "Workflow ID in the body must match the URL")
    statement = insert(WorkflowDraftRecord).values(
        id=workflow_id, name=document.name, document=document.model_dump(mode="json", by_alias=True),
    )
    with store.session.begin():
        store.session.execute(statement.on_conflict_do_update(
            index_elements=[WorkflowDraftRecord.id],
            set_={"name": statement.excluded.name, "document": statement.excluded.document, "updated_at": func.now()},
            where=WorkflowDraftRecord.document.is_distinct_from(statement.excluded.document),
        ))
    return Response(status_code=204)
