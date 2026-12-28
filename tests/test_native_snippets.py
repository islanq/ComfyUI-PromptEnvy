from unittest import TestCase
from unittest.mock import patch
import subprocess

from test_node import package
from promptenvy.scripting import native_snippets as native
from promptenvy.prompts.engine import resolve


class NativeSnippets(TestCase):
    def setUp(self):
        with self.assertLogs(level="WARNING"):
            approved = native.load(native.APPROVALS.with_name("dangerous_python.example.txt"))
        mode = patch.object(native, "APPROVED", approved)
        mode.start()
        self.addCleanup(mode.stop)

    def test_expression_and_block(self):
        text = "{python.eval(2 + 3)} / ```python\nimport math\nradius = 3\nround(math.pi * radius ** 2, 2)\n```"
        self.assertEqual(resolve(text, 1, {}), "5 / 28.27")
        self.assertEqual(resolve('{python.eval("2 + 3")}', 1, {}), "5")
        self.assertEqual(resolve("```2 + 3```", 1, {}), "5")
        self.assertEqual(package.PromptEnvy().generate(text, "", 1, False, True)[0], text)

    def test_errors(self):
        with self.assertLogs(level="ERROR") as logs:
            self.assertEqual(resolve("a{python.eval(1 / 0)}b```1 / 0```c", 1, {}), "abc")
        self.assertIn("ZeroDivisionError", logs.output[0])
        with patch.object(native.subprocess, "run", side_effect=subprocess.TimeoutExpired("worker", 3)):
            with self.assertLogs(level="ERROR"):
                self.assertEqual(resolve("before ```2 + 3``` after", 1, {}), "before  after")

    @patch.object(native.subprocess, "run")
    def test_no_worker(self, run):
        text = "{python.eval(2 + 3)}"
        with patch.object(native, "APPROVED", {}):
            self.assertEqual(resolve(text, 1, {}), text)
        with self.assertLogs(level="WARNING"):
            self.assertEqual(resolve("{python.eval(2 + 4)}", 1, {}), "")
        self.assertEqual(resolve("# " + text + "\n{1::yes|0::" + text + "}", 1, {}), "yes")
        run.assert_not_called()

    def test_literal_result(self):
        source = 'result = "__missing__ | {round(1.25)}"'
        with patch.object(native, "APPROVED", {source: source}):
            self.assertEqual(resolve("{1::```" + source + "```|0::other}", 1, {}), "__missing__ | {round(1.25)}")
