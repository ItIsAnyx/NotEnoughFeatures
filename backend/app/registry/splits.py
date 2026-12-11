from pydantic import Field

from ..domain import ContractModel, Port
from ._capabilities import BINARY_DATASET
from .core import BlockSpec, block_spec


class SplitOptions(ContractModel):
    shuffle: bool = Field(default=True, strict=True)
    seed: int | None = Field(default=None, ge=0, le=2**32 - 1, strict=True)


class SplitConfig(SplitOptions):
    n_splits: int = Field(default=5, ge=2, le=100, strict=True)


class HoldoutConfig(SplitOptions):
    test_size: float = Field(default=0.2, gt=0, le=0.99, strict=True, allow_inf_nan=False)


def split(kind: str, name: str, description: str, config: type[ContractModel]) -> BlockSpec:
    return block_spec(
        f"nef.split.{kind}", name, description, "split", config,
        inputs={"dataset": Port(type="TabularDataset", cardinality="collection", requires=BINARY_DATASET)},
        outputs={"folds": Port(type="FoldCollection", cardinality="collection", capabilities=BINARY_DATASET)},
    )


def stratified_kfold() -> BlockSpec:
    return split("stratified_kfold", "Stratified K-Fold", "Declares stratified folds.", SplitConfig)


def holdout() -> BlockSpec:
    return split("holdout", "Holdout", "Declares a train/test split for each dataset.", HoldoutConfig)


class RegistryGroup:
    block_factories = (stratified_kfold, holdout)
