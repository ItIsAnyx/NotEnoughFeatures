import re
from csv import Error as CSVError
from dataclasses import dataclass, replace
from pathlib import Path
from uuid import UUID

import pandas as pd
from sklearn.datasets import load_breast_cancer

from .config import settings
from .execution_diagnostics import ExecutionError
from .registry.preprocessing import NOMINAL, ORDINAL, category_levels, parse_columns


@dataclass(frozen=True)
class Dataset:
    name: str
    frame: pd.DataFrame
    target: str | None = None
    one_hot: tuple[str, ...] = ()

    def summary(self, focus: tuple[str, ...] = ()):
        names = list(dict.fromkeys((*focus, *self.frame.columns[:16])))
        types = ", ".join(f"{name!r} ({self.frame[name].dtype})" for name in names if name in self.frame)
        details = [f"«{self.name}» · строк {len(self.frame)}, столбцов {len(self.frame.columns)}"]
        if self.target:
            details.append(f"Цель {self.target!r}")
        if self.one_hot:
            details.append("One-hot при обучении: " + ", ".join(map(repr, self.one_hot)))
        if types:
            suffix = " · показаны первые столбцы и столбцы из настроек" if len(self.frame.columns) > 16 else ""
            details.append("Столбцы: " + types + suffix)
        for name in focus:
            if name in self.frame:
                details.append(f"{name!r} · пропусков {int(self.frame[name].isna().sum())}")
            else:
                details.append(f"{name!r} · столбец отсутствует")
        return "\n".join(details)

    def preview(self):
        frame = self.frame.iloc[:30, :100].astype(object).replace([float("inf"), float("-inf")], None)
        categories = {}
        for name in frame.columns:
            dtype = self.frame[name].dtype
            if isinstance(dtype, pd.CategoricalDtype):
                categories[name] = {"ordered": dtype.ordered, "levels": dtype.categories[:50].tolist()}
        return {
            "name": self.name, "columns": list(frame.columns),
            "rows": frame.where(pd.notna(frame), None).values.tolist(),
            "target": self.target, "rowCount": len(self.frame), "categories": categories, "oneHot": self.one_hot,
        }


def load_dataset(reference: str, label: str) -> Dataset:
    if reference == "sklearn.breast_cancer":
        frame = load_breast_cancer(as_frame=True).frame
        frame = frame.rename(columns={
            name: name.removeprefix("mean ").replace(" ", "_") + "_mean"
            for name in frame.columns if name.startswith("mean ")
        })
        return Dataset("Breast Cancer", frame)
    if not reference.startswith("upload:"):
        raise ExecutionError(f"Заново выберите файл «{reference}» в блоке «Чтение файла».")
    _, identifier, name = reference.split(":", 2)
    path = dataset_path(UUID(identifier))
    if not path.is_file():
        raise ExecutionError(f"Локальный файл «{name}» отсутствует. Загрузите его на этом устройстве.")
    try:
        frame = pd.read_csv(path, sep=None, engine="python", encoding="utf-8-sig", nrows=100_001)
    except UnicodeDecodeError as error:
        raise ExecutionError(f"CSV «{name}» не удалось прочитать в UTF-8. Пересохраните файл в UTF-8.") from error
    except pd.errors.EmptyDataError as error:
        raise ExecutionError(f"В CSV «{name}» не найдены столбцы.") from error
    except (pd.errors.ParserError, CSVError) as error:
        fields = re.search(r"Expected (\d+) fields in line (\d+), saw (\d+)", str(error))
        if fields:
            expected, line, actual = fields.groups()
            raise ExecutionError(f"В CSV «{name}», строка {line}: ожидалось полей {expected}, найдено {actual}. "
                                 "Проверьте разделитель и кавычки.") from error
        raise ExecutionError(f"Не удалось разобрать структуру CSV «{name}». Проверьте разделители и кавычки.") from error
    if len(frame) > 100_000:
        raise ExecutionError(f"CSV «{name}» должен содержать не более 100 000 строк.")
    return Dataset(name or label, frame)


def dataset_path(identifier: UUID) -> Path:
    return settings.NEF_RUNTIME_DIR / "datasets" / f"{identifier}.csv"


def check_columns(data: Dataset, columns: list[str]):
    missing = [column for column in columns if column not in data.frame]
    if missing:
        raise ExecutionError(f"В «{data.name}» отсутствуют столбцы: " + ", ".join(map(repr, missing)))


