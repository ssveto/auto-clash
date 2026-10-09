"""NFS III asset converter CLI (Phase 0 skeleton).

Output must match docs/CONTENT_FORMAT.md. Each Phase 3 format gets its own subcommand.
No conversion logic yet; the stubs exist so the CLI shape is locked early.
"""
from __future__ import annotations

import argparse

_SUBCOMMANDS = (
    ("unpack", "Unpack .VIV archives and decompress .QFS (RefPack)"),
    ("car", "Convert an .FCE car mesh to .glb + car.json"),
    ("track", "Convert .FRD track geometry to .glb"),
    ("collision", "Build track_collision.glb from the road surface or .COL"),
    ("meta", "Derive spawn points, checkpoints and the AI path"),
)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="nfsconv",
        description="Convert NFS III assets to the CONTENT_FORMAT.md layout.",
    )
    sub = parser.add_subparsers(dest="command", required=True)
    for name, help_text in _SUBCOMMANDS:
        cmd = sub.add_parser(name, help=help_text)
        cmd.add_argument("input", nargs="?", help="input path")
        cmd.add_argument("--out", help="output directory")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    print(f"nfsconv: '{args.command}' is not implemented yet (Phase 3).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
