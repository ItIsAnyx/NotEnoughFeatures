from contextlib import asynccontextmanager
from datetime import UTC, datetime

from fastapi import FastAPI
from sqlalchemy import update
from sqlalchemy.orm import sessionmaker

from .cloud_auth import SupabaseAuth
from .config import settings
from .db.cloud import create_cloud_engine
from .db.connection import local_database_url, postgres_engine
from .db.migrations import upgrade_local_database
from .db.models import ExperimentRecord
from .endpoints import blocks, cloud_workflows, datasets, drafts, experiments, health, workflow_storage, workflows
from .execution import Executor
from .registry import builtin_registry
from .run_review import ReviewTickets

@asynccontextmanager
async def lifespan(app: FastAPI):
    url = local_database_url()
    engine = postgres_engine(url) if url else None
    cloud_engine = None
    app.state.executor = Executor()
    try:
        if engine is not None:
            upgrade_local_database(engine)
            app.state.local_sessions = sessionmaker(bind=engine)
            with app.state.local_sessions.begin() as session:
                session.execute(update(ExperimentRecord).where(ExperimentRecord.status == "running")
                                .values(status="stopped", finished_at=datetime.now(UTC)))
        supabase_url = settings.NEF_SUPABASE_URL
        if supabase_url:
            cloud_engine = create_cloud_engine()
            if cloud_engine is not None:
                app.state.cloud_auth = SupabaseAuth(supabase_url)
                app.state.cloud_sessions = sessionmaker(bind=cloud_engine)
        yield
    finally:
        await app.state.executor.close()
        app.state.local_sessions = None
        app.state.cloud_sessions = None
        app.state.cloud_auth = None
        if cloud_engine is not None:
            cloud_engine.dispose()
        if engine is not None:
            engine.dispose()


app = FastAPI(title=f"{settings.APP_NAME} Workflow API", version=settings.APP_VERSION, lifespan=lifespan)
app.state.registry = builtin_registry()
app.state.local_sessions = None
app.state.cloud_sessions = None
app.state.cloud_auth = None
app.state.reviews = ReviewTickets()

app.include_router(blocks.router)
app.include_router(workflows.router)
app.include_router(workflow_storage.router)
app.include_router(drafts.router)
app.include_router(datasets.router)
app.include_router(experiments.router)
app.include_router(health.router)
app.include_router(cloud_workflows.router)
