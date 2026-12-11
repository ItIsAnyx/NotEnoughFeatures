from typing import ClassVar

from pydantic import Field, field_validator

from ..domain import ContractModel, Port
from ._capabilities import BINARY_PROBABILITIES
from .core import BlockSpec, block_spec

METRIC_TYPES = ("ClassificationMetrics", "RegressionMetrics", "ClusteringMetrics")


class MetricsConfig(ContractModel):
    allowed: ClassVar[tuple[str, ...]]
    metrics: str

    @field_validator("metrics")
    @classmethod
    def check_selection(cls, value: str) -> str:
        selected = value.split(",")
        if any(metric not in cls.allowed for metric in selected) or len(set(selected)) != len(selected):
            raise ValueError(f"Choose one or more distinct metrics from {', '.join(cls.allowed)}.")
        return value


class ClassificationMetricsConfig(MetricsConfig):
    allowed = ("Accuracy", "Precision", "Recall", "F1", "ROC-AUC")
    metrics: str = Field(default="Accuracy,F1,ROC-AUC", examples=["F1,Recall"])


class RegressionMetricsConfig(MetricsConfig):
    allowed = ("MAE", "MSE", "RMSE", "R²", "MAPE")
    metrics: str = Field(default="MAE,MSE,RMSE,R²,MAPE", examples=["MAE,RMSE"])


class ClusteringMetricsConfig(MetricsConfig):
    allowed = ("Silhouette", "Davies–Bouldin", "Calinski–Harabasz")
    metrics: str = Field(default="Silhouette,Davies–Bouldin,Calinski–Harabasz", examples=["Silhouette"])


def classification_metrics() -> BlockSpec:
    return block_spec(
        "nef.metrics.classification",
        "Classification Metrics",
        "Accuracy, F1, ROC-AUC and confusion matrix contract.",
        "evaluation", ClassificationMetricsConfig,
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


def regression_metrics() -> BlockSpec:
    return block_spec(
        "nef.metrics.regression", "Regression Metrics", "Scores numeric predictions against reference values.",
        "evaluation", RegressionMetricsConfig,
        inputs={"predictions": Port(type="RegressionPredictions", cardinality="collection")},
        outputs={"metrics": Port(type="RegressionMetrics", cardinality="collection")},
    )


def clustering_metrics() -> BlockSpec:
    return block_spec(
        "nef.metrics.clustering", "Clustering Metrics", "Scores cluster assignments and feature vectors.",
        "evaluation", ClusteringMetricsConfig,
        inputs={"clusters": Port(type="ClusterAssignments", cardinality="collection")},
        outputs={"metrics": Port(type="ClusteringMetrics", cardinality="collection")},
    )


class RegistryGroup:
    block_factories = (classification_metrics, regression_metrics, clustering_metrics)
