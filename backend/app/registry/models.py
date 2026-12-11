from pydantic import Field

from ..domain import ContractModel, Port
from ._capabilities import BINARY_PROBABILITIES
from .core import BlockSpec, block_spec


class LogisticConfig(ContractModel):
    max_iter: int = Field(default=1000, ge=1, strict=True)
    c: float = Field(default=1.0, gt=0, allow_inf_nan=False)


class ForestConfig(ContractModel):
    n_estimators: int = Field(default=100, ge=1, strict=True)
    max_depth: int | None = Field(default=None, ge=1, strict=True)


class NeighborsConfig(ContractModel):
    n_neighbors: int = Field(default=5, ge=1, strict=True)


def classifier(block_type: str, name: str, config: type[ContractModel]) -> BlockSpec:
    return block_spec(
        block_type,
        name,
        "Classifier definition, not a trained model.",
        "model",
        config,
        outputs={"estimator": Port(type="ClassifierDefinition", capabilities=BINARY_PROBABILITIES)},
    )


def logistic_regression() -> BlockSpec:
    return classifier("nef.model.logistic_regression", "Logistic Regression", LogisticConfig)


def random_forest() -> BlockSpec:
    return classifier("nef.model.random_forest", "Random Forest", ForestConfig)


def nearest_neighbors() -> BlockSpec:
    return classifier("nef.model.knn", "K-Nearest Neighbors", NeighborsConfig)


class RegistryGroup:
    block_factories = (logistic_regression, random_forest, nearest_neighbors)
