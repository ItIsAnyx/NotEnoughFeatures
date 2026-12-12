from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from .models import WorkflowRecord, WorkflowVersionRecord
from .workflow_schemas import EditableDocument, SavedVersion, SavedWorkflow, VersionSummary, WorkflowSummary


class WorkflowStore:
    def __init__(self, session: Session):
        self.session = session

    def list_workflows(self, limit: int, offset: int) -> list[WorkflowSummary]:
        statement = (select(WorkflowRecord)
                     .order_by(WorkflowRecord.updated_at.desc(), WorkflowRecord.id)
                     .limit(limit).offset(offset))
        return [WorkflowSummary.model_validate(record, from_attributes=True)
                for record in self.session.scalars(statement)]

    def find(self, workflow_id: UUID, *, lock: bool = False) -> WorkflowRecord | None:
        statement = select(WorkflowRecord).where(WorkflowRecord.id == workflow_id)
        if lock:
            statement = statement.with_for_update()
        return self.session.scalar(statement)

    def read(self, workflow_id: UUID) -> SavedWorkflow | None:
        statement = (select(WorkflowRecord, WorkflowVersionRecord.document)
                     .join(WorkflowVersionRecord, (WorkflowVersionRecord.workflow_id == WorkflowRecord.id) &
                           (WorkflowVersionRecord.revision == WorkflowRecord.revision))
                     .where(WorkflowRecord.id == workflow_id))
        result = self.session.execute(statement).one_or_none()
        if result is None:
            return None
        record, document = result
        return self._saved_workflow(record, EditableDocument.model_validate(document))

    def create(self, document: EditableDocument, *, editable=False) -> SavedWorkflow:
        record = WorkflowRecord(id=document.id, name=document.name, revision=1, editable=editable)
        self.session.add(record)
        self.session.flush()
        self._append_version(record, document.model_dump(mode="json", by_alias=True))
        return self._saved_workflow(record, document)

    def save_snapshot(self, document: EditableDocument, *, editable=False, preserve=False) -> SavedWorkflow:
        created = self.session.scalar(insert(WorkflowRecord).values(
            id=document.id, name=document.name, revision=1, editable=editable,
        ).on_conflict_do_nothing(index_elements=[WorkflowRecord.id]).returning(WorkflowRecord))
        if created is not None:
            self._append_version(created, document.model_dump(mode="json", by_alias=True))
            self.session.flush()
            return self._saved_workflow(created, document)
        record = self.find(document.id, lock=True)
        if record is None:
            # A concurrent explicit delete may win after the attempted INSERT.
            return self.create(document, editable=editable)
        return self.replace(record, document, editable=editable, preserve=preserve)

    def replace(self, record: WorkflowRecord, document: EditableDocument, *, editable=False, preserve=False) -> SavedWorkflow:
        previous = self._find_version(record.id, record.revision)
        if previous is None:
            raise RuntimeError("The workflow points to a missing snapshot")
        payload = document.model_dump(mode="json", by_alias=True)
        if payload == previous.document:
            if record.editable and not editable:
                record.editable = False
                record.updated_at = datetime.now(UTC)
            return self._saved_workflow(record, document)

        record.name = document.name
        if record.editable and not preserve:
            previous.document = payload
        else:
            record.revision += 1
            self._append_version(record, payload)
        record.editable = editable
        record.updated_at = datetime.now(UTC)
        self.session.flush()
        return self._saved_workflow(record, document)

    def delete(self, record: WorkflowRecord) -> None:
        self.session.delete(record)

    def list_versions(self, workflow_id: UUID, limit: int, offset: int) -> list[VersionSummary]:
        statement = (select(WorkflowVersionRecord.id, WorkflowVersionRecord.revision, WorkflowVersionRecord.created_at)
                     .where(WorkflowVersionRecord.workflow_id == workflow_id)
                     .order_by(WorkflowVersionRecord.revision.desc()).limit(limit).offset(offset))
        return [VersionSummary.model_validate(row, from_attributes=True)
                for row in self.session.execute(statement)]

    def read_version(self, workflow_id: UUID, revision: int) -> SavedVersion | None:
        record = self._find_version(workflow_id, revision)
        if record is None:
            return None
        return SavedVersion(id=record.id, revision=record.revision, created_at=record.created_at,
                            workflow=EditableDocument.model_validate(record.document))

    def _find_version(self, workflow_id: UUID, revision: int) -> WorkflowVersionRecord | None:
        return self.session.scalar(select(WorkflowVersionRecord).where(
            WorkflowVersionRecord.workflow_id == workflow_id, WorkflowVersionRecord.revision == revision,
        ))

    def _append_version(self, record: WorkflowRecord, payload: dict) -> None:
        self.session.add(WorkflowVersionRecord(workflow_id=record.id, revision=record.revision, document=payload))

    @staticmethod
    def _saved_workflow(record: WorkflowRecord, document: EditableDocument) -> SavedWorkflow:
        return SavedWorkflow(
            id=record.id, name=record.name, revision=record.revision, editable=record.editable,
            created_at=record.created_at, updated_at=record.updated_at, workflow=document,
        )
