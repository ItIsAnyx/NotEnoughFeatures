from typing import Annotated

from fastapi import APIRouter, Depends

from ..domain import BlockDefinition
from ..registry import BlockRegistry
from .dependencies import get_registry

router = APIRouter(prefix="/api")


@router.get("/blocks", response_model=list[BlockDefinition])
def list_blocks(registry: Annotated[BlockRegistry, Depends(get_registry)]):
    return registry.definitions()
