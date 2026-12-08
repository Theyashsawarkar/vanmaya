"""The stylesheet must parse whole: one unclosed brace silently swallows every rule after it."""
import pathlib
import re
import unittest

CSS = pathlib.Path(__file__).resolve().parent.parent / "assets" / "style.css"


class StylesheetIsWhole(unittest.TestCase):
    def test_braces_balance(self):
        text = re.sub(r"/\*.*?\*/", "", CSS.read_text(), flags=re.DOTALL)   # comments may hold anything
        depth = 0
        for line_no, line in enumerate(text.splitlines(), 1):
            for ch in line:
                depth += ch == "{"
                depth -= ch == "}"
                self.assertGreaterEqual(depth, 0, f"a closing brace with nothing open, line {line_no}")
        self.assertEqual(depth, 0, "a block is never closed: every rule after it is ignored")


if __name__ == "__main__":
    unittest.main()
