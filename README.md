# NotEnoughFeatures

Local-first visual AI/ML experiment workflows. Architecture and terminology live in
[the project foundations](docs/PROJECT_FOUNDATIONS.md). See the
[backend architecture](backend/ARCHITECTURY.md) and
[frontend architecture](frontend/ARCHITECTURY.md) for the current implementation.

The application includes workflow authoring, static contract validation, local
scikit-learn execution and AI evaluation through Ollama or OpenAI.

## Run the local stack

Start Docker Desktop and run from the repository root:

```powershell
docker compose up --build --wait
```

- [Frontend](http://127.0.0.1:5173/)
- [Backend API and Swagger UI](http://127.0.0.1:8000/docs)

The stack is defined in `docker-compose.yml`. Nginx serves the frontend and
proxies same-origin `/api/` requests to FastAPI. The backend reaches PostgreSQL
over a separate Docker network. DBeaver can connect to PostgreSQL at
`127.0.0.1:5433` using the `POSTGRES_DB`, `POSTGRES_USER` and
`POSTGRES_PASSWORD` settings. Set `POSTGRES_HOST_PORT` in `.env` to change the
published port. The `postgres_data` named volume keeps records across container
restarts and `docker compose down`.

The editor autosaves the working version locally. Save Version and launch freeze the current revision. Review validates a snapshot and shows the
trial count. A single-use review token starts backend execution of that version.
The editor polls for logs, metrics and export links. Uploaded CSV files, run
reports and CSV exports are stored in the `runtime_data` named volume.

The AI example uses `nemotron-3.5:latest` from the host's Ollama. Docker Desktop
connects via `host.docker.internal`. Set `NEF_OLLAMA_URL` in `.env` for another
endpoint and enter the installed model's exact name in the graph. The Ollama
block defaults to a 2,048-token context window. OpenAI calls require an
`OPENAI_API_KEY` in the backend environment.

## Run the frontend separately

From the repository root:

```powershell
cd frontend
npm ci
npm run dev
```

Open the address printed by Vite. Server-side validation, execution and storage
require a running backend. Vite proxies `/api` to `http://127.0.0.1:8000` by
default. Set `NEF_DEV_BACKEND_URL` to use another upstream. Run
`npm run build` inside `frontend/` to type-check and build the frontend.

## Local configuration

Defaults are for local development. Use the keys in [.env.example](.env.example)
in a local `.env` file to override the ports or PostgreSQL initialization settings.
If port 5173 is occupied by a running Vite instance, choose another `FRONTEND_PORT`.
PostgreSQL reads its initialization settings when the volume is first created.

The backend applies Alembic migrations during startup. The first revision creates
the two workflow tables on a fresh PostgreSQL database. On an existing volume,
it checks the legacy schema and records the revision without replacing the tables.
To inspect the active revision:

```powershell
docker compose exec backend python -m alembic current
```

For manual development commands outside Docker, configure the local PostgreSQL DSN
and run `python -m alembic -c backend/alembic.ini upgrade head` from the repository root.
The initial downgrade drops both workflow tables.

## Saved workflows

| Endpoint | Purpose |
| --- | --- |
| `POST /api/workflows` | Create a workflow from a document, including revision 1 |
| `GET /api/workflows` | List summaries with `limit` and `offset` |
| `GET /api/workflows/{id}` | Read the current workflow document |
| `PUT /api/workflows/{id}` | Replace the document and save a new revision if it changed |
| `DELETE /api/workflows/{id}` | Delete the workflow and its versions once no saved runs reference them |
| `PUT /api/workflows/{id}/current` | Autosave the working version, creating the project on first edit |
| `POST /api/workflows/{id}/versions` | Freeze the current document as a numbered snapshot |
| `GET /api/workflows/{id}/versions` | List version summaries |
| `GET /api/workflows/{id}/versions/{revision}` | Read a previous snapshot |

Use the document from `GET /api/workflows/golden-path` as a starting point for
`POST`. For another workflow, assign a new UUID to its `id`. The current document
in a saved response is in the `workflow` field. Use that document as the `PUT`
body and keep the same UUID in the body and URL. Saving and validating a workflow are separate operations.

For graphs that repeatedly split and merge dataset branches, the preview checks
`NEF_MAX_DATASET_VARIANTS` (default 1024 per block) before allocating the collections.

Local PostgreSQL holds workflow metadata and versioned graph documents. An opt-in
Supabase integration supports explicit publication and reading of user-owned snapshots
with verified access tokens. The stack runs locally when `NEF_SUPABASE_URL` is unset.
See [Supabase setup](docs/SUPABASE.md).

## Run the Workflow API

From the repository root, with Python 3.11+ (verified with Python 3.14):

```powershell
py -m venv backend/.venv
backend/.venv/Scripts/python.exe -m pip install -r backend/requirements.txt
backend/.venv/Scripts/python.exe -m uvicorn backend.app.main:app --reload
```

Open [interactive API docs](http://127.0.0.1:8000/docs) to load the golden path and
submit it to validation. To use persistence without Compose, set
`NEF_DATABASE_URL` to a PostgreSQL DSN before starting Uvicorn. Without local DB
settings, the catalog and validation endpoints work and CRUD returns HTTP 503.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/blocks` | Versioned block definitions, ports and configuration schemas |
| `GET /api/workflows/schema` | Workflow document JSON Schema |
| `GET /api/workflows/golden-path` | Editable graph with 5 folds and 2 classifier nodes |
| `POST /api/workflows/validate` | Static validation, diagnostics and topological order |

Validation returns HTTP 200 with `valid: false` for graph/configuration errors and
HTTP 422 for malformed workflow documents or unsupported document versions. Diagnostics
include stable codes and node IDs, edge indexes, port names or configuration paths where
applicable. Every response includes a `STATIC_ONLY` notice explaining the validation scope.

Try it from PowerShell while the server is running:

```powershell
$workflow = Invoke-RestMethod http://127.0.0.1:8000/api/workflows/golden-path
$body = $workflow | ConvertTo-Json -Depth 30
Invoke-RestMethod http://127.0.0.1:8000/api/workflows/validate -Method Post -ContentType application/json -Body $body
# Save a copy in PostgreSQL.
$workflow.id = [guid]::NewGuid().ToString()
$saved = Invoke-RestMethod http://127.0.0.1:8000/api/workflows -Method Post `
  -ContentType application/json -Body ($workflow | ConvertTo-Json -Depth 30)
$saved.workflow
```

The checked-in [workflow JSON](tests/fixtures/classification.json) is the same example.
Positions and labels round-trip with stable UUIDs. Canvas edits preserve an existing
node ID; newly created nodes must receive fresh UUIDs.

## Contract rules

- Base types match exactly unless the consumer declares allowed input types.
  No implicit conversion or block-pair compatibility matrix.
- Required input ports must be connected. Single inputs accept at most one edge.
- Collection inputs aggregate single values or collection outputs of the same base
  type; collection outputs cannot feed single inputs. Nested collections are not implied.
- Capability requirements use exact scalar/boolean equality or a list of allowed values.
  Every value declared by a producer must be accepted; missing capabilities fail validation.
- `FoldCollection` and `ArtifactCollection` are aggregate base types. Port cardinality
  describes how many values of that base type a port carries.
- Block type/version, configuration, named port direction, edge references, duplicate
  IDs/connections and DAG structure are checked. Isolated nodes produce warnings.

The static validation endpoint checks the document and its contracts.
The separate experiment preview returns a trial count and a single-use token
for the reviewed snapshot. Confirming the run executes that snapshot on the server.

## Tests

```powershell
backend/.venv/Scripts/python.exe -m unittest discover -s backend/tests -v
```

Tests cover the saved golden path, JSON round-trip, invalid graphs/configurations,
capability and cardinality rules, the HTTP API, and preprocessing with pandas and
scikit-learn. Use the backend dependencies above. The tests do not require external
services. The root `tests/fixtures/` contains the reference workflow JSON.
