#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Verify locally downloaded GTAmap v1.1 public files against public manifests.

This is a read-only, offline verifier. It never downloads data, never uses
credentials, and contains no workstation-specific paths.

Manifests read from --manifest-dir (default: repository open-data/):
  * v1.1-assets.csv            public assets (URL, bytes, SHA-256)
  * v1.1-country-packages.csv  country/territory ZIPs (URL, bytes, SHA-256)
  * v1.1-release-members.csv   all 712 unpacked release members (bytes, SHA-256)

All 712 release members have a public location: 684 country members are
inside the 244 country/territory ZIP packages, 27 are listed with canonical
URLs in v1.1-assets.csv, and the root coverage addendum
(countries/coverage_latam2_addendum.csv, also accepted from the
open-data/ layout) is served directly from the canonical package prefix.

Behavior:
  * Default: verify only official files already present under --root. Missing
    entries are counted as not present and are not fetched. ZIP packages are
    verified as a whole and their contained members are verified against the
    member manifest without extracting them. Extracted country members
    (for example ``AFG/AFG_adm0_timeseries.parquet``), country ZIPs
    (``countries/AFG.zip`` or ``AFG.zip``), and the documented ``data/``
    prefix layout are all recognized.
  * --country ISO3[,ISO3...]: verify only that country/territory package
    (its ZIP and declared members). Every expected selected item must exist.
  * --path REL_PATH: verify an exact relative path, a directory prefix, a
    unique basename, or a glob (for example ``countries/AFG``,
    ``global/2025/gtamap_adm2_2025.geoparquet`` or ``countries/AFG.zip``).
    May be repeated. Selected entries must exist.
  * --complete: require every manifest entry to be present (full mirror).

Exit codes:
  0  all checked files match (and at least one file was checked in default mode)
  1  checksum/size/archive failure, or required selected item is missing
  2  usage or manifest error

