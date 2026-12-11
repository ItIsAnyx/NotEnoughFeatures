from pydantic import Field

from ..domain import ContractModel, Port
from ._capabilities import BINARY_DATASET, BINARY_PROBABILITIES
from .core import BlockSpec, block_spec


class FitConfig(ContractModel):
    repetitions: int = Field(default=1, ge=1, le=20, strict=True)
    seed: int | None = Field(default=None, ge=0, le=2**32 - 1, strict=True)


class PredictConfig(ContractModel):
    threshold: float = Field(default=0.5, ge=0, le=1, strict=True, allow_inf_nan=False)


class TrainPredictConfig(FitConfig, PredictConfig):
    pass


def training_inputs() -> dict[str, Port]:
    return {
        "folds": Port(type="FoldCollection", cardinality="collection", requires=BINARY_DATASET),
        "estimators": Port(type="ClassifierDefinition", cardinality="collection", requires=BINARY_PROBABILITIES),
    }


def predictions() -> Port:
    return Port(type="Predictions", cardinality="collection", capabilities=BINARY_PROBABILITIES)


def train_predict() -> BlockSpec:
    return block_spec(
        "nef.training.train_predict",
        "Train and Predict",
        "Declares predictions for folds and model alternatives.",
        "training", TrainPredictConfig,
        inputs=training_inputs(), outputs={"predictions": predictions()},
    )


def fit() -> BlockSpec:
    return block_spec(
        "nef.training.fit", "Fit", "Declares trained classifiers paired with their held-out folds.",
        "training", FitConfig, inputs=training_inputs(),
        outputs={"trained": Port(type="TrainedClassifier", cardinality="collection", capabilities=BINARY_PROBABILITIES)},
    )


def predict() -> BlockSpec:
    return block_spec(
        "nef.training.predict", "Predict", "Declares predictions on the held-out folds associated with fitted models.",
        "training", PredictConfig,
        inputs={"trained": Port(type="TrainedClassifier", cardinality="collection", requires=BINARY_PROBABILITIES)},
        outputs={"predictions": predictions()},
    )


class RegistryGroup:
    block_factories = (train_predict, fit, predict)
