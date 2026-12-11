from typing import Annotated, Literal

from pydantic import Field, StringConstraints, model_validator

from ..domain import ContractModel, Port
from ._capabilities import TABULAR
from ._tabular import dataset_input, forward_datasets
from .core import BlockSpec, block_spec

ColumnName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
ORDINAL = "Порядковая категория"
NOMINAL = "Категория"


def category_levels(order: str) -> list[str]:
    return [line.strip() for line in order.splitlines() if line.strip()]


def parse_columns(value: str) -> list[str]:
    return list(dict.fromkeys(part.strip() for part in value.split(",") if part.strip()))


class OutlierConfig(ContractModel):
    column: ColumnName = "radius_mean"
    minimum: float = Field(default=0, strict=True, allow_inf_nan=False)
    maximum: float = Field(default=30, strict=True, allow_inf_nan=False)
    mode: Literal["Удалить строки", "Ограничить значения"] = "Удалить строки"

    @model_validator(mode="after")
    def check_range(self):
        if self.minimum > self.maximum:
            raise ValueError("The minimum cannot exceed the maximum.")
        return self


class ColumnListConfig(ContractModel):
    columns: str = ""


class DeduplicateConfig(ColumnListConfig):
    keep: Literal["Первую", "Последнюю"] = "Первую"


class SelectColumnsConfig(ColumnListConfig):
    mode: Literal["Оставить указанные", "Оставить все, кроме указанных"] = "Оставить указанные"


class OneHotConfig(ColumnListConfig):
    @model_validator(mode="after")
    def check_columns(self):
        if not parse_columns(self.columns):
            raise ValueError("Укажите хотя бы один столбец для One-hot encoding.")
        return self


class CastConfig(ContractModel):
    column: ColumnName = "radius_mean"
    type: Literal["Число", "Текст", "Логический", "Категория", "Порядковая категория"] = "Число"
    category_order: str = Field(default="", max_length=10_000)

    @model_validator(mode="after")
    def check_category_order(self):
        if self.type == ORDINAL:
            levels = category_levels(self.category_order)
            if not levels or len(levels) != len(set(levels)):
                raise ValueError("List the ordered categories from lowest to highest, one unique value per line.")
        return self


class MissingConfig(ContractModel):
    column: ColumnName = "texture_mean"
    mode: Literal["Заполнить", "Удалить строки"] = "Заполнить"
    fill: str = Field(default="0", min_length=1)


def preparation(kind: str, name: str, description: str, config: type[ContractModel]) -> BlockSpec:
    def resolve(settings, incoming):
        dropped = ()
        if isinstance(settings, CastConfig):
            dropped = ("task", "hasTarget") + (("features",) if settings.type != "Число" else ())
        if isinstance(settings, SelectColumnsConfig) and parse_columns(settings.columns):
            dropped = ("task", "hasTarget")
        return forward_datasets(incoming.get("dataset", []), drop=dropped)

    return block_spec(
        f"nef.prepare.{kind}", name, description, "preparation", config,
        inputs={"dataset": dataset_input()},
        outputs={"dataset": Port(type="TabularDataset", cardinality="collection", capabilities=TABULAR)},
        resolve_outputs=resolve,
    )


class RegistryGroup:
    block_factories = (
        lambda: preparation("outliers", "Outlier Handling", "Drops or clamps values outside the configured range.", OutlierConfig),
        lambda: preparation("deduplicate", "Drop Duplicates", "Keeps one row for each duplicate key.", DeduplicateConfig),
        lambda: preparation("cast", "Change Column Type", "Converts one column.", CastConfig),
        lambda: preparation("missing", "Handle Missing Values", "Fills missing values or drops affected rows.", MissingConfig),
        lambda: preparation("select_columns", "Select Columns", "Keeps or excludes the listed columns.", SelectColumnsConfig),
        lambda: preparation("one_hot", "One-hot encoding", "Encodes selected features on the training partition of each fold.", OneHotConfig),
    )
