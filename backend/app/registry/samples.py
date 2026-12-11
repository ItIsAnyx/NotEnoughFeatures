from ..domain import Port
from .core import BlockSpec, block_spec


def regression_predictions() -> BlockSpec:
    return block_spec(
        "nef.sample.regression_predictions", "Sample Regression Predictions",
        "Trains Ridge on the Diabetes dataset and predicts on a held-out split.", "samples",
        outputs={"predictions": Port(type="RegressionPredictions")},
    )


def cluster_assignments() -> BlockSpec:
    return block_spec(
        "nef.sample.cluster_assignments", "Sample Cluster Assignments",
        "Fits K-means on standardized Iris features and returns the cluster assignments.", "samples",
        outputs={"clusters": Port(type="ClusterAssignments")},
    )


class RegistryGroup:
    block_factories = (regression_predictions, cluster_assignments)
