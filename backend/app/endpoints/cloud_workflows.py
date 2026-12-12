from dataclasses import dataclass
from datetime import UTC, datetime
import re
from typing import Annotated
from uuid import UUID

import jwt
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import Field
from sqlalchemy import select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from ..config import settings
from ..db.cloud import CloudWorkflow, CloudWorkflowVersion
from ..db.workflow_schemas import WorkflowDocument
from ..domain import ContractModel
from .workflow_storage import Limit, Offset

router = APIRouter(prefix="/api/cloud/workflows", tags=["Optional cloud snapshots"])
bearer = HTTPBearer(auto_error=False)


@dataclass(frozen=True)
class CloudRequest:
    owner: UUID
    session: Session


def cloud_request(request: Request, credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]):
    sessions = request.app.state.cloud_sessions
    auth = request.app.state.cloud_auth
    if sessions is None or auth is None:
        raise HTTPException(503, "Supabase integration is disabled")
    if credentials is None:
        raise HTTPException(401, "A Supabase access token is required", headers={"WWW-Authenticate": "Bearer"})
    try:
        owner = auth.owner(credentials.credentials)
    except jwt.PyJWKClientConnectionError as error:
        raise HTTPException(503, "Supabase signing keys are unavailable") from error
    except (jwt.PyJWTError, ValueError) as error:
        raise HTTPException(401, "Invalid Supabase user token", headers={"WWW-Authenticate": "Bearer"}) from error

    with sessions() as session:
        yield CloudRequest(owner, session)


Access = Annotated[CloudRequest, Depends(cloud_request)]


def set_owner(access: CloudRequest):
    access.session.execute(text("SELECT set_config('nef.owner_id', :owner, true)"),
                           {"owner": str(access.owner)})


class PublishSnapshot(ContractModel):
    workflow: WorkflowDocument
    expected_revision: int = Field(alias="expectedRevision", ge=0, strict=True)


class CloudSummary(ContractModel):
    id: UUID
    name: str
    revision: int
    updated_at: datetime = Field(alias="updatedAt")


class CloudSnapshot(ContractModel):
    revision: int
    workflow: WorkflowDocument


class CloudVersionSummary(ContractModel):
    revision: int
    created_at: datetime = Field(alias="createdAt")


@router.get("/auth-config")
def auth_config(request: Request, response: Response):
    secret = settings.NEF_SUPABASE_PUBLISHABLE_KEY
    key = secret.get_secret_value() if secret else ""
    if request.app.state.cloud_sessions is None or settings.NEF_SUPABASE_URL is None:
        raise HTTPException(503, "Supabase integration is disabled")
    if not re.fullmatch(r"sb_publishable_[A-Za-z0-9_-]+", key):
        raise HTTPException(503, "Set NEF_SUPABASE_PUBLISHABLE_KEY for browser login")
    response.headers["Cache-Control"] = "no-store"
    return {"projectUrl": settings.NEF_SUPABASE_URL.rstrip("/"), "publishableKey": key}


@router.get("", response_model=list[CloudSummary])
def list_workflows(access: Access, limit: Limit = 100, offset: Offset = 0):
    try:
        with access.session.begin():
            set_owner(access)
            rows = access.session.scalars(select(CloudWorkflow)
                .where(CloudWorkflow.owner_id == access.owner).order_by(CloudWorkflow.updated_at.desc(), CloudWorkflow.workflow_id)
                .limit(limit).offset(offset))
            return [CloudSummary(id=row.workflow_id, name=row.name, revision=row.revision, updated_at=row.updated_at)
                    for row in rows]
    except SQLAlchemyError as error:
        raise HTTPException(503, "Cloud storage is unavailable or not initialized") from error


