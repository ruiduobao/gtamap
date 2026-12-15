#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Shared path-safety, version-binding and temporary-file helpers."""
from __future__ import annotations

import contextlib
import errno
import json
import os
import re
import shutil
import tempfile

_VERSION_RE = re.compile(r"^v\d+\.\d+(?:\.\d+)?$")
_MANIFEST_DECL_RE = re.compile(r"(?:^|[\s|(])gtamap_(v\d+(?:\.\d+)*)_staging\b")


def norm(path) -> str:
    return os.path.abspath(os.path.expanduser(str(path)))


def is_within(parent, child) -> bool:
    """True when ``child`` is ``parent`` or below it (symlinks resolved)."""
    p = os.path.normcase(os.path.realpath(norm(parent)))
    c = os.path.normcase(os.path.realpath(norm(child)))
    try:
        return os.path.commonpath([p, c]) == p
    except ValueError:  # different drives on Windows
        return False


def ensure_not_within(parent, child, *, what: str) -> None:
    if is_within(parent, child):
        raise ValueError(
            f"Refusing to write {what} inside read-only input tree: "
            f"{norm(child)} is within {norm(parent)}"
        )


def _split_writable_spec(value):
    """Writable path entries may be ``path`` or ``(path, kind)`` with kind dir/file."""
    if isinstance(value, (tuple, list)) and len(value) == 2:
        return value[0], value[1]
    return value, None


def validate_paths(readonly_roots, writable_paths) -> None:
    """Validate explicit input/output/temp paths.

    ``readonly_roots`` may contain None entries (optional inputs); existing
    directories are required for read-only roots.  ``writable_paths`` maps a
    label to ``path`` or ``(path, kind)`` where kind is ``"dir"``, ``"file"``
    or None (either).  Existing paths must match their declared kind, and none
    may resolve inside any read-only root.
    """
    roots = []
    for item in readonly_roots:
        if not item:
            continue
        p = norm(item)
        if not os.path.isdir(p):
            raise NotADirectoryError(f"Read-only input directory does not exist: {p}")
        roots.append(p)
    for label, spec in writable_paths.items():
        raw_path, kind = _split_writable_spec(spec)
        if not raw_path:
            continue
        p = norm(raw_path)
        for r in roots:
            ensure_not_within(r, p, what=label)
        if os.path.exists(p):
            if kind == "dir" and not os.path.isdir(p):
                raise NotADirectoryError(f"{label} must be a directory path: {p}")
            if kind == "file" and not os.path.isfile(p):
                raise IsADirectoryError(f"{label} must be a file path: {p}")
            if kind not in (None, "dir", "file"):
                raise ValueError(f"Unknown writable path kind for {label}: {kind!r}")
            if kind is None and not (os.path.isfile(p) or os.path.isdir(p)):
                raise ValueError(f"{label} is not a regular file or directory: {p}")


def resolve_release_version(source_root, requested=None) -> str:
    """Bind the release label to the source tree declarations.

    Reads ``<source-root>/stats.json`` (required) and, when present,
    ``<source-root>/manifest.csv`` first-line ``gtamap_<version>_staging``
    declaration.  Both must agree; an explicit ``requested`` label must match
    exactly (no substring matching).
    """
    root = norm(source_root)
    stats_path = os.path.join(root, "stats.json")
    if not os.path.isfile(stats_path):
        raise FileNotFoundError(f"source stats.json not found: {stats_path}")
    with open(stats_path, encoding="utf-8") as fh:
        stats = json.load(fh)
    ver = stats.get("version") if isinstance(stats, dict) else None
    if not isinstance(ver, str) or not _VERSION_RE.fullmatch(ver.strip()):
        raise ValueError(f"source stats.json has invalid version: {ver!r}")
    ver = ver.strip()
    manifest_path = os.path.join(root, "manifest.csv")
    if os.path.isfile(manifest_path):
        with open(manifest_path, encoding="utf-8-sig") as fh:
            first = next((line for line in fh if line.strip()), "")
        m = _MANIFEST_DECL_RE.search(first.strip())
        if not m or m.group(1) != ver:
            declared = m.group(1) if m else None
            raise ValueError(
                f"source manifest.csv declares {declared!r}, expected {ver!r} from stats.json")
    if requested is not None and requested.strip() != ver:
        raise ValueError(f"requested version {requested!r} != source stats.json version {ver!r}")
    return ver


def ensure_dir(path) -> str:
    p = norm(path)
    os.makedirs(p, exist_ok=True)
    return p


def set_runtime_limits(temp_dir) -> None:
    """Bound native-library threads/cache and route temp files to ``temp_dir``."""
    tmp = ensure_dir(temp_dir)
    os.environ["OMP_NUM_THREADS"] = "1"
    os.environ["MKL_NUM_THREADS"] = "1"
    os.environ["GDAL_CACHEMAX"] = "256"
    os.environ["OGR_GEOJSON_MAX_OBJ_SIZE"] = "512"
    os.environ["TMPDIR"] = tmp
    os.environ["TEMP"] = tmp
    os.environ["TMP"] = tmp


@contextlib.contextmanager
def temp_workspace(temp_dir, stem: str, suffix: str = ""):
    """Yield a not-yet-existing file path inside a private temp subdirectory."""
    root = ensure_dir(temp_dir)
    d = tempfile.mkdtemp(prefix=f"gtamap-{stem}-", dir=root)
    try:
        yield os.path.join(d, f"{stem}{suffix}")
    finally:
        shutil.rmtree(d, ignore_errors=True)


def _is_cross_device_error(exc: OSError) -> bool:
    if exc.errno == errno.EXDEV:
        return True
    # Windows ERROR_NOT_SAME_DEVICE (17) when Python does not map it to EXDEV.
    return getattr(exc, "winerror", None) == 17


def commit_file(tmp_path, dst_path) -> None:
    """Atomically publish ``tmp_path`` at ``dst_path``.

    Only a genuine cross-device rename falls back to copy + same-directory
    replace; permission/lock/other OSErrors propagate unchanged.
    """
    dst = norm(dst_path)
    parent = os.path.dirname(dst)
    if parent:
        os.makedirs(parent, exist_ok=True)
    tmp = norm(tmp_path)
    try:
        os.replace(tmp, dst)
        return
    except OSError as exc:
        if not _is_cross_device_error(exc):
            raise
    # Cross-device fallback: copy to a unique temp in dst's directory, then replace.
    staging = None
    try:
        fd, staging = tempfile.mkstemp(dir=parent or ".", prefix=".gtamap-part-", suffix=".tmp")
        os.close(fd)
        shutil.copyfile(tmp, staging)
        os.replace(staging, dst)
        staging = None
        try:
            os.remove(tmp)
        except OSError:
            pass
    finally:
        if staging and os.path.exists(staging):
            try:
                os.remove(staging)
            except OSError:
                pass


def write_text_atomic(path, text: str, temp_dir, encoding: str = "utf-8") -> None:
    with temp_workspace(temp_dir, "text", ".txt") as tmp:
        with open(tmp, "w", encoding=encoding, newline="") as fh:
            fh.write(text)
        commit_file(tmp, path)


def copy_file_atomic(src, dst, temp_dir) -> None:
    with temp_workspace(temp_dir, "copy", os.path.splitext(str(dst))[1] or ".bin") as tmp:
        shutil.copyfile(src, tmp)
        commit_file(tmp, dst)


def write_dataframe_csv_atomic(df, path, temp_dir, **kwargs) -> None:
    with temp_workspace(temp_dir, "table", ".csv") as tmp:
        df.to_csv(tmp, **kwargs)
        commit_file(tmp, path)
