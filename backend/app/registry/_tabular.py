from ..domain import Port
from ._capabilities import TABULAR


def dataset_input() -> Port:
    return Port(type="TabularDataset", cardinality="collection", requires=TABULAR)


def forward_datasets(ports: list[Port], *, drop: tuple[str, ...] = ()) -> dict[str, Port]:
    datasets = [port for port in ports if port.type == "TabularDataset"]
    capabilities = dict(TABULAR)
    if datasets:
        capabilities.update({
            key: value for key, value in datasets[0].capabilities.items()
            if key not in drop and all(port.capabilities.get(key) == value for port in datasets)
        })
    return {"dataset": Port(type="TabularDataset", cardinality="collection",
                            required=any(port.required for port in datasets), capabilities=capabilities)}
