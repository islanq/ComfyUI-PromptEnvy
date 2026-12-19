"""Shared console formatting. Keep terminal escape codes out of API results."""
import os

PREFIX = "[EnvyPrompt]" if "NO_COLOR" in os.environ else "\033[38;5;141m[EnvyPrompt]\033[0m"


def announce(message):
    print(f"{PREFIX} {message}", flush=True)