def check_target(data: Dataset, name: str):
    check_columns(data, [name])
    target = data.frame[name]
    missing, classes = int(target.isna().sum()), target.nunique()
    if missing or classes != 2:
        raise ExecutionError(
            f"В «{data.name}», столбец {name!r}: классов {classes}, пропусков {missing}. "
            "Для бинарной классификации нужны два класса и заполненная цель в каждой строке."
        )
    return target


def transform(data: Dataset, kind: str, config: dict) -> Dataset:
    if kind == "select_target":
        target = config["target"]
        check_target(data, target)
        if target in data.one_hot:
            raise ExecutionError(f"Цель {target!r} включена в One-hot encoding. Уберите её из списка признаков для кодирования.")
        return replace(data, target=target)
    if kind == "one_hot":
        columns = parse_columns(config["columns"])
        check_columns(data, columns)
        if data.target in columns:
            raise ExecutionError(f"Цель {data.target!r} нельзя кодировать как признак. Уберите её из списка One-hot encoding.")
        return replace(data, one_hot=tuple(dict.fromkeys((*data.one_hot, *columns))))
    if kind == "select_columns":
        columns = parse_columns(config["columns"])
        check_columns(data, columns)
        if not columns:
            return data
        if config.get("mode") == "Оставить все, кроме указанных":
            frame = data.frame.drop(columns=columns)
        else:
            frame = data.frame[columns]
        return replace(data, frame=frame, target=data.target if data.target in frame else None,
                       one_hot=tuple(name for name in data.one_hot if name in frame))
    frame = data.frame.copy()
    if kind == "deduplicate":
        columns = parse_columns(config["columns"])
        check_columns(data, columns)
        frame = frame.drop_duplicates(subset=columns or None, keep="first" if config["keep"] == "Первую" else "last")
    else:
        name = config["column"]
        check_columns(data, [name])
        column = frame[name]
        if kind == "outliers":
            numeric = pd.to_numeric(column, errors="coerce")
            lo, hi = config["minimum"], config["maximum"]
            if config["mode"] == "Удалить строки":
                frame = frame[numeric.isna() | numeric.between(lo, hi)]
            else:
                frame[name] = numeric.clip(lo, hi).where(numeric.notna(), column)
        elif kind == "cast":
            try:
                frame[name] = convert(column, config["type"], config.get("category_order", ""))
            except ExecutionError as error:
                raise ExecutionError(f"В «{data.name}», столбец {name!r}: {error}") from error
        elif kind == "missing":
            if config["mode"] == "Удалить строки":
                frame = frame[column.notna() & (column != "")]
            else:
                fill = config["fill"]
                if pd.api.types.is_bool_dtype(column):
                    fill = convert(pd.Series([fill]), "Логический").iloc[0]
                elif pd.api.types.is_numeric_dtype(column):
                    try:
                        fill = pd.to_numeric(fill)
                    except (ValueError, TypeError) as error:
                        raise ExecutionError(f"В «{data.name}» для числового столбца {name!r} нужно числовое значение заполнения.") from error
                if isinstance(column.dtype, pd.CategoricalDtype):
                    if fill not in column.cat.categories and column.cat.ordered:
                        raise ExecutionError(f"В «{data.name}» значение заполнения для {name!r} отсутствует в порядке категорий.")
                    if fill not in column.cat.categories:
                        column = column.cat.add_categories([fill])
                    frame[name] = column.fillna(fill)
                else:
                    frame[name] = column.replace("", pd.NA).fillna(fill)
    return replace(data, frame=frame)


def convert(column: pd.Series, kind: str, order: str = ""):
    if kind in {NOMINAL, ORDINAL}:
        labels = column.astype("string").str.strip()
        if kind == NOMINAL:
            return labels.astype("category").cat.as_unordered()
        levels = category_levels(order)
        unknown = labels[labels.notna() & ~labels.isin(levels)].unique()
        if len(unknown):
            raise ExecutionError(f"В заданном порядке отсутствует {len(unknown)} разных значений из данных. "
                                 "Сверьте список категорий с содержимым столбца.")
        return labels.astype(pd.CategoricalDtype(categories=levels, ordered=True))
    if kind == "Текст":
        return column.astype("string")
    if kind == "Число":
        return pd.to_numeric(column, errors="coerce")
    return column.astype("string").str.strip().str.lower().map({
        "true": True, "1": True, "да": True, "false": False, "0": False, "нет": False,
    }).astype("boolean")
