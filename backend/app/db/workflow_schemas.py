from datetime import datetime
from typing import Annotated
from uuid import UUID

from pydantic import Field, StringConstraints, model_validator

from ..domain import ContractModel, Workflow


class EditableDocument(Workflow):
    name: Annotated[str, StringConstraints(max_length=200)]

    @model_validator(mode="after")
    def reject_credentials(self):
        private_fields = {
            "apikey", "authorization", "password", "token", "accesstoken",
            "refreshtoken", "clientsecret", "privatekey", "secret",
        }
        pending = [node.config for node in self.nodes] + (self.plugins or [])
        while pending:
            value = pending.pop()
            if isinstance(value, dict):
                for key, child in value.items():
                    if key.lower().replace("_", "").replace("-", "") in private_fields:
                        raise ValueError("Store a secret reference instead of a credential field")
                    pending.append(child)
            elif isinstance(value, list):
                pending.extend(value)
        return self


class WorkflowDocument(EditableDocument):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]


class WorkflowSummary(ContractModel):
    id: UUID
    name: str
    revision: int
    editable: bool
    created_at: datetime = Field(alias="createdAt")
    updated_at: datetime = Field(alias="updatedAt")


class SavedWorkflow(WorkflowSummary):
    workflow: EditableDocument


class VersionSummary(ContractModel):
    id: UUID
    revision: int
    created_at: datetime = Field(alias="createdAt")


class SavedVersion(VersionSummary):
    workflow: EditableDocument
