from uuid import uuid4

from fastapi import APIRouter, HTTPException, Query, Request

from ..execution_data import dataset_path

router = APIRouter(prefix="/api/datasets", tags=["Local datasets"])


@router.post("", status_code=201)
async def upload_csv(request: Request, name: str = Query(min_length=1, max_length=255)):
    identifier = uuid4()
    path = dataset_path(identifier)
    if not name.lower().endswith(".csv"):
        raise HTTPException(422, "Choose a CSV file")
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(".tmp")
    size = 0
    try:
        with temp.open("xb") as file:
            async for chunk in request.stream():
                size += len(chunk)
                if size > 4 * 1024 * 1024:
                    raise HTTPException(413, "CSV exceeds 4 MiB")
                file.write(chunk)
        if not size:
            raise HTTPException(422, "CSV is empty")
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)
    return {"reference": f"upload:{identifier}:{name}"}
