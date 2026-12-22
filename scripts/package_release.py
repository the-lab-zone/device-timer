"""Build and verify the manual-install archive without executing integration code."""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import re
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ARCHIVE = "device_timer.zip"
CHECKSUM = f"{ARCHIVE}.sha256"
INTEGRATION = Path("custom_components/device_timer")
REQUIRED = {
    INTEGRATION / "manifest.json",
    INTEGRATION / "__init__.py",
    INTEGRATION / "config_flow.py",
    INTEGRATION / "history.py",
    INTEGRATION / "icons.json",
    INTEGRATION / "brand/icon.png",
    INTEGRATION / "brand/icon@2x.png",
    INTEGRATION / "www/device-timer-card.js",
    INTEGRATION / "www/THIRD_PARTY_LICENSES.txt",
    Path("LICENSE"),
    Path("README.md"),
}
VERSION_PATTERN = re.compile(r"(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\Z")


def read_json(path: Path) -> dict:
    with path.open(encoding="utf-8") as handle:
        return json.load(handle)


def check_version(root: Path, tag: str | None = None) -> str:
    """Require matching stable SemVer across HA and the frontend."""
    manifest = read_json(root / INTEGRATION / "manifest.json")
    version = manifest.get("version")
    if manifest.get("domain") != "device_timer" or not isinstance(version, str) or not VERSION_PATTERN.fullmatch(version):
        raise ValueError("Invalid integration domain or stable SemVer version")
    package = read_json(root / "frontend/package.json")
    lock = read_json(root / "frontend/package-lock.json")
    if any(value != version for value in (package.get("version"), lock.get("version"), lock.get("packages", {}).get("", {}).get("version"))):
        raise ValueError("Integration manifest, frontend package, and lockfile versions must match")
    if tag is not None and tag != f"v{version}":
        raise ValueError(f"Release tag must be v{version}")
    return version


def distribution_files(root: Path) -> list[Path]:
    """Select only the integration, license and README; exclude bytecode caches."""
    integration_root = root / INTEGRATION
    if integration_root.is_symlink() or integration_root.parent.is_symlink():
        raise ValueError("Symlink in distribution root")
    files = {Path("LICENSE"), Path("README.md")}
    for path in integration_root.rglob("*"):
        rel = path.relative_to(root)
        if "__pycache__" in rel.parts or path.suffix in {".pyc", ".pyo"}:
            continue
        if any(part.startswith(".") for part in path.relative_to(integration_root).parts):
            raise ValueError(f"Unexpected hidden distribution path: {rel}")
        if path.is_symlink():
            raise ValueError(f"Symlink in distribution: {rel}")
        if path.is_file():
            files.add(rel)
    if not REQUIRED <= files:
        raise ValueError(f"Missing required files: {sorted(str(path) for path in REQUIRED - files)}")
    for path in files:
        full = root / path
        if full.is_symlink() or not full.is_file() or full.stat().st_size == 0:
            raise ValueError(f"Missing, empty, or symlinked distribution file: {path}")
    return sorted(files)


def package(root: Path, out: Path, tag: str | None = None) -> tuple[Path, Path]:
    """Create a reproducible archive and verify its exact contents and digest."""
    check_version(root, tag)
    files = distribution_files(root)
    # The operator plugin resolver selects the single root JS file. Require it
    # to be identical to the card shipped in the manual installation ZIP.
    plugins = list(root.glob("*.js"))
    plugin = root / "device-timer-card.js"
    if plugins != [plugin] or plugin.is_symlink() or not plugin.is_file():
        raise ValueError("Expected exactly one root JS distribution artifact")
    if plugin.read_bytes() != (root / INTEGRATION / "www/device-timer-card.js").read_bytes():
        raise ValueError("Operator plugin differs from the integration card")
    out.mkdir(parents=True, exist_ok=True)
    archive = out / ARCHIVE
    checksum = out / CHECKSUM
    with ZipFile(archive, "w", compression=ZIP_DEFLATED, compresslevel=9) as result:
        for path in files:
            info = ZipInfo(path.as_posix(), date_time=(1980, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            result.writestr(info, (root / path).read_bytes(), compress_type=ZIP_DEFLATED, compresslevel=9)
    with ZipFile(archive) as result:
        if result.testzip() is not None or result.namelist() != [path.as_posix() for path in files]:
            raise ValueError("Invalid archive contents or CRC")
        for path in files:
            if result.read(path.as_posix()) != (root / path).read_bytes():
                raise ValueError(f"Archive file differs from source: {path}")
    with archive.open("rb") as handle:
        digest = hashlib.file_digest(handle, "sha256").hexdigest()
    checksum.write_text(f"{digest}  {ARCHIVE}\n", encoding="ascii")
    return archive, checksum


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--out", type=Path, default=Path("dist"))
    parser.add_argument("--tag", help="Expected version tag, for example v0.1.0")
    parser.add_argument("--check-version", action="store_true", help="Check version metadata only")
    args = parser.parse_args()
    root = args.root.resolve()
    if args.check_version:
        print(check_version(root, args.tag))
    else:
        archive, checksum = package(root, args.out, args.tag)
        print(f"Built {archive} and {checksum}")


if __name__ == "__main__":
    main()