@router.put("/{workflow_id}", response_model=CloudSnapshot)
def publish(workflow_id: UUID, payload: PublishSnapshot, access: Access):
    if workflow_id != payload.workflow.id:
        raise HTTPException(422, "Workflow ID in the body must match the URL")

    document = payload.workflow.model_dump(mode="json", by_alias=True)
    try:
        with access.session.begin():
            set_owner(access)
            access.session.execute(insert(CloudWorkflow).values(
                owner_id=access.owner, workflow_id=workflow_id, name=payload.workflow.name, revision=0,
            ).on_conflict_do_nothing())
            workflow = access.session.scalar(select(CloudWorkflow).where(
                CloudWorkflow.owner_id == access.owner, CloudWorkflow.workflow_id == workflow_id,
            ).with_for_update())
            if workflow is None:
                raise HTTPException(503, "Cloud storage is unavailable")
            if workflow.revision:
                latest = access.session.get(CloudWorkflowVersion, (access.owner, workflow_id, workflow.revision))
                if latest is not None and latest.document == document:
                    return CloudSnapshot(revision=workflow.revision, workflow=payload.workflow)
            if workflow.revision != payload.expected_revision:
                raise HTTPException(409, "Cloud revision changed. Read the latest version before publishing.")
            workflow.revision += 1
            workflow.name = payload.workflow.name
            workflow.updated_at = datetime.now(UTC)
            access.session.add(CloudWorkflowVersion(owner_id=access.owner, workflow_id=workflow_id,
                                                    revision=workflow.revision, document=document))
            return CloudSnapshot(revision=workflow.revision, workflow=payload.workflow)
    except SQLAlchemyError as error:
        raise HTTPException(503, "Cloud storage is unavailable or not initialized") from error


@router.get("/{workflow_id}/versions/{revision}", response_model=CloudSnapshot)
def read_version(workflow_id: UUID, revision: int, access: Access):
    try:
        with access.session.begin():
            set_owner(access)
            row = access.session.get(CloudWorkflowVersion, (access.owner, workflow_id, revision))
            if row is None:
                raise HTTPException(404, "Cloud workflow version not found")
            return CloudSnapshot(revision=revision, workflow=WorkflowDocument.model_validate(row.document))
    except SQLAlchemyError as error:
        raise HTTPException(503, "Cloud storage is unavailable or not initialized") from error


@router.delete("/{workflow_id}", status_code=204)
def delete_workflow(workflow_id: UUID, revision: Annotated[int, Query(ge=1)], access: Access):
    try:
        with access.session.begin():
            set_owner(access)
            workflow = access.session.scalar(select(CloudWorkflow).where(
                CloudWorkflow.owner_id == access.owner, CloudWorkflow.workflow_id == workflow_id,
            ).with_for_update())
            if workflow is not None:
                if workflow.revision != revision:
                    raise HTTPException(409, "Cloud revision changed. Refresh the list before deleting.")
                access.session.delete(workflow)
    except SQLAlchemyError as error:
        if getattr(getattr(error, "orig", None), "sqlstate", None) == "42501":
            raise HTTPException(403, "The cloud application role requires DELETE on nef_cloud.workflows") from error
        raise HTTPException(503, "Cloud storage is unavailable or not initialized") from error
    return Response(status_code=204)


@router.get("/{workflow_id}/versions", response_model=list[CloudVersionSummary])
def list_versions(workflow_id: UUID, access: Access, limit: Limit = 100, offset: Offset = 0):
    try:
        with access.session.begin():
            set_owner(access)
            rows = access.session.execute(select(CloudWorkflowVersion.revision, CloudWorkflowVersion.created_at)
                .where(CloudWorkflowVersion.owner_id == access.owner, CloudWorkflowVersion.workflow_id == workflow_id)
                .order_by(CloudWorkflowVersion.revision.desc()).limit(limit).offset(offset))
            return [CloudVersionSummary(revision=row.revision, created_at=row.created_at) for row in rows]
    except SQLAlchemyError as error:
        raise HTTPException(503, "Cloud storage is unavailable or not initialized") from error
