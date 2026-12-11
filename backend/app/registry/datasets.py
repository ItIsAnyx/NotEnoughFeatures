from typing import Annotated

from pydantic import StringConstraints

from ..domain import ContractModel, Port
from ._capabilities import BINARY_DATASET, TABULAR, TABULAR_NUMERIC
from .core import BlockSpec, block_spec


class DatasetConfig(ContractModel):
    dataset: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)] = "sklearn.breast_cancer"


class TargetConfig(ContractModel):
    target: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)] = "target"


def resolve_dataset(config: DatasetConfig, _incoming: dict[str, list[Port]]) -> dict[str, Port]:
    capabilities = TABULAR_NUMERIC if config.dataset == "sklearn.breast_cancer" else TABULAR
    return {"dataset": Port(type="TabularDataset", capabilities=capabilities)}


def breast_cancer() -> BlockSpec:
    return block_spec(
        "nef.dataset.breast_cancer",
        "Tabular Dataset",
        "Loads the scikit-learn Breast Cancer dataset or a locally uploaded CSV.",
        "data",
        DatasetConfig,
        outputs={"dataset": Port(type="TabularDataset", capabilities=TABULAR)},
        resolve_outputs=resolve_dataset,
    )


def select_target() -> BlockSpec:
    return block_spec(
        "nef.dataset.select_target",
        "Target Selection / Validation",
        "Selects a target column and validates its two classes.",
        "data",
        TargetConfig,
        inputs={"dataset": Port(type="TabularDataset", cardinality="collection", requires=TABULAR)},
        outputs={"dataset": Port(type="TabularDataset", cardinality="collection", capabilities=BINARY_DATASET)},
    )


class RegistryGroup:
    block_factories = (breast_cancer, select_target)
