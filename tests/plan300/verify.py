"""Compare independent plan 300 combinations with a fixed SSR and JS result."""
import argparse
from pathlib import Path
import shutil
import subprocess

HERE = Path(__file__).resolve().parent
UI = HERE.parents[1]


def read(name):
    return (HERE / name).read_text(encoding="utf-8")


def source(features):
    common = read("components.nv.in")
    if "511" in features:
        common = common.replace("type View {", "#from_items\ntype View {")
        app = read("app.nv.in")
        if "names" not in features:
            for component in ("Column", "Row", "Text", "Button"):
                app = app.replace(component, "Make" + component)
        if "512" not in features:
            app = app.replace("Column {", "Column() {").replace("Row {", "Row() {")
    else:
        app = read("explicit.nv.in")
        if "512" in features:
            app = app.replace("MakeColumn() {", "MakeColumn {").replace("MakeRow() {", "MakeRow {")
    if "names" in features:
        common = common.replace("Make", "")
        app = app.replace("Make", "")
    script = ""
    if "513" in features:
        script = 'fn script() -> str => js! {\n' + read("save.js") + '}\n'
    main = """fn main() {
    ro app = App()
    for node in app.nodes { println(widgets.render(node)) }
}"""
    if script:
        main = main[:-1] + '    println(script())\n}'
    return "\n".join((common, app, script, main)) + "\n"


def verify(stage, features, nova):
    package = stage / "examples/kanban_min"
    path = package / "src/kanban_min.nv"
    path.write_text(source(features), encoding="utf-8")
    with (package / "build.log").open("wb") as log:
        for args in (["check", "src/kanban_min.nv"],
                     ["build", "--toolchain", "clang", "src/kanban_min.nv", "-o", "board"]):
            result = subprocess.run([nova, *args], cwd=package, stdout=log, stderr=subprocess.STDOUT,
                                    timeout=20 if args[0] == 'check' else 120)
            if result.returncode:
                raise RuntimeError(f"{args[0]} failed, see {log.name}")
    out = subprocess.check_output([package / "board"], cwd=package, timeout=10)
    expected = read("expected.html")
    if "513" in features:
        expected += read("save.js") + "\n"
    if out != expected.encode():
        raise AssertionError(f"unexpected output: {out!r}")
    page = read("expected.html") + "<script>\n" + (
        out[len(read("expected.html").encode()):].decode() if "513" in features else read("save.js")
    ) + "</script>"
    (stage / "result.html").write_text(page, encoding="utf-8")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("stage", type=Path, help="new scratch directory")
    parser.add_argument("features", nargs="*", help="511 512 513 names")
    parser.add_argument("--nova", default="nova")
    args = parser.parse_args()
    stage = args.stage.resolve()
    features = set(args.features)
    if features - {"511", "512", "513", "names"}:
        parser.error("unknown feature")
    stage.mkdir(parents=True, exist_ok=False)
    subprocess.run(["git", "init", "-q", str(stage)], check=True)
    (stage / "src").mkdir()
    shutil.copy(UI / "nova.toml", stage)
    shutil.copy(UI / "src/ui.nv", stage / "src")
    package = stage / "examples/kanban_min"
    (package / "src").mkdir(parents=True)
    for name in ("nova.toml", "nova.lock.toml"):
        shutil.copy(UI / "examples/kanban_min" / name, package)
    verify(stage, features, args.nova)
    print("OK", sorted(features), stage / "result.html")


if __name__ == "__main__":
    main()
