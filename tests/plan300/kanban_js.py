"""Round-trip the actual Kanban client through a Nova js! literal."""
from pathlib import Path
import argparse
import subprocess

parser = argparse.ArgumentParser()
parser.add_argument("stage", type=Path)
parser.add_argument("--nova", default="nova")
args = parser.parse_args()
stage = args.stage.resolve()
stage.mkdir(parents=True, exist_ok=False)
(stage / "src").mkdir()
(stage / "nova.toml").write_text(
    '[package]\nname = "realjs"\nversion = "0.1.0"\n[lib]\nsrc = "src"\n',
    encoding="utf-8",
)
app = Path(__file__).resolve().parents[2] / "examples/kanban/app.mjs"
body = "".join("    " + line for line in app.read_text(encoding="utf-8").splitlines(True))
if not body.endswith("\n"):
    raise ValueError("A non-empty literal needs a final newline")
source = "module realjs\nfn script() -> str => js! {\n" + body + "}\nfn main() Io -> () => print(script())\n"
for newline, label in [("\n", "lf"), ("\r\n", "crlf")]:
    (stage / "src/realjs.nv").write_bytes(source.replace("\n", newline).encode())
    subprocess.run([args.nova, "check", "src/realjs.nv"], cwd=stage, check=True, timeout=20)
    subprocess.run([args.nova, "build", "--toolchain", "clang", "src/realjs.nv",
                    "-o", label], cwd=stage, check=True, timeout=90)
    raw = subprocess.check_output([stage / label], cwd=stage, timeout=10)
    if raw != body.encode():
        raise AssertionError(f"{label}: JS text changed")
    (stage / f"{label}.mjs").write_bytes(raw)
    print(label, len(raw), "bytes OK")
