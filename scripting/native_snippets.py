"""Optional local testing. Only code read from the server's approval file can run."""
import ast
import json
import logging
from pathlib import Path
import re
import subprocess
import sys
import textwrap

APPROVALS = Path(__file__).parents[1] / "user" / "dangerous_python.txt"
PATTERN = r"```[\s\S]*?```|\{python\.eval\([^\n]*?\)[ \t]*\}"


def normalize(source):
    return textwrap.dedent(source.replace("\r\n", "\n")).strip()


def load(path):
    try:
        with path.open(encoding="utf-8-sig") as stream:
            content = stream.read(65537)
        if len(content) > 65536:
            raise ValueError("Approval file exceeds 65536 characters")
        sections = re.split(r"(?m)^# %%[ \t]*$", content)[1:]
        approved = {normalize(s): normalize(s) for s in sections if s.strip()}
        if not approved:
            raise ValueError("Expected a # %% line before each approved snippet")
        logging.warning("[EnvyPrompt] Dangerous Python mode enabled for %d local snippets", len(approved))
        return approved
    except FileNotFoundError:
        return {}
    except (OSError, ValueError) as exc:
        logging.error("[EnvyPrompt] Dangerous Python disabled: %s", exc)
        return {}


def source_of(token):
    if token.startswith("```"):
        return normalize(re.sub(r"^(?:python|py)[ \t]*\r?\n", "", token[3:-3], flags=re.I))
    expression = token[len("{python.eval("):token.rfind(")")].strip()
    if expression.startswith(('"', "'")):
        try:
            quoted = ast.literal_eval(expression)
            if isinstance(quoted, str):
                return normalize(quoted)
        except (ValueError, SyntaxError, RecursionError):
            pass
    return expression


class Session:
    def __init__(self):
        self.remaining = 4

    def render(self, token):
        if not APPROVED:
            return token
        source = APPROVED.get(source_of(token))
        if source is None:
            logging.warning("[EnvyPrompt] Python snippet skipped: missing local approval")
            return ""
        if self.remaining <= 0:
            logging.warning("[EnvyPrompt] Python snippet limit reached")
            return ""
        self.remaining -= 1
        try:
            result = subprocess.run([sys.executable, "-I", "-S", __file__],
                                    input=source.encode(), capture_output=True, timeout=3, check=True)
            ok, value = json.loads(result.stdout)
            if ok:
                return value
            logging.error("[EnvyPrompt] Python snippet failed: %s", value)
        except (OSError, subprocess.SubprocessError, ValueError, TypeError) as exc:
            logging.error("[EnvyPrompt] Python worker failed: %s", exc)
        return ""


def worker():
    import contextlib
    import os
    try:
        tree = ast.parse(sys.stdin.buffer.read().decode(), filename="<approved snippet>")
        namespace = {}
        last = tree.body.pop() if tree.body and isinstance(tree.body[-1], ast.Expr) else None
        with open(os.devnull, "w") as sink, contextlib.redirect_stdout(sink), contextlib.redirect_stderr(sink):
            exec(compile(tree, "<approved snippet>", "exec"), namespace)
            value = eval(compile(ast.Expression(last.value), "<approved snippet>", "eval"), namespace) if last else namespace.get("result", "")
            output = str(value)
            if len(output) > 65536:
                raise ValueError("Python result exceeds prompt length limit")
        reply = True, output
    except BaseException as exc:
        reply = False, f"{type(exc).__name__}: {str(exc)[:512]}"
    print(json.dumps(reply))


if __name__ == "__main__":
    worker()
else:
    APPROVED = load(APPROVALS)
