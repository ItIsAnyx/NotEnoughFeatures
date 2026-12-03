from typing import Literal

from pydantic import Field

from ..domain import ContractModel, Port
from ._capabilities import BINARY_DATASET, TABULAR_NUMERIC
from .core import BlockSpec, block_spec


class DatasetConfig(ContractModel):
    dataset: Literal["sklearn.breast_cancer"] = "sklearn.breast_cancer"


class TargetConfig(ContractModel):
    target: str = Field(default="target", min_length=1)


def breast_cancer() -> BlockSpec:
    return block_spec(
        "nef.dataset.breast_cancer",
        "Tabular Dataset",
        "Built-in numeric dataset reference.",
        "data",
        DatasetConfig,
        outputs={"dataset": Port(type="TabularDataset", capabilities=TABULAR_NUMERIC)},
    )


def select_target() -> BlockSpec:
    return block_spec(
        "nef.dataset.select_target",
        "Target Selection / Validation",
        "Declares the target; runtime schema checks are pending.",
        "data",
        TargetConfig,
        inputs={"dataset": Port(type="TabularDataset", requires=TABULAR_NUMERIC)},
        outputs={"dataset": Port(type="TabularDataset", capabilities=BINARY_DATASET)},
    )


class RegistryGroup:
    block_factories = (breast_cancer, select_target)
