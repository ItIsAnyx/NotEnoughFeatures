from fastapi import Request

from ..registry import BlockRegistry


def get_registry(request: Request) -> BlockRegistry:
    return request.app.state.registry
