"""Build the experimental version of the same board in a fresh staging directory."""
from pathlib import Path
import sys

here = Path(__file__).resolve().parent
stage = Path(sys.argv[1]).resolve(strict=True)
server = stage / "src/board.nv"
source = server.read_text(encoding="utf-8")
if source != (here / "board.nv").read_text(encoding="utf-8") or server.samefile(here / "board.nv"):
    raise SystemExit("Expected an unchanged staged copy of board.nv")
start = source.index("fn html(")
end = source.index("fn main()", start)
client = (here / "app.mjs").read_text(encoding="utf-8")
if not client.endswith("\n"):
    raise SystemExit("The client module must have a final newline")
body = "".join("    " + line for line in client.splitlines(True))
literal = "fn client_module() -> str => js! {\n" + body + "}\n"
views = (here / "plan300.nv.in").read_text(encoding="utf-8")
source = source[:start] + views + "\n" + literal + "\n" + source[end:]
line = "body = file(asset)"
if source.count(line) != 1 or source.count("18972") != 2:
    raise SystemExit("Update the staging rules for the changed server")
source = source.replace(line, 'body = if asset == "app.mjs" { client_module() } else { file(asset) }')
server.write_bytes(source.replace("18972", "18974").encode())
