from ..domain import Port
from ._capabilities import TABULAR
from ._tabular import forward_datasets
from .core import BlockSpec, block_spec
from .metrics import METRIC_TYPES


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


def table() -> BlockSpec:
    return block_spec(
        "nef.table", "Table", "Displays input values and forwards tabular datasets only.", "results",
        inputs={"data": Port(type="Table", acceptedTypes=["TabularDataset", *METRIC_TYPES, "ArtifactCollection"],
                             cardinality="collection", required=False)},
        outputs={"dataset": Port(type="TabularDataset", capabilities=TABULAR, cardinality="collection", required=False)},
        resolve_outputs=lambda _config, incoming: forward_datasets(incoming.get("data", [])),
    )


class RegistryGroup:
    block_factories = (results, table)
