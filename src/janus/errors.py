"""Janus error types.

Every error that is expected to reach the user is a JanusError. The CLI catches
these and prints the message without a traceback; anything else is a bug and
gets the traceback.
"""

from __future__ import annotations


class JanusError(Exception):
    """Base class for errors we expect and can explain to the user."""


class ConfigError(JanusError):
    """The client YAML is missing, malformed, or fails validation."""


class DatabaseError(JanusError):
    """A database operation failed or was refused."""


class ImmutabilityError(DatabaseError):
    """An attempt was made to modify write-once evidence."""


class CanaryError(JanusError):
    """The canary panel guard refused an operation."""


class FetchError(JanusError):
    """A URL could not be fetched, or was refused by the safety checks."""


class GenerationError(JanusError):
    """Prompt panel generation failed or produced unusable output."""


class ProviderError(JanusError):
    """A model provider call failed."""
