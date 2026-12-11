from fastapi import APIRouter, HTTPException, Request
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

router = APIRouter(prefix="/api/health", tags=["Health"])


@router.get("/ready")
def ready(request: Request):
    sessions = request.app.state.local_sessions
    if sessions is None:
        raise HTTPException(503, "Local PostgreSQL is not configured")
    try:
        with sessions() as session:
            session.execute(text("SELECT 1"))
    except SQLAlchemyError as error:
        raise HTTPException(503, "Local PostgreSQL is unavailable") from error
    return {"status": "ready"}
