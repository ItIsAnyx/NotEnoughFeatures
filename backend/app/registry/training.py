from ..domain import Port
from ._capabilities import BINARY_DATASET, BINARY_PROBABILITIES
from .core import BlockSpec, block_spec


def train_predict() -> BlockSpec:
    return block_spec(
        "nef.training.train_predict",
        "Train and Predict",
        "Declares predictions for folds and model alternatives.",
        "training",
        inputs={
            "folds": Port(type="FoldCollection", requires=BINARY_DATASET),
            "estimators": Port(
                type="ClassifierDefinition", cardinality="collection", requires=BINARY_PROBABILITIES,
            ),
        },
        outputs={
            "predictions": Port(
                type="Predictions", cardinality="collection", capabilities=BINARY_PROBABILITIES,
            ),
        },
    )


class RegistryGroup:
    block_factories = (train_predict,)
