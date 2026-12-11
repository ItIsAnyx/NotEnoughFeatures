from pathlib import Path
from traceback import walk_tb


class ExecutionError(ValueError):
    """An actionable message that can be stored in a local run report."""


def format_trace(error: Exception) -> str:
    """Report frames and chained exception types without locals or raw exception values."""
    sections = []
    current: BaseException | None = error
    while current is not None and len(sections) < 4:
        frames = []
        for frame, line in walk_tb(current.__traceback__):
            code = frame.f_code
            path = "/".join(Path(code.co_filename).parts[-3:])
            frames.append(f"  {path}:{line} · {code.co_name}")
        sections.append("\n".join([type(current).__name__, *frames[-16:]]))
        current = current.__cause__ or (None if current.__suppress_context__ else current.__context__)
    return "\n\nПричина:\n".join(sections)
