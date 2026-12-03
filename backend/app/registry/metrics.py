from ..domain import Port
from ._capabilities import BINARY_PROBABILITIES
from .core import BlockSpec, block_spec


def classification_metrics() -> BlockSpec:
    return block_spec(
        "nef.metrics.classification",
        "Classification Metrics",
        "Accuracy, F1, ROC-AUC and confusion matrix contract.",
        "evaluation",
        inputs={
            "predictions": Port(
                type="Predictions", cardinality="collection", requires=BINARY_PROBABILITIES,
            ),
        },
        outputs={
            "metrics": Port(type="ClassificationMetrics", cardinality="collection"),
            "artifacts": Port(type="ArtifactCollection"),
        },
    )


class RegistryGroup:
    block_factories = (classification_metrics,)