Hashing is streamed in bounded chunks (constant memory).
"""

import argparse
import csv
import fnmatch
import hashlib
import os
import re
import sys
import zipfile
from collections import Counter, defaultdict
from pathlib import Path
from urllib.parse import urlsplit

CHUNK = 1024 * 1024
BASE_URL = "https://data.gtamapdata.org/data/packages/v1.1/"
ALLOWED_HOST = "data.gtamapdata.org"
ASSETS_CSV = "v1.1-assets.csv"
PACKAGES_CSV = "v1.1-country-packages.csv"
MEMBERS_CSV = "v1.1-release-members.csv"
SHA_RE = re.compile(r"^[0-9a-f]{64}$")
ISO_RE = re.compile(r"^[A-Z]{3}$")
COUNTRY_MEMBER_RE = re.compile(r"^countries/([A-Z]{3})/([^/]+)$")
DRIVE_RE = re.compile(r"^[A-Za-z]:")


class ManifestError(Exception):
    pass


class UsageError(Exception):
    pass


class LocalError(Exception):
    pass


def _clean(value):
    return str(value).replace("\t", " ").replace("\r", " ").replace("\n", " ")


def _norm_rel(raw, label):
    raw = (raw or "").strip()
    if not raw:
        raise ManifestError("%s: empty path" % label)
    p = raw.replace("\\", "/")
    if p.startswith("/") or p.startswith("//") or DRIVE_RE.match(p):
        raise ManifestError("%s: absolute path is not allowed: %s" % (label, _clean(p)))
    if any(ord(ch) < 32 or ch in ":#?" for ch in p):
        raise ManifestError("%s: unsafe path character: %s" % (label, _clean(p)))
    parts = p.split("/")
    if any(part in ("", ".", "..") for part in parts):
        raise ManifestError("%s: unsafe path segment: %s" % (label, _clean(p)))
    return p


def _parse_bytes(raw, label):
    s = str(raw or "").strip()
    try:
        value = int(s)
        if value < 0:
            raise ValueError
        return value
    except ValueError:
        raise ManifestError("%s: invalid byte size %r" % (label, _clean(s)))


def _parse_sha(raw, label):
    s = str(raw or "").strip().lower()
    if not SHA_RE.fullmatch(s):
        raise ManifestError("%s: invalid SHA-256 value" % label)
    return s


def _check_url(url, rel, label):
    if not url or any(ord(ch) < 33 for ch in url):
        raise ManifestError("%s: missing or unsafe URL" % label)
    try:
        parts = urlsplit(url)
    except ValueError:
        raise ManifestError("%s: malformed URL" % label)
    if parts.scheme != "https":
        raise ManifestError("%s: URL must use https" % label)
    if parts.username is not None or parts.password is not None or "@" in parts.netloc:
        raise ManifestError("%s: URL must not contain credentials" % label)
    if parts.netloc.lower() != ALLOWED_HOST:
        raise ManifestError("%s: URL host is not %s" % (label, ALLOWED_HOST))
    if parts.query or parts.fragment:
        raise ManifestError("%s: URL must not contain query or fragment" % label)
    expected = "/data/packages/v1.1/" + rel
    if parts.path != expected:
        raise ManifestError("%s: URL path does not match release path %s" % (label, rel))
    if any(seg in ("", ".", "..") for seg in parts.path.split("/")[1:]):
        raise ManifestError("%s: unsafe URL path" % label)


def _read_csv(path, required, label):
    if not os.path.isfile(path):
        raise ManifestError("%s: file not found in manifest directory" % label)
    try:
        with open(path, "r", encoding="utf-8-sig", newline="") as fh:
            lines = [line for line in fh
                     if line.strip() and not line.lstrip().startswith("#")]
    except OSError as exc:
        raise ManifestError("%s: unreadable (%s)" % (label, exc.__class__.__name__))
    if not lines:
        raise ManifestError("%s: no CSV content" % label)
    reader = csv.DictReader(lines)
    fields = [(f or "").strip() for f in (reader.fieldnames or [])]
    reader.fieldnames = fields
    missing = [name for name in required if name not in fields]
    if missing:
        raise ManifestError("%s: missing column(s): %s" % (label, ", ".join(missing)))
    rows = []
    for row in reader:
        rows.append({k: (v if v is not None else "") for k, v in row.items() if k is not None})
    return rows


def load_model(manifest_dir):
    assets_path = os.path.join(manifest_dir, ASSETS_CSV)
    packages_path = os.path.join(manifest_dir, PACKAGES_CSV)
    members_path = os.path.join(manifest_dir, MEMBERS_CSV)

    # Public non-country assets.
    assets = {}
    rows = _read_csv(assets_path,
                     ("release_path", "canonical_url", "bytes", "sha256"),
                     ASSETS_CSV)
    for row in rows:
        raw_rel = (row.get("release_path") or "").strip()
        if not raw_rel:
            # The license-notice row intentionally has no downloadable file.
            continue
        rel = _norm_rel(raw_rel, ASSETS_CSV)
        if rel in assets:
            raise ManifestError("%s: duplicate path %s" % (ASSETS_CSV, rel))
        url = (row.get("canonical_url") or "").strip()
        _check_url(url, rel, ASSETS_CSV + " " + rel)
        assets[rel] = {
            "path": rel,
            "bytes": _parse_bytes(row.get("bytes"), ASSETS_CSV + " " + rel),
            "sha256": _parse_sha(row.get("sha256"), ASSETS_CSV + " " + rel),
            "url": url,
        }

    # Country / territory ZIP packages.
    zips = {}
    rows = _read_csv(packages_path,
                     ("iso3", "zip_bytes", "zip_sha256", "download_url"),
                     PACKAGES_CSV)
    for row in rows:
        iso = (row.get("iso3") or "").strip().upper()
        if not ISO_RE.fullmatch(iso):
            raise ManifestError("%s: invalid ISO3 %r" % (PACKAGES_CSV, _clean(iso)))
        if iso in zips:
            raise ManifestError("%s: duplicate ISO3 %s" % (PACKAGES_CSV, iso))
        rel = "countries/%s.zip" % iso
        url = (row.get("download_url") or "").strip()
        _check_url(url, rel, PACKAGES_CSV + " " + iso)
        zips[iso] = {
            "iso": iso,
            "path": rel,
            "bytes": _parse_bytes(row.get("zip_bytes"), PACKAGES_CSV + " " + iso),
            "sha256": _parse_sha(row.get("zip_sha256"), PACKAGES_CSV + " " + iso),
            "url": url,
        }

    # All unpacked release members.
    members = {}
    rows = _read_csv(members_path, ("path", "bytes", "sha256"), MEMBERS_CSV)
    for row in rows:
        rel = _norm_rel(row.get("path"), MEMBERS_CSV)
        if rel in members:
            raise ManifestError("%s: duplicate path %s" % (MEMBERS_CSV, rel))
        iso = base = None
        match = COUNTRY_MEMBER_RE.match(rel)
        if match:
            iso, base = match.group(1), match.group(2)
        sha_raw = (row.get("sha256") or "").strip()
        if not sha_raw:
            raise ManifestError("%s: missing SHA-256 for %s" % (MEMBERS_CSV, rel))
        members[rel] = {
            "path": rel,
            "bytes": _parse_bytes(row.get("bytes"), MEMBERS_CSV + " " + rel),
            "sha256": _parse_sha(sha_raw, MEMBERS_CSV + " " + rel),
            "iso": iso,
            "base": base,
        }

    # Cross-manifest consistency.
    iso_members = defaultdict(list)
    seen_bases = defaultdict(set)
    for rel, member in members.items():
        iso = member["iso"]
        if not iso:
            continue
        if iso not in zips:
            raise ManifestError("%s: country member %s has no country package entry"
                                % (MEMBERS_CSV, rel))
        base = member["base"]
        if base in seen_bases[iso]:
            raise ManifestError("%s: duplicate member basename %s in %s"
                                % (MEMBERS_CSV, base, iso))
        seen_bases[iso].add(base)
        iso_members[iso].append(rel)

    entries = {}
    for rel, asset in assets.items():
        entries[rel] = {
            "path": rel,
            "bytes": asset["bytes"],
            "sha256": asset["sha256"],
            "url": asset["url"],
            "kind": "asset",
            "iso": None,
            "base": None,
            "in_members": False,
        }
    for rel, member in members.items():
        if rel in entries:
            entry = entries[rel]
            if (entry["bytes"] != member["bytes"]
                    or entry["sha256"] != member["sha256"]):
                raise ManifestError("asset/member manifest mismatch for %s" % rel)
            entry["in_members"] = True
        else:
            entries[rel] = {
                "path": rel,
                "bytes": member["bytes"],
                "sha256": member["sha256"],
                "url": "",
                "kind": "member",
                "iso": member["iso"],
                "base": member["base"],
                "in_members": True,
            }
    for iso, package in zips.items():
        rel = package["path"]
        if rel in entries:
            raise ManifestError("duplicate manifest object path %s" % rel)
        entries[rel] = {
            "path": rel,
            "bytes": package["bytes"],
            "sha256": package["sha256"],
            "url": package["url"],
            "kind": "zip",
            "iso": iso,
            "base": None,
            "in_members": False,
        }

    # Bind country-member metadata to every matching entry (including any
    # asset/member overlap) and prepare unique-basename fallback counts.
    for rel, entry in entries.items():
        match = COUNTRY_MEMBER_RE.match(rel)
        if match:
            entry["iso"] = match.group(1)
            entry["base"] = match.group(2)
        # The root coverage addendum is served directly from the canonical
        # package prefix (same prefix as the country ZIPs), so every one of
        # the 712 manifest members has an accessible public location.
        if (entry["kind"] == "member" and not entry["url"]
                and not entry["iso"] and rel.startswith("countries/")):
            url = BASE_URL + rel
            _check_url(url, rel, MEMBERS_CSV + " " + rel)
            entry["url"] = url
    basename_counts = Counter(rel.rsplit("/", 1)[-1] for rel in entries)
    return {
        "entries": entries,
        "zips": zips,
        "iso_members": dict(iso_members),
        "basename_counts": basename_counts,
    }


def _norm_filter(raw):
    s = (raw or "").strip().replace("\\", "/")
    while s.startswith("./"):
        s = s[2:]
    s = s.rstrip("/")
    if not s:
        raise UsageError("empty --path filter")
    if s.startswith("/") or s.startswith("//") or DRIVE_RE.match(s):
        raise UsageError("--path must be relative: %s" % _clean(raw))
    parts = s.split("/")
    if any(part in ("", ".", "..") for part in parts):
        raise UsageError("--path contains an unsafe segment: %s" % _clean(raw))
    if any(ord(ch) < 32 or ch in ":#?" for ch in s):
        raise UsageError("--path contains an unsafe character: %s" % _clean(raw))
    return s


def _entry_aliases(rel, entry):
    aliases = {rel, rel.rsplit("/", 1)[-1]}
    if not rel.startswith("data/"):
        aliases.add("data/" + rel)
    if rel.startswith("countries/"):
        aliases.add(rel[len("countries/"):])
        if not rel[len("countries/"):].startswith("data/"):
            aliases.add("data/" + rel[len("countries/"):])
    if rel.startswith("data/"):
        aliases.add(rel[len("data/"):])
    if entry.get("kind") == "zip" and entry.get("iso"):
        aliases.add(entry["iso"])
    return aliases


def _filter_matches(filt, rel, entry):
    has_glob = any(ch in filt for ch in "*?[")
    for alias in _entry_aliases(rel, entry):
        if has_glob:
            if fnmatch.fnmatchcase(alias, filt):
                return True
        elif alias == filt or alias.startswith(filt + "/"):
            return True
    if entry.get("kind") == "zip" and entry.get("iso"):
        iso = entry["iso"]
        if filt in ("countries/" + iso, iso):
            return True
    if entry.get("kind") == "member" and entry.get("iso"):
        iso = entry["iso"]
        if filt in ("countries/" + iso, iso):
            return True
    return False


def parse_countries(values, model):
    selected = set()
    for raw in values or []:
        for part in raw.split(","):
            iso = part.strip().upper()
            if not iso:
                continue
            if not ISO_RE.fullmatch(iso):
                raise UsageError("invalid --country value %r" % _clean(part))
            if iso not in model["zips"]:
                raise UsageError("--country is not in the country-package manifest: %s" % iso)
            selected.add(iso)
    if values and not selected:
        raise UsageError("no valid --country value given")
    return selected


def parse_paths(values):
    return [_norm_filter(v) for v in (values or [])]


def select_entries(model, countries, filters):
    entries = model["entries"]
    if not countries and not filters:
        return set(entries)
    selected = set()
    if countries:
        for rel, entry in entries.items():
            if entry.get("iso") in countries:
                selected.add(rel)
    if filters:
        for filt in filters:
            matched = False
            for rel, entry in entries.items():
                if _filter_matches(filt, rel, entry):
                    selected.add(rel)
                    matched = True
            if not matched:
                raise UsageError("--path matched no official manifest entry: %s" % filt)
    if not selected:
        raise UsageError("no official manifest entries matched the requested filters")
    return selected


def _candidate_rels(rel, entry, basename_counts):
    candidates = [rel]
    if not rel.startswith("data/"):
        candidates.append("data/" + rel)
    if rel.startswith("countries/"):
        rest = rel[len("countries/"):]
        candidates.extend([rest, "data/" + rest])
        if "/" not in rest:
            candidates.extend(["open-data/" + rel, "open-data/" + rest])
    base = rel.rsplit("/", 1)[-1]
    if basename_counts.get(base) == 1:
        candidates.extend([base, "data/" + base])
    out = []
    seen = set()
    for item in candidates:
        if item not in seen:
            seen.add(item)
            out.append(item)
    return out


def _within(root_real, path):
    try:
        root_s = os.path.normcase(str(root_real))
        path_s = os.path.normcase(str(path))
        return os.path.commonpath([root_s, path_s]) == root_s
    except (ValueError, OSError):
        return False


def find_local(root, root_real, model, rel):
    entry = model["entries"][rel]
    for relc in _candidate_rels(rel, entry, model["basename_counts"]):
        path = root / relc
        if not os.path.lexists(str(path)):
            continue
        try:
            resolved = path.resolve(strict=True)
        except OSError:
            raise LocalError("unresolvable_local_path")
        if not _within(root_real, resolved):
            raise LocalError("local_path_outside_root")
        if not resolved.is_file():
            if relc == rel or relc == "data/" + rel:
                raise LocalError("not_a_regular_file")
            continue
        return relc, resolved, True
    return None, None, False


def verify_regular_file(path, expected_bytes, expected_sha):
    try:
        stat_result = os.stat(str(path))
        if not os.path.isfile(str(path)):
            return False, "not_a_regular_file"
        if stat_result.st_size != expected_bytes:
            return False, "size_mismatch expected=%d actual=%d" % (
                expected_bytes, stat_result.st_size)
        digest = hashlib.sha256()
        count = 0
        with open(str(path), "rb") as fh:
            while True:
                block = fh.read(CHUNK)
                if not block:
                    break
                count += len(block)
                digest.update(block)
        if count != expected_bytes:
            return False, "size_changed_during_read expected=%d actual=%d" % (
                expected_bytes, count)
        actual_sha = digest.hexdigest()
        if actual_sha != expected_sha:
            return False, "sha256_mismatch expected=%s actual=%s" % (
                expected_sha, actual_sha)
        return True, ""
    except OSError as exc:
        return False, "read_error:%s" % exc.__class__.__name__


class Verifier:
    def __init__(self, model, root, root_real, strict_zip_paths):
        self.model = model
        self.entries = model["entries"]
        self.iso_members = model["iso_members"]
        self.root = root
        self.root_real = root_real
        self.strict_zip_paths = set(strict_zip_paths or ())
        self.local_cache = {}
        self.file_cache = {}
        self.zip_cache = {}
        self.entry_cache = {}

    def find(self, rel):
        if rel not in self.local_cache:
            try:
                relc, resolved, present = find_local(
                    self.root, self.root_real, self.model, rel)
                self.local_cache[rel] = {
                    "present": present,
                    "rel": relc,
                    "path": resolved,
                    "error": "",
                }
            except LocalError as exc:
                self.local_cache[rel] = {
                    "present": False,
                    "rel": None,
                    "path": None,
                    "error": str(exc),
                }
        return self.local_cache[rel]

    def verify_file(self, rel):
        if rel in self.file_cache:
            return self.file_cache[rel]
        local = self.find(rel)
        if local["error"]:
            result = ("fail", local["error"], local["rel"])
        elif not local["present"]:
            result = ("missing", "not_present", None)
        else:
            entry = self.entries[rel]
            ok, reason = verify_regular_file(
                local["path"], entry["bytes"], entry["sha256"])
            if ok:
                result = ("ok", "", local["rel"])
            else:
                result = ("fail", reason, local["rel"])
        self.file_cache[rel] = result
        return result

    @staticmethod
    def _safe_zip_name(name):
        if not name or "\x00" in name:
            return False
        normalized = name.replace("\\", "/")
        if normalized.startswith("/") or DRIVE_RE.match(normalized):
            return False
        if any(seg == ".." for seg in normalized.split("/")):
            return False
        return True

    def verify_zip(self, iso):
        if iso in self.zip_cache:
            return self.zip_cache[iso]
        zrel = "countries/%s.zip" % iso
        zentry = self.entries[zrel]
        result = {
            "present": False,
            "local_rel": None,
            "whole_ok": False,
            "reason": "not_present",
            "members": {},
        }
        local = self.find(zrel)
        if local["error"]:
            result["present"] = True
            result["whole_ok"] = False
            result["reason"] = local["error"]
            self.zip_cache[iso] = result
            return result
        if not local["present"]:
            self.zip_cache[iso] = result
            return result

        result["present"] = True
        result["local_rel"] = local["rel"]
        ok, reason = verify_regular_file(
            local["path"], zentry["bytes"], zentry["sha256"])
        result["whole_ok"] = ok
        result["reason"] = reason
        if not ok:
            self.zip_cache[iso] = result
            return result

        try:
            with zipfile.ZipFile(str(local["path"]), "r") as zf:
                by_base = defaultdict(list)
                unsafe = None
                for info in zf.infolist():
                    if not self._safe_zip_name(info.filename):
                        unsafe = "unsafe_zip_entry_name"
                        break
                    if info.is_dir():
                        continue
                    if info.flag_bits & 0x1:
                        unsafe = "encrypted_zip_entry"
                        break
                    base = info.filename.replace("\\", "/").rsplit("/", 1)[-1]
                    by_base[base].append(info)
                if unsafe:
                    result["whole_ok"] = False
                    result["reason"] = unsafe
                else:
                    for mrel in self.iso_members.get(iso, []):
                        member_entry = self.entries[mrel]
                        base = member_entry["base"]
                        candidates = by_base.get(base, [])
                        if not candidates:
                            result["members"][base] = {
                                "ok": False, "reason": "missing_in_zip"}
                        elif len(candidates) > 1:
                            result["members"][base] = {
                                "ok": False, "reason": "duplicate_in_zip"}
                        else:
                            info = candidates[0]
                            expected_bytes = member_entry["bytes"]
                            expected_sha = member_entry["sha256"]
                            try:
                                digest = hashlib.sha256()
                                count = 0
                                too_big = False
                                with zf.open(info, "r") as fh:
                                    while True:
                                        limit = expected_bytes + 1 - count
                                        if limit <= 0:
                                            too_big = True
                                            break
                                        block = fh.read(min(CHUNK, limit))
                                        if not block:
                                            break
                                        count += len(block)
                                        digest.update(block)
                                        if count > expected_bytes:
                                            too_big = True
                                            break
                                if too_big or count != expected_bytes:
                                    actual = ("%d+" % count) if too_big else str(count)
                                    result["members"][base] = {
                                        "ok": False,
                                        "reason": "size_mismatch expected=%d actual=%s"
                                                  % (expected_bytes, actual)}
                                elif digest.hexdigest() != expected_sha:
                                    result["members"][base] = {
                                        "ok": False, "reason": "sha256_mismatch"}
                                else:
                                    result["members"][base] = {
                                        "ok": True, "reason": ""}
                            except Exception as exc:
                                result["members"][base] = {
                                    "ok": False,
                                    "reason": "zip_read_error:%s"
                                              % exc.__class__.__name__}
        except (zipfile.BadZipFile, OSError, ValueError) as exc:
            result["whole_ok"] = False
            result["reason"] = "bad_zip:%s" % exc.__class__.__name__
        self.zip_cache[iso] = result
        return result

    def _eval_member(self, rel):
        entry = self.entries[rel]
        iso = entry["iso"]
        base = entry["base"]
        local = self.find(rel)

        if local["error"]:
            return {"status": "fail", "reason": local["error"], "route": ""}

        extracted = bool(local["present"])
        ext_status, ext_reason = ("missing", "not_present")
        if extracted:
            ext_status, ext_reason, _ = self.verify_file(rel)

        zip_result = self.verify_zip(iso)
        zip_present = zip_result["present"]
        zip_member_ok = False
        zip_member_reason = ""
        if zip_present:
            if not zip_result["whole_ok"]:
                zip_member_ok = False
                zip_member_reason = "zip_whole_failed:%s" % zip_result["reason"]
            else:
                info = zip_result["members"].get(base)
                if info is None:
                    zip_member_ok = False
                    zip_member_reason = "missing_in_zip"
                elif info["ok"]:
                    zip_member_ok = True
                else:
                    zip_member_ok = False
                    zip_member_reason = info["reason"]

        if extracted:
            if ext_status != "ok":
                return {"status": "fail", "reason": ext_reason, "route": "extracted"}
            if zip_present and not zip_member_ok:
                return {
                    "status": "fail",
                    "reason": "zip_member_invalid:%s" % zip_member_reason,
                    "route": "extracted",
                }
            route = "extracted+zip" if zip_present else "extracted"
            return {"status": "ok", "reason": "", "route": route}

        if zip_present:
            if zip_member_ok:
                return {
                    "status": "ok",
                    "reason": "",
                    "route": "zip:countries/%s.zip" % iso,
                }
            return {"status": "fail", "reason": zip_member_reason, "route": ""}
        return {"status": "missing", "reason": "not_present", "route": ""}

    def _eval_zip(self, rel):
        entry = self.entries[rel]
        iso = entry["iso"]
        zip_result = self.verify_zip(iso)
        if zip_result["present"]:
            if not zip_result["whole_ok"]:
                return {"status": "fail", "reason": zip_result["reason"], "route": ""}
            bad = [(base, info) for base, info in zip_result["members"].items()
                   if not info["ok"]]
            if bad:
                base, info = bad[0]
                return {
                    "status": "fail",
                    "reason": "member_failed:%d first=%s:%s"
                              % (len(bad), base, info["reason"]),
                    "route": "",
                }
            return {"status": "ok", "reason": "", "route": "zip"}

        if rel in self.strict_zip_paths:
            return {"status": "missing", "reason": "zip_not_downloaded", "route": ""}

        member_statuses = []
        for mrel in self.iso_members.get(iso, []):
            mres = self.evaluate(mrel)
            member_statuses.append(mres["status"])
        if member_statuses and all(status == "ok" for status in member_statuses):
            return {"status": "ok", "reason": "", "route": "extracted_members"}
        if any(status == "fail" for status in member_statuses):
            return {"status": "fail", "reason": "zip_absent_and_members_failed",
                    "route": ""}
        return {"status": "missing", "reason": "zip_not_downloaded", "route": ""}

    def evaluate(self, rel):
        if rel in self.entry_cache:
            return self.entry_cache[rel]
        entry = self.entries[rel]
        if entry["kind"] == "zip":
            result = self._eval_zip(rel)
        elif entry.get("iso") and entry.get("base"):
            result = self._eval_member(rel)
        else:
            status, reason, relc = self.verify_file(rel)
            result = {
                "status": status,
                "reason": reason,
                "route": ("file" if status == "ok" else ""),
                "local_rel": relc,
            }
        self.entry_cache[rel] = result
        return result


def main(argv=None):
    parser = argparse.ArgumentParser(
        prog="verify_public_downloads.py",
        description="Offline streaming verifier for locally downloaded GTAmap v1.1 public files.",
        epilog=(
            "Examples:\n"
            "  python -I scripts/site_data/verify_public_downloads.py --root ./downloads\n"
            "  python -I scripts/site_data/verify_public_downloads.py --root ./downloads --country CHN\n"
            "  python -I scripts/site_data/verify_public_downloads.py --root ./downloads "
            "--path global/2025/gtamap_adm2_2025.geoparquet\n"
            "  python -I scripts/site_data/verify_public_downloads.py --root ./downloads "
            "--path countries/CHN.zip --complete\n"
        ),
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument(
        "--root",
        default=".",
        help="download root directory (default: current directory)",
    )
    parser.add_argument(
        "--manifest-dir",
        default=str(Path(__file__).resolve().parents[2] / "open-data"),
        help="directory containing the three public v1.1 manifest CSVs "
             "(default: repository open-data/)",
    )
    parser.add_argument(
        "--country", "-c",
        action="append",
        default=[],
        metavar="ISO3",
        help="verify one or more country/territory packages (repeatable; comma-separated)",
    )
    parser.add_argument(
        "--path", "-p",
        action="append",
        default=[],
        metavar="REL_PATH",
        help="verify entries matching a relative path, directory prefix, unique basename, "
             "or glob (repeatable)",
    )
    parser.add_argument(
        "--complete",
        action="store_true",
        help="require all selected entries to be present (for no filters, the full mirror)",
    )
    args = parser.parse_args(argv)

    root = Path(args.root).expanduser()
    if not root.exists() or not root.is_dir():
        sys.stderr.write("ERROR: --root is not a directory: %s\n" % _clean(args.root))
        return 2
    root_real = root.resolve()

    try:
        model = load_model(str(Path(args.manifest_dir).expanduser()))
        countries = parse_countries(args.country, model)
        filters = parse_paths(args.path)
        selected = select_entries(model, countries, filters)
    except (ManifestError, UsageError) as exc:
        sys.stderr.write("ERROR: %s\n" % _clean(exc))
        return 2

    entries = model["entries"]
    selected_zips = {rel for rel in selected if entries[rel]["kind"] == "zip"}
    selected_member_isos = {
        entries[rel]["iso"] for rel in selected
        if entries[rel]["kind"] != "zip" and entries[rel].get("iso")
    }
    # A ZIP selected without selecting any of its members (for example an
    # exact --path countries/CHN.zip) must itself be present; otherwise
    # extracted members may satisfy the package.
    strict_zip_paths = {
        rel for rel in selected_zips
        if entries[rel]["iso"] not in selected_member_isos
    }

    verifier = Verifier(model, root, root_real, strict_zip_paths)

    ordered = sorted(selected)
    # Evaluate extracted/asset entries first so ZIP fallback can reuse member
    # results; ZIP whole-object results are cached.
    for rel in ordered:
        if entries[rel]["kind"] != "zip":
            verifier.evaluate(rel)
    for rel in ordered:
        if entries[rel]["kind"] == "zip":
            verifier.evaluate(rel)

    counts = Counter()
    for rel in ordered:
        result = verifier.evaluate(rel)
        status = result["status"]
        counts[status] += 1

    required = bool(args.complete or countries or filters)
    if not required:
        # Default mode: verify what is already downloaded; missing entries are
        # not fetched and do not fail the run, but at least one file must be
        # present to verify.
        if counts["ok"] + counts["fail"] == 0:
            sys.stderr.write(
                "ERROR: no official v1.1 files found under the download root; "
                "pass --root, --country, or --path\n")
            return 1
        for rel in ordered:
            result = verifier.evaluate(rel)
            if result["status"] == "ok":
                entry = entries[rel]
                suffix = ("\troute=%s" % result["route"]) if result.get("route") else ""
                print("OK\t%s\t%d\tsha256=%s%s"
                      % (rel, entry["bytes"], entry["sha256"], _clean(suffix)))
            elif result["status"] == "fail":
                print("FAIL\t%s\t%s" % (rel, _clean(result["reason"])))
        missing = counts["missing"]
        if missing:
            print("NOTE\t%d official entries not present locally; not checked "
                  "(use --complete or filters to require them)" % missing)
        print("SUMMARY\tselected=%d\tchecked=%d\tok=%d\tfailed=%d\tmissing=0\tnot_present=%d"
              % (len(ordered), counts["ok"] + counts["fail"], counts["ok"],
                 counts["fail"], missing))
        if counts["fail"]:
            sys.stderr.write("ERROR: %d file(s) failed verification\n" % counts["fail"])
            return 1
        return 0

    # Explicit selection or --complete: missing entries are failures too.
    exit_code = 0
    for rel in ordered:
        result = verifier.evaluate(rel)
        status = result["status"]
        entry = entries[rel]
        if status == "ok":
            suffix = ("\troute=%s" % result["route"]) if result.get("route") else ""
            print("OK\t%s\t%d\tsha256=%s%s"
                  % (rel, entry["bytes"], entry["sha256"], _clean(suffix)))
        elif status == "fail":
            print("FAIL\t%s\t%s" % (rel, _clean(result["reason"])))
            exit_code = 1
        else:
            reason = result["reason"]
            print("MISSING\t%s\texpected_bytes=%d\t%s"
                  % (rel, entry["bytes"], _clean(reason)))
            exit_code = 1
    print("SUMMARY\tselected=%d\tchecked=%d\tok=%d\tfailed=%d\tmissing=%d\tnot_present=0"
          % (len(ordered), counts["ok"] + counts["fail"], counts["ok"],
             counts["fail"], counts["missing"]))
    if exit_code:
        sys.stderr.write("ERROR: verification failed (failed=%d, missing=%d)\n"
                         % (counts["fail"], counts["missing"]))
    return exit_code


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        sys.stderr.write("ERROR: interrupted\n")
        sys.exit(130)
