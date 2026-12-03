from typing import Annotated

from fastapi import APIRouter, Depends

from ..domain import ValidationResult, Workflow
from ..golden_path import golden_path
from ..registry import BlockRegistry
from ..validation import validate_workflow
from .dependencies import get_registry

router = APIRouter(prefix="/api/workflows")


@router.get("/schema")
def workflow_schema():
    return Workflow.model_json_schema(by_alias=True)


@router.get("/golden-path", response_model=Workflow)
def example_workflow():
    return golden_path()


@router.post("/validate", response_model=ValidationResult)
def validate(workflow: Workflow, registry: Annotated[BlockRegistry, Depends(get_registry)]):
    return validate_workflow(workflow, registry)
