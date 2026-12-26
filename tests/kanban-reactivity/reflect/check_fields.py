"""Build the cross-package D525 consumer and pin every negative to its line."""

import argparse
from pathlib import Path
import re
import shutil
import subprocess
import tempfile


FIXTURES = Path(__file__).with_name("fields")


def invoke(root, *args):
    return subprocess.run(
        args, cwd=root, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        text=True, encoding="utf-8", errors="replace", timeout=300,
    )


def check(nova, toolchain):
    with tempfile.TemporaryDirectory(prefix="fields-") as tmp:
        work = Path(tmp)
        # Nova resolves sibling path dependencies within a repository boundary.
        subprocess.run(["git", "init", "--quiet", str(work)], check=True)
        # Both modules must resolve the same nominal owner through real imports.
        shutil.copytree(FIXTURES, work / "packages")
        demo = work / "packages" / "demo"
        binary = work / "demo.exe"
        flags = ["--toolchain", toolchain] if toolchain else []
        result = invoke(demo, nova, "build", *flags, "src/demo.nv", "-o", binary)
        if result.returncode:
            fail("build", result)
        result = invoke(demo, binary)
        expected = (FIXTURES / "expected.txt").read_text(encoding="utf-8")
        if result.returncode or result.stdout != expected:
            fail(f"consumer expected {expected!r}", result)
        print("PASS cross-package construction, metadata and field identity")

        for case in sorted((FIXTURES / "negative").glob("*.nv")):
            text = case.read_text(encoding="utf-8")
            [(line, code)] = [
                (i + 1, match[1]) for i, row in enumerate(text.splitlines(), 1)
                if (match := re.fullmatch(r"\s*// nova:expect (E\w+) -- .+", row))
            ]
            shutil.copyfile(case, demo / "src" / "demo.nv")
            result = invoke(demo, nova, "check", "src/demo.nv")
            diagnostics = re.findall(
                r"demo\.nv:(\d+):\d+: error: \[(E\w+)\]",
                result.stdout + result.stderr,
            )
            if result.returncode != 1 or diagnostics != [(str(line), code)]:
                fail(f"{case.name} expected {line} {code}", result)
            print(f"PASS {case.name} line {line} {code}")


def fail(context, result):
    raise SystemExit(
        f"{context} (exit {result.returncode})\n{result.stdout}\n{result.stderr}"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--nova", default="nova")
    parser.add_argument("--toolchain")
    options = parser.parse_args()
    compiler = shutil.which(options.nova)
    if not compiler:
        parser.error(f"Cannot find {options.nova}")
    check(str(Path(compiler).resolve()), options.toolchain)
