from collections.abc import Callable, Iterable
from dataclasses import dataclass

from ..domain import BlockDefinition, ContractModel, Port
from ._runtime import EXECUTABLE_TYPES


class EmptyConfig(ContractModel):
    pass


@dataclass(frozen=True)
class BlockSpec:
    definition: BlockDefinition
    config_model: type[ContractModel]
    resolve_outputs: Callable[[ContractModel, dict[str, list[Port]]], dict[str, Port]] | None = None


def block_spec(
    block_type: str,
    name: str,
    description: str,
    category: str,
    config: type[ContractModel] = EmptyConfig,
    *,
    inputs: dict[str, Port] | None = None,
    outputs: dict[str, Port] | None = None,
    resolve_outputs: Callable[[ContractModel, dict[str, list[Port]]], dict[str, Port]] | None = None,
) -> BlockSpec:
    definition = BlockDefinition(
        type=block_type,
        name=name,
        description=description,
        category=category,
        configSchema=config.model_json_schema(),
        inputs=inputs or {},
        outputs=outputs or {},
        dynamicOutputs=resolve_outputs is not None,
        executionSupported=block_type in EXECUTABLE_TYPES,
    )
    return BlockSpec(definition, config, resolve_outputs)


class BlockRegistry:
    def __init__(self, specs: Iterable[BlockSpec] = ()):
        self._specs: dict[tuple[str, str], BlockSpec] = {}
        for spec in specs:
            self.add(spec)

    def add(self, spec: BlockSpec) -> None:
        key = (spec.definition.type, spec.definition.version)
        if key in self._specs:
            raise ValueError(f"Duplicate block definition: {key}")
        self._specs[key] = spec

    def get(self, block_type: str, version: str) -> BlockSpec | None:
        return self._specs.get((block_type, version))

    def definitions(self) -> list[BlockDefinition]:
        return [spec.definition.model_copy(deep=True) for spec in self._specs.values()]
