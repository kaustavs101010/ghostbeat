"""One error type with plain language messages, so callers can show it as is."""


class GhostbeatError(ValueError):
    """Raised for bad input (unreadable file, too short, no usable channel)."""
