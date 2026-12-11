from typing import Literal
from pydantic import Field

from ..domain import ContractModel
from ._tabular import dataset_input
from .core import BlockSpec, block_spec


class CSVExportConfig(ContractModel):
    filename: str = Field(default="dataset.csv", min_length=1)
    delimiter: Literal[",", ";"] = ","
    header: bool = Field(default=True, strict=True)


def export_csv() -> BlockSpec:
    return block_spec(
        "nef.file.export_csv", "Export CSV", "Declares tabular output for a CSV artifact.",
        "files", CSVExportConfig, inputs={"dataset": dataset_input()},
    )


class RegistryGroup:
    block_factories = (export_csv,)
