from ..domain import Port
from .core import BlockSpec, block_spec


def results() -> BlockSpec:
    return block_spec(
        "nef.results",
        "Results",
        "Collects metrics and optional artifacts.",
        "results",
        inputs={
            "metrics": Port(type="ClassificationMetrics", cardinality="collection"),
            "artifacts": Port(type="ArtifactCollection", required=False),
        },
    )


class RegistryGroup:
    block_factories = (results,)
