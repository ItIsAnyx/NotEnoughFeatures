from fastapi import FastAPI

from .endpoints import blocks, workflows
from .registry import builtin_registry

app = FastAPI(title="NotEnoughFeatures Workflow API", version="0.1.0")
app.state.registry = builtin_registry()

app.include_router(blocks.router)
app.include_router(workflows.router)
