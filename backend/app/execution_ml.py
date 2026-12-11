from collections import defaultdict
from dataclasses import dataclass
from hashlib import sha256

import numpy as np
import pandas as pd
from sklearn import metrics
from sklearn.cluster import KMeans
from sklearn.compose import ColumnTransformer
from sklearn.datasets import load_diabetes, load_iris
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression, Ridge
from sklearn.model_selection import StratifiedKFold, train_test_split
from sklearn.neighbors import KNeighborsClassifier
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

from .execution_data import Dataset, check_target
from .execution_diagnostics import ExecutionError

FeatureMatrix = np.ndarray | pd.DataFrame


@dataclass(frozen=True)
class Folds:
    data: Dataset
    label: str
    x: FeatureMatrix
    y: np.ndarray
    splits: list


@dataclass(frozen=True)
class Model:
    label: str
    kind: str
    config: dict


@dataclass(frozen=True)
class Fitted:
    estimator: object
    group: tuple
    labels: tuple[str, str, str]
    x: FeatureMatrix
    y: np.ndarray
    seed: int


@dataclass(frozen=True)
class Predictions:
    run: Fitted
    labels: np.ndarray
    probabilities: np.ndarray


def seed_for(explicit: int | None, *coordinates) -> int:
    if explicit is not None:
        return explicit
    return int.from_bytes(sha256(repr(coordinates).encode()).digest()[:4], "big")


def split_dataset(data: Dataset, kind: str, config: dict, label: str, node_id, index: int) -> Folds:
    if not data.target:
        raise ExecutionError(f"Для «{data.name}» требуется блок «Выбор цели».")
    target = check_target(data, data.target)
    classes = target.cat.remove_unused_categories().cat.categories if getattr(target.dtype, "ordered", False) else sorted(target.unique())
    y = (target == classes[1]).to_numpy(dtype=int)
    smallest = int(np.bincount(y).min())
    required = config["n_splits"] if kind == "stratified_kfold" else 2
    if smallest < required:
        raise ExecutionError(f"В «{data.name}» строк в меньшем классе: {smallest}. Для выбранного разбиения нужно хотя бы {required}.")
    x = prepare_features(data)
    shuffle = config["shuffle"]
    seed = seed_for(config["seed"], node_id, index) if shuffle else None
    try:
        if kind == "stratified_kfold":
            splits = list(StratifiedKFold(config["n_splits"], shuffle=shuffle, random_state=seed).split(x, y))
        else:
            splits = [train_test_split(np.arange(len(y)), test_size=config["test_size"], shuffle=shuffle,
                                       random_state=seed, stratify=y if shuffle else None)]
    except ValueError as error:
        raise ExecutionError(f"Не удалось разбить «{data.name}»: {error}") from error
    if any(len(np.unique(y[train])) != 2 or len(np.unique(y[test])) != 2 for train, test in splits):
        raise ExecutionError(f"После разбиения «{data.name}» в обучающей и контрольной выборках нужны оба класса. "
                             "Проверьте размер выборки и настройку перемешивания.")
    return Folds(data, label, x, y, splits)


def prepare_features(data: Dataset) -> FeatureMatrix:
    if data.target in data.one_hot:
        raise ExecutionError(f"Цель {data.target!r} включена в One-hot encoding. Уберите её из списка признаков.")
    features = data.frame.drop(columns=data.target)
    if not data.one_hot:
        return numeric_features(features, data.name)
    numeric = features.drop(columns=list(data.one_hot))
    values = numeric_features(numeric, data.name) if len(numeric.columns) else None
    labels = features[list(data.one_hot)].astype("string")
    result = pd.DataFrame(labels.to_numpy(dtype=object, na_value=np.nan), columns=labels.columns, dtype=object)
    if values is not None:
        for index, name in enumerate(numeric.columns):
            result[name] = values[:, index]
    return result


def numeric_features(features: pd.DataFrame, name: str) -> np.ndarray:
    if not len(features.columns):
        raise ExecutionError(f"В «{name}» нет признаков. Оставьте хотя бы один столбец помимо цели.")
    categories = features.select_dtypes(include="category").columns
    if len(categories):
        raise ExecutionError(f"В «{name}» категориальные признаки: {', '.join(map(repr, categories[:8]))}. "
                             "Отметьте эти столбцы в блоке One-hot encoding перед разбиением.")
    try:
        values = features.to_numpy(dtype=float, na_value=np.nan)
    except (ValueError, TypeError) as error:
        invalid = []
        for column, series in features.items():
            try:
                series.to_numpy(dtype=float, na_value=np.nan)
            except (ValueError, TypeError):
                invalid.append(f"{column!r} ({series.dtype})")
                if len(invalid) == 8:
                    break
        columns = ", ".join(invalid) or "см. типы столбцов в журнале"
        raise ExecutionError(f"В «{name}» есть нечисловые признаки: {columns}. "
                             "Для категорий используйте One-hot encoding, для чисел проверьте тип и разделитель дробной части.") from error
    if not np.isfinite(values).all():
        invalid = [f"{column!r} — пропусков {int(np.isnan(values[:, i]).sum())}, "
                   f"бесконечных значений {int(np.isinf(values[:, i]).sum())}"
                   for i, column in enumerate(features.columns) if not np.isfinite(values[:, i]).all()]
        raise ExecutionError(f"В «{name}» есть пропуски или бесконечные значения. "
                             "Используйте предобработку для указанных столбцов.\n" + "\n".join(invalid[:8]))
    return values


