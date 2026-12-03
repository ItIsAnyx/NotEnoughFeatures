import logging
from importlib import import_module
from pathlib import Path

from .core import BlockRegistry

logger = logging.getLogger(__name__)

# Keep the existing catalog order. Newly discovered groups follow by name.
GROUP_ORDER = ("datasets", "splits", "models", "training", "metrics", "results")


def builtin_registry() -> BlockRegistry:
    registry = BlockRegistry()
    group_names = {
        path.stem
        for path in Path(__file__).parent.glob("*.py")
        if not path.stem.startswith("_") and path.stem not in {"core", "loader"}
    }
    ordered_names = [name for name in GROUP_ORDER if name in group_names]
    ordered_names.extend(sorted(group_names.difference(GROUP_ORDER)))

    for name in ordered_names:
        try:
            module = import_module(f".{name}", package=__package__)
            factories = tuple(module.RegistryGroup.block_factories)
        except Exception:
            logger.exception("Skipping block group %s", name)
            continue

        for index, factory in enumerate(factories, start=1):
            try:
                registry.add(factory())
            except Exception:
                factory_name = getattr(factory, "__name__", f"#{index}")
                logger.exception("Skipping block %s in group %s", factory_name, name)

    return registry
