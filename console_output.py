"""Shared console formatting. Keep terminal escape codes out of API results."""
import os
import logging

PREFIX = "[EnvyPrompt]" if "NO_COLOR" in os.environ else "\033[38;5;141m[EnvyPrompt]\033[0m"


def announce(message):
    print(f"{PREFIX} {message}", flush=True)


def caution(message):
    color, reset = ("", "") if "NO_COLOR" in os.environ else ("\033[33m", "\033[0m")
    logging.warning("%s[EnvyPrompt] %s%s", color, message, reset)