def fit(folds: Folds, model: Model, group: tuple, index: int, seed: int) -> Fitted:
    config = model.config
    if model.kind == "logistic_regression":
        estimator = LogisticRegression(C=config["c"], max_iter=config["max_iter"], random_state=seed)
    elif model.kind == "random_forest":
        estimator = RandomForestClassifier(n_estimators=config["n_estimators"], max_depth=config["max_depth"],
                                           random_state=seed, n_jobs=1)
    else:
        estimator = KNeighborsClassifier(n_neighbors=config["n_neighbors"])
    train, test = folds.splits[index]
    scale = model.kind != "random_forest"
    if isinstance(folds.x, pd.DataFrame):
        columns = list(folds.data.one_hot)
        numeric = [name for name in folds.x.columns if name not in columns]
        preprocessing = ColumnTransformer([
            ("categories", OneHotEncoder(handle_unknown="ignore"), columns),
            ("numeric", StandardScaler() if scale else "passthrough", numeric),
        ])
        estimator = make_pipeline(preprocessing, estimator)
        x_train, x_test = folds.x.iloc[train], folds.x.iloc[test]
    else:
        if scale:
            estimator = make_pipeline(StandardScaler(), estimator)
        x_train, x_test = folds.x[train], folds.x[test]
    estimator.fit(x_train, folds.y[train])
    return Fitted(estimator, group, (folds.data.name, model.label, folds.label), x_test, folds.y[test], seed)


def predict(fitted: Fitted, threshold: float) -> Predictions:
    probabilities = fitted.estimator.predict_proba(fitted.x)[:, 1]
    return Predictions(fitted, (probabilities >= threshold).astype(int), probabilities)


def classification(items: list[Predictions], selected: list[str]):
    groups = defaultdict(list)
    for prediction in items:
        groups[prediction.run.group].append(prediction)
    result = []
    for group in groups.values():
        values = defaultdict(list)
        matrix = np.zeros(4, dtype=int)
        for item in group:
            y, p = item.run.y, item.labels
            functions = {
                "Accuracy": lambda: metrics.accuracy_score(y, p),
                "Precision": lambda: metrics.precision_score(y, p, zero_division=0),
                "Recall": lambda: metrics.recall_score(y, p, zero_division=0),
                "F1": lambda: metrics.f1_score(y, p, zero_division=0),
                "ROC-AUC": lambda: metrics.roc_auc_score(y, item.probabilities),
            }
            for name in selected:
                values[name].append(float(functions[name]()))
            matrix += metrics.confusion_matrix(y, p, labels=[0, 1]).ravel()
        dataset, model, split = group[0].run.labels
        result.append({"dataset": dataset, "model": model, "split": split, "count": len(group),
                       "values": {key: float(np.mean(value)) for key, value in values.items()},
                       "matrix": matrix.tolist()})
    return result


def regression_sample():
    x, y = load_diabetes(return_X_y=True)
    x_train, x_test, y_train, y_test = train_test_split(x, y, test_size=0.25, random_state=0)
    return ("Diabetes", "Ridge", y_test, Ridge().fit(x_train, y_train).predict(x_test))


def clustering_sample():
    x = load_iris().data
    x = StandardScaler().fit_transform(x)
    return ("Iris", "K-means", x, KMeans(n_clusters=3, random_state=0, n_init=10).fit_predict(x))


def other_metrics(items: list, kind: str, selected: list[str]):
    results = []
    for dataset, model, x, y in items:
        if kind == "regression":
            functions = {
                "MAE": metrics.mean_absolute_error, "MSE": metrics.mean_squared_error,
                "RMSE": metrics.root_mean_squared_error, "R²": metrics.r2_score,
                "MAPE": metrics.mean_absolute_percentage_error,
            }
        else:
            functions = {
                "Silhouette": metrics.silhouette_score, "Davies–Bouldin": metrics.davies_bouldin_score,
                "Calinski–Harabasz": metrics.calinski_harabasz_score,
            }
        split = "Контрольная выборка" if kind == "regression" else "Весь набор"
        results.append({"dataset": dataset, "model": model, "split": split, "count": 1,
                        "values": {key: float(functions[key](x, y)) for key in selected}})
    return results
