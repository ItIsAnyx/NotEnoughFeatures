from urllib.parse import urlsplit
from uuid import UUID

import jwt


class SupabaseAuth:
    """Verify user access tokens using public project signing keys."""

    def __init__(self, project_url: str):
        origin = urlsplit(project_url.rstrip("/"))
        if origin.scheme != "https" or not origin.hostname or origin.username or origin.password or (
            origin.path or origin.query or origin.fragment
        ):
            raise ValueError("NEF_SUPABASE_URL must be the HTTPS origin of the Supabase project")
        self.issuer = origin.geturl() + "/auth/v1"
        self.keys = jwt.PyJWKClient(self.issuer + "/.well-known/jwks.json", timeout=5, lifespan=300)

    def owner(self, token: str) -> UUID:
        algorithms = ["ES256", "RS256"]
        if jwt.get_unverified_header(token).get("alg") not in algorithms:
            raise jwt.InvalidAlgorithmError("The project must use an asymmetric JWT signing key")
        key = self.keys.get_signing_key_from_jwt(token)
        claims = jwt.decode(token, key.key, algorithms=algorithms, audience="authenticated",
                            issuer=self.issuer, options={"require": ["exp", "iss", "aud", "sub", "role"]})
        if claims["role"] != "authenticated":
            raise jwt.InvalidTokenError("A Supabase user session is required")
        return UUID(claims["sub"])
