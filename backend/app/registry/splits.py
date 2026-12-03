from pydantic import Field

from ..domain import ContractModel, Port
from ._capabilities import BINARY_DATASET
from .core import BlockSpec, block_spec


class SplitConfig(ContractModel):
    n_splits: int = Field(default=5, ge=2, le=100, strict=True)
    shuffle: bool = Field(default=True, strict=True)
    seed: int | None = Field(default=None, ge=0, le=2**32 - 1, strict=True)


def stratified_kfold() -> BlockSpec:
    return block_spec(
        "nef.split.stratified_kfold",
        "Stratified K-Fold",
        "Declares stratified folds.",
        "split",
        SplitConfig,
        inputs={"dataset": Port(type="TabularDataset", requires=BINARY_DATASET)},
        outputs={"folds": Port(type="FoldCollection", capabilities=BINARY_DATASET)},
    )


class RegistryGroup:
    block_factories = (stratified_kfold,)
