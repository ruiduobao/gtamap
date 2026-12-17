#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Audit cross-entity overlap in the four GTAmap v1.1 global anchor snapshots.

Scope
-----
Reads ONLY the non-geometry columns of the 12 published global Parquet files
(``global/<year>/gtamap_adm{0,1,2}_<year>.geoparquet``; cached slim extracts are
accepted through ``--slim-dir``).  It never rewrites source packages, geometry,
unit IDs, parent links, ISO3 ownership, or original download files.

This script emits a statistical de-duplication flag table for CONFIRMED
same-domain overlaps only:

* USA ADM0 contains PRI/ASM/GUM/MNP/VIR; USA ADM1 has explicit territory units;
  USA ADM2 carries their children.  Independent ISO3 ADM0/ADM1/ADM2 entities
  for the same territories exist in the same global files.
* France (FRA) ADM1 carries five overseas regions (Guadeloupe, Martinique,
  Guyane, La Réunion, Mayotte), while independent GLP/MTQ/GUF/REU/MYT entities
  also exist.  FRA ADM2 carries one coarse region-level row for each of four of
  them (MYT has no ADM2 in its own package).

Evidence discipline
-------------------
* Attribute evidence is computed from the non-geometry columns of the actual
  v1.1 Parquet rows.
* ADM0 geometry containment ratios below were measured from the original
  global ADM0 Parquet WKB for all four years (sidecar JSON in the audit
  workspace); they are embedded here as fixed evidence, not re-downloaded.
* No ADM1/ADM2 original geometry is asserted as identical.  For PRI/MNP ADM2,
  78/78 and 4/4 names match and the area values agree within four-decimal
  rounding for 2000-2020 (PRI all years; MNP 2025 areas changed).  Raw-geometry
  bbox checks found 2020: 43/78 and 2025: 35/78 PRI ADM2 bbox equality, so the
  table explicitly does NOT claim geometric identity.
* stat_keep_flag is an entity-domain de-duplication flag, NOT an area
  subtraction rule.  Machine-readable fields area_dedup_rule /
  measured_area_overlap_ratio / uncovered_area_fraction /
  residual_area_disposition / stat_dedup_limit require geometry union or
  measured-intersection subtraction for partial overlaps (FRA-MYT 2000 ratio
  0.935152 leaves 0.064848; FRA 2010-2025 full ratios not re-measured), and
  forbid any area adjustment for unmeasured ADM1/ADM2 geometry.
* "Missing measurement is not a spatial assertion": rows where only domain
  containment at ADM0 was measured carry ``spatial_assertion`` stating that no
  same-geometry claim is made at ADM1/ADM2.

Example
-------
  python -I scripts/site_data/audit_global_overlap.py \
      --slim-dir Z:/gtamap-real-20261217/tmp/a57 \
      --out open-data/v1.1-global-overlap.csv
"""
from __future__ import annotations

import argparse
import csv
import os
import unicodedata
from collections import defaultdict
from pathlib import Path

import pandas as pd

YEARS = (2000, 2010, 2020, 2025)
LEVELS = ("adm0", "adm1", "adm2")
LEVEL_NAME = {"adm0": "ADM0", "adm1": "ADM1", "adm2": "ADM2"}

# Measured from the original published global ADM0 Parquet WKB (USA ADM0
# geometry intersected with each independent territory ADM0 geometry, all
# four years; area is planar EPSG:4326 degrees^2 ratio only, not km^2).
USA_ADM0_GEOM_RATIO = {
    2000: {"PRI": 1.0, "ASM": 1.0, "GUM": 1.0, "MNP": 1.0, "VIR": 1.0},
    2010: {"PRI": 1.0, "ASM": 1.0, "GUM": 1.0, "MNP": 1.0, "VIR": 1.0},
    2020: {"PRI": 1.0, "ASM": 1.0, "GUM": 1.0, "MNP": 1.0, "VIR": 1.0},
    2025: {"PRI": 0.992409, "ASM": 0.622408, "GUM": 0.996162,
           "MNP": 0.994283, "VIR": 0.972986},
}
# Measured from original global ADM0 Parquet WKB for FRA vs independent
# overseas ADM0 geometries.  All four years intersect and territory centroids
# fall inside FRA; the 2000 area overlap ratios below were measured directly
# (FRA 2000-2020 geometry is unchanged; 2025 was also intersected/centroid
# checked but full ratio not re-run).  ``covers`` is false because boundaries
# are not identical; these are same-domain overlaps, not geometry identities.
FRA_ADM0_GEOM_RATIO_2000 = {
    "GLP": 0.998235, "MTQ": 0.998250, "GUF": 0.999510,
    "REU": 0.995861, "MYT": 0.935152,
}
# PRI ADM2 raw-geometry bbox equality vs USA ADM2 PR children (2020/2025 shards
# exist; 2000/2010 shards are absent).  This is bbox-only, never a full geometry
# equality claim.
PRI_ADM2_BBOX = {2020: (43, 78), 2025: (35, 78)}

USA_TERRITORIES = {
    "PRI": "Puerto Rico",
    "ASM": "American Samoa",
    "GUM": "Guam",
    "MNP": "Commonwealth of the Northern Mariana Islands",
    "VIR": "United States Virgin Islands",
}
FRA_OVERSEAS = {
    "GLP": "GUADELOUPE",
    "MTQ": "MARTINIQUE",
    "GUF": "GUYANE",
    "REU": "LA REUNION",
    "MYT": "MAYOTTE",
}
# Codes whose FRA ADM2 row is a coarse region-only child.  MYT has zero
# independent ADM2 rows in the v1.1 global files, so no same-level duplicate is
# flagged for Mayotte ADM2.
FRA_OVERSEAS_ADM2 = ("GLP", "MTQ", "GUF", "REU")

FIELDS = [
    "overlap_group_id", "snapshot_year", "level", "iso3", "unit_id", "name",
    "parent_unit_id", "area_km2", "source_file", "source_row_index", "row_key",
    "original_role", "overlap_granularity", "overlap_relation",
    "stat_keep_flag", "stat_dedup_scope", "keep_flag_meaning",
    "measured_area_overlap_ratio", "measured_ratio_scope",
    "uncovered_area_fraction", "area_dedup_rule",
    "residual_area_disposition", "stat_dedup_limit",
    "counterpart_row_key", "counterpart_row_keys", "counterpart_selector",
    "group_row_count", "group_unique_unit_count", "group_unique_iso3_count",
    "internal_duplicate_extra_rows", "attribute_evidence",
    "geometry_evidence", "spatial_assertion", "notes",
]


def ascii_upper(value) -> str:
    text = unicodedata.normalize("NFKD", str(value))
    return "".join(c for c in text if not unicodedata.combining(c)).upper()


def load_frames(slim_dir: Path):
    frames = {}
    for y in YEARS:
        for lvl in LEVELS:
            path = slim_dir / f"{lvl}_{y}.parquet"
            if not path.exists():
                raise SystemExit(f"missing slim parquet: {path}")
            df = pd.read_parquet(path)
            df = df.reset_index(drop=True)
            frames[(lvl, y)] = df
    return frames


def rowkey(lvl, year, iso3, unit_id, pos):
    return f"{LEVEL_NAME[lvl]}|{year}|{iso3}|{unit_id}|r{pos}"


def source_file(year, lvl):
    return f"global/{year}/gtamap_adm{lvl[-1]}_{year}.geoparquet"


class Builder:
    def __init__(self, frames):
        self.frames = frames
        self.rows = []

    def add(self, **kw):
        row = {f: "" for f in FIELDS}
        row.update({k: kw.get(k, "") for k in FIELDS})
        self.rows.append(row)

    def df(self, lvl, year):
        return self.frames[(lvl, year)]

    def detail(self, lvl, year, iso3, unit_id, pos, **extra):
        r = self.df(lvl, year).iloc[pos]
        kw = dict(
            snapshot_year=year, level=LEVEL_NAME[lvl], iso3=iso3,
            unit_id=unit_id, name=r["name"], parent_unit_id=r["parent_unit_id"],
            area_km2=f"{float(r['area_km2']):.6f}",
            source_file=source_file(year, lvl), source_row_index=pos,
            row_key=rowkey(lvl, year, iso3, unit_id, pos),
        )
        kw.update(extra)
        return kw

    # ------------------------------------------------------------------ USA ADM0
    def usa_adm0(self):
        for y in YEARS:
            a0 = self.df("adm0", y)
            usa = a0[a0.iso3 == "USA"]
            assert len(usa) == 1
            upos = int(usa.index[0]); u = usa.iloc[0]
            ukey = rowkey("adm0", y, "USA", u.unit_id, upos)
            t_rows = {}
            for code in USA_TERRITORIES:
                s = a0[a0.iso3 == code]
                assert len(s) == 1
                p = int(s.index[0]); r = s.iloc[0]
                t_rows[code] = self.detail("adm0", y, code, r.unit_id, p)
            group = f"US_ADM0_TERRITORIES|{y}"
            sel = ";".join(f"{LEVEL_NAME['adm0']}|{y}|{c}|{t_rows[c]['unit_id']}" for c in USA_TERRITORIES)
            self.add(**self.detail(
                "adm0", y, "USA", u.unit_id, upos,
                overlap_group_id=group,
                original_role="usa_adm0_primary_includes_territories",
                overlap_granularity="adm0_nested_components",
                overlap_relation="usa_adm0_contains_territory_adm0",
                stat_keep_flag=1, stat_dedup_scope="global_ADM0_year_sum",
                counterpart_row_keys=";".join(t_rows[c]["row_key"] for c in USA_TERRITORIES),
                counterpart_selector=sel,
                group_row_count=6, group_unique_unit_count=6, group_unique_iso3_count=6,
                internal_duplicate_extra_rows=0,
                attribute_evidence=(
                    "usa_adm0_area={:.6f}; separate_adm0_area=".format(float(u.area_km2))
                    + ";".join(f"{c}={float(self.df('adm0', y).loc[self.df('adm0', y).iso3==c,'area_km2'].sum()):.6f}" for c in USA_TERRITORIES)
                    + "; nested component count=5 (USA ADM1/ADM2 carry the same five territory children)"
                ),
                geometry_evidence=(
                    "original_global_adm0_wkb USA_ADM0 intersects each territory ADM0 all 4 years; "
                    "intersection/territory-area ratios="
                    + ";".join(f"{c}:{USA_ADM0_GEOM_RATIO[y][c]:.6f}" for c in USA_TERRITORIES)
                ),
                spatial_assertion=(
                    "ADM0 geometry measured: nested component overlap; ratios=; no claim of identical geometry"
                ),
                notes=(
                    "Statistical dedup flag only; no source edit, no ownership/geometry change. "
                    "Keep USA row for fixed-level global ADM0 sum; separate territory ADM0 packages remain downloadable."
                ),
            ))
            for code in USA_TERRITORIES:
                d = t_rows[code]
                ratio = USA_ADM0_GEOM_RATIO[y][code]
                d.update(
                    overlap_group_id=group,
                    original_role=f"separate_adm0_{code}_nested_in_usa_adm0",
                    overlap_granularity="adm0_nested_component",
                    overlap_relation="separate_territory_adm0_nested_in_usa_adm0",
                    stat_keep_flag=0, stat_dedup_scope="global_ADM0_year_sum",
                    counterpart_row_key=ukey, counterpart_row_keys="",
                    counterpart_selector=f"ADM0|{y}|USA|{u.unit_id}",
                    group_row_count=6, group_unique_unit_count=6, group_unique_iso3_count=6,
                    internal_duplicate_extra_rows=0,
                    attribute_evidence=(
                        f"own_adm0_area={float(self.df('adm0', y).loc[self.df('adm0', y).iso3==code,'area_km2'].sum()):.6f}; "
                        f"usa_adm0_area={float(u.area_km2):.6f}; usa_adm1_territory_area="
                        f"{float(self.df('adm1', y).loc[(self.df('adm1', y).iso3=='USA') & (self.df('adm1', y).name==USA_TERRITORIES[code]),'area_km2'].sum()):.6f}; "
                        f"overlap_basis=ADM0 geometry containment ratio {ratio:.6f} (measured)"
                    ),
                    geometry_evidence=f"original_global_adm0_wkb intersection/territory-area ratio={ratio:.6f}",
                    spatial_assertion=(
                        "ADM0 geometry measured nested overlap; does NOT assert equal polygon geometry"
                    ),
                    notes=(
                        "Statistical dedup flag only; ownership and original ISO3 file unchanged. "
                        "Exclude from global ADM0 sum only when USA ADM0 is retained; standalone package remains downloadable."
                    ),
                )
                self.add(**d)

    # ------------------------------------------------------------------ USA ADM1
    def usa_adm1(self):
        for y in YEARS:
            a1 = self.df("adm1", y)
            for code, nm in USA_TERRITORIES.items():
                us = a1[(a1.iso3 == "USA") & (a1.name == nm)]
                assert len(us) == 1, (y, code, len(us))
                up = int(us.index[0]); ur = us.iloc[0]
                ukey = rowkey("adm1", y, "USA", ur.unit_id, up)
                own = a1[a1.iso3 == code]
                assert len(own) > 0
                own_keys = [rowkey("adm1", y, code, r.unit_id, int(i)) for i, r in own.iterrows()]
                group = f"US_ADM1_{code}|{y}"
                ratio = USA_ADM0_GEOM_RATIO[y][code]
                own0_area = float(self.df("adm0", y).loc[self.df("adm0", y).iso3 == code, "area_km2"].sum())
                base_attr = (
                    f"usa_adm1_area={float(ur.area_km2):.6f}; own_adm0_area={own0_area:.6f}; "
                    f"own_adm1_rows={len(own)}; own_adm1_unique_units={own.unit_id.nunique()}; "
                    f"own_adm1_area_sum={float(own.area_km2.sum()):.6f}; "
                    f"adm0_geom_USA/territory_ratio={ratio:.6f}"
                )
                self.add(**self.detail(
                    "adm1", y, "USA", ur.unit_id, up,
                    overlap_group_id=group,
                    original_role="usa_adm1_territory_primary",
                    overlap_granularity="adm1_nested_domain" if code != "PRI" else "adm1_nested_domain_with_internal_duplicates",
                    overlap_relation="usa_adm1_territory_vs_separate_entity_adm1",
                    stat_keep_flag=1, stat_dedup_scope="global_ADM1_year_sum",
                    counterpart_row_keys=";".join(own_keys),
                    counterpart_selector=f"ADM1|{y}|{code} (all rows)",
                    group_row_count=1 + len(own),
                    group_unique_unit_count=1 + int(own.unit_id.nunique()),
                    group_unique_iso3_count=2,
                    internal_duplicate_extra_rows=0,
                    attribute_evidence=base_attr,
                    geometry_evidence=(
                        f"ADM0 exact WKB containment ratio={ratio:.6f}; ADM1 geometry NOT measured; bbox_2020/2025 differs for PR; "
                        "no same-geometry assertion"
                    ),
                    spatial_assertion="none at ADM1; domain overlap basis = measured ADM0 containment + names/areas; geometry not measured",
                    notes=(
                        "Keep USA ADM1 territory row for fixed-level global ADM1 sum; separate entity rows remain original/downloadable. "
                        "No geometry or ownership change."
                    ),
                ))
                # own entity ADM1 rows
                for i, r in own.iterrows():
                    i = int(i)
                    extra = 0
                    if code == "PRI":
                        extra = len(own) - 1
                    self.add(**self.detail(
                        "adm1", y, code, r.unit_id, i,
                        overlap_group_id=group,
                        original_role=("pri_adm1_internal_duplicate_row_and_us_overlap"
                                       if code == "PRI" else f"separate_adm1_{code}_nested_domain_row"),
                        overlap_granularity="adm1_internal_duplicate_rows" if code == "PRI" else "adm1_nested_domain",
                        overlap_relation="same_domain_embedded_in_usa_adm1",
                        stat_keep_flag=0, stat_dedup_scope="global_ADM1_year_sum",
                        counterpart_row_key=ukey, counterpart_row_keys="",
                        counterpart_selector=f"ADM1|{y}|USA|{ur.unit_id}",
                        group_row_count=1 + len(own),
                        group_unique_unit_count=1 + int(own.unit_id.nunique()),
                        group_unique_iso3_count=2,
                        internal_duplicate_extra_rows=extra,
                        attribute_evidence=base_attr + (
                            f"; same_unit_id_rows={len(own)}; extra_duplicate_rows={len(own)-1}; "
                            f"this_unit_area={float(r.area_km2):.6f}; group_area_sum={float(own.area_km2.sum()):.6f}"
                            if code == "PRI" else f"; this_unit_area={float(r.area_km2):.6f}"
                        ),
                        geometry_evidence=(
                            f"ADM0 exact WKB containment ratio={ratio:.6f}; ADM1 geometry NOT measured; "
                            + ("PRI ADM1 15 rows share one unit_id; unique-domain row area=8931.849 vs USA PR=13791.279 (area scope differs)"
                               if code == "PRI" else "no ADM1 geometry identity claim")
                        ),
                        spatial_assertion="none at ADM1; domain overlap basis = measured ADM0 containment + names/areas; geometry not measured",
                        notes=(
                            ("PRI ADM1: 15 identical-unit_id rows (14 extra) in every year; if PRI is used standalone keep ONE row; "
                             "for global ADM1 sum keep USA row and exclude all 15 rows when USA retained. "
                             if code == "PRI" else "Exclude from global ADM1 sum when USA ADM1 row retained. ")
                            + "Statistical flag only; source rows and ownership unchanged; original separate package remains downloadable."
                        ),
                    ))

    # ------------------------------------------------------------------ USA ADM2
    def usa_adm2(self):
        for y in YEARS:
            a1 = self.df("adm1", y); a2 = self.df("adm2", y)
            for code, nm in USA_TERRITORIES.items():
                us1 = a1[(a1.iso3 == "USA") & (a1.name == nm)]
                assert len(us1) == 1
                us1_id = us1.iloc[0].unit_id
                us_kids = a2[(a2.iso3 == "USA") & (a2.parent_unit_id == us1_id)]
                own = a2[a2.iso3 == code]
                assert len(us_kids) > 0 and len(own) > 0
                group = f"US_ADM2_{code}|{y}"
                sel_us = f"ADM2|{y}|USA|parent_unit_id={us1_id}"
                sel_own = f"ADM2|{y}|{code}"
                same_units = code in ("PRI", "MNP")
                own_by_name = defaultdict(list)
                for i, r in own.iterrows():
                    own_by_name[str(r["name"])].append((int(i), r))
                us_by_name = defaultdict(list)
                for i, r in us_kids.iterrows():
                    us_by_name[str(r["name"])].append((int(i), r))
                names_match = sum(1 for n in set(us_by_name) if n in own_by_name)
                # group-level stats
                pair_diffs = []
                if same_units:
                    for n in sorted(set(us_by_name) & set(own_by_name)):
                        # pair first row of each (all names unique in PRI/MNP)
                        ur = us_by_name[n][0][1]; orow = own_by_name[n][0][1]
                        pair_diffs.append(abs(float(ur.area_km2) - float(orow.area_km2)))
                maxdiff = max(pair_diffs) if pair_diffs else float("nan")
                if code == "PRI":
                    bbox_note = (
                        "adm2_original_geometry NOT measured; raw-geometry shard bbox exact: "
                        f"2020={PRI_ADM2_BBOX[2020][0]}/{PRI_ADM2_BBOX[2020][1]}, "
                        f"2025={PRI_ADM2_BBOX[2025][0]}/{PRI_ADM2_BBOX[2025][1]} (not identical bbox for all); "
                        "source rows USA/PRI area rounded at 4/6 decimals"
                    )
                else:
                    bbox_note = "adm2_original_geometry NOT measured; no bbox shard available"
                base_attr = (
                    f"us_adm2_children={len(us_kids)}; own_adm2_rows={len(own)}; own_adm2_unique_units={own.unit_id.nunique()}; "
                    f"exact_name_matches={names_match}; us_adm2_area_sum={float(us_kids.area_km2.sum()):.6f}; "
                    f"own_adm2_area_sum={float(own.area_km2.sum()):.6f}"
                    + (f"; max_pair_abs_area_diff={maxdiff:.6f}" if same_units else "")
                )
                # add USA kids
                for i, r in us_kids.iterrows():
                    i = int(i)
                    n = str(r["name"])
                    match = own_by_name.get(n, [])
                    other_key = rowkey("adm2", y, code, match[0][1].unit_id, match[0][0]) if match else ""
                    pair_attr = ""
                    if match:
                        od = abs(float(r.area_km2) - float(match[0][1].area_km2))
                        pair_attr = f"; matched_name={n}; counterpart_area={float(match[0][1].area_km2):.6f}; pair_abs_area_diff={od:.6f}"
                    self.add(**self.detail(
                        "adm2", y, "USA", r.unit_id, i,
                        overlap_group_id=group,
                        original_role=f"usa_adm2_{code}_territory_child",
                        overlap_granularity="adm2_same_units" if same_units else "adm2_aggregate_domain",
                        overlap_relation="usa_adm2_territory_child_vs_separate_entity_adm2",
                        stat_keep_flag=1, stat_dedup_scope="global_ADM2_year_sum",
                        counterpart_row_key=other_key,
                        counterpart_row_keys="",
                        counterpart_selector=sel_own,
                        group_row_count=len(us_kids) + len(own),
                        group_unique_unit_count=int(us_kids.unit_id.nunique() + own.unit_id.nunique()),
                        group_unique_iso3_count=2,
                        internal_duplicate_extra_rows=0,
                        attribute_evidence=base_attr + pair_attr,
                        geometry_evidence=bbox_note + "; no ADM2 polygon equality assertion",
                        spatial_assertion="none at ADM2; domain overlap basis = measured ADM0 geometry containment + attribute/name evidence; geometry not measured",
                        notes=(
                            ("Keep USA ADM2 child for fixed-level global ADM2 sum; exclude separate entity rows when USA retained. "
                             if same_units else
                             "USA ADM2 children are coarse/aggregate-domain coverage; keep USA row for global ADM2 sum when USA retained. ")
                            + "Statistical flag only; source rows/ownership unchanged."
                        ),
                    ))
                # add own ADM2 rows
                for i, r in own.iterrows():
                    i = int(i)
                    n = str(r["name"])
                    match = us_by_name.get(n, [])
                    other_key = rowkey("adm2", y, "USA", match[0][1].unit_id, match[0][0]) if match else ""
                    pair_attr = ""
                    if match:
                        od = abs(float(r.area_km2) - float(match[0][1].area_km2))
                        pair_attr = f"; matched_name={n}; counterpart_area={float(match[0][1].area_km2):.6f}; pair_abs_area_diff={od:.6f}"
                    self.add(**self.detail(
                        "adm2", y, code, r.unit_id, i,
                        overlap_group_id=group,
                        original_role=("separate_adm2_pri_duplicate_of_usa_adm2_child" if code == "PRI"
                                       else f"separate_adm2_{code}_domain_overlap_row"),
                        overlap_granularity="adm2_same_units" if same_units else "adm2_aggregate_domain",
                        overlap_relation="separate_entity_adm2_overlaps_usa_adm2_child",
                        stat_keep_flag=0, stat_dedup_scope="global_ADM2_year_sum",
                        counterpart_row_key=other_key,
                        counterpart_row_keys="",
                        counterpart_selector=sel_us,
                        group_row_count=len(us_kids) + len(own),
                        group_unique_unit_count=int(us_kids.unit_id.nunique() + own.unit_id.nunique()),
                        group_unique_iso3_count=2,
                        internal_duplicate_extra_rows=0,
                        attribute_evidence=base_attr + pair_attr,
                        geometry_evidence=bbox_note + "; no ADM2 polygon equality assertion",
                        spatial_assertion="none at ADM2; domain overlap basis = measured ADM0 geometry containment + attribute/name evidence; geometry not measured",
                        notes=(
                            ("Exclude from global ADM2 sum when USA ADM2 children retained; PRI standalone package keeps its original rows/download. "
                             if code == "PRI" else
                             "Exclude from global ADM2 sum when USA ADM2 children retained; original separate package remains downloadable. ")
                            + "Statistical flag only; source rows/ownership unchanged."
                        ),
                    ))

    # ------------------------------------------------------------------ FRA ADM0
    def fra_adm0(self):
        for y in YEARS:
            a0 = self.df("adm0", y)
            fra = a0[a0.iso3 == "FRA"]; assert len(fra) == 1
            fp = int(fra.index[0]); fr = fra.iloc[0]
            fkey = rowkey("adm0", y, "FRA", fr.unit_id, fp)
            t_rows = {}
            for code in FRA_OVERSEAS:
                s = a0[a0.iso3 == code]; assert len(s) == 1
                p = int(s.index[0]); r = s.iloc[0]
                t_rows[code] = self.detail("adm0", y, code, r.unit_id, p)
            group = f"FRA_ADM0_OVERSEAS|{y}"
            sel = ";".join(f"ADM0|{y}|{c}|{t_rows[c]['unit_id']}" for c in FRA_OVERSEAS)
            self.add(**self.detail(
                "adm0", y, "FRA", fr.unit_id, fp,
                overlap_group_id=group,
                original_role="fra_adm0_primary_includes_overseas",
                overlap_granularity="adm0_nested_components",
                overlap_relation="fra_adm0_contains_overseas_adm0",
                stat_keep_flag=1, stat_dedup_scope="global_ADM0_year_sum",
                counterpart_row_keys=";".join(t_rows[c]["row_key"] for c in FRA_OVERSEAS),
                counterpart_selector=sel,
                group_row_count=6, group_unique_unit_count=6, group_unique_iso3_count=6,
                internal_duplicate_extra_rows=0,
                attribute_evidence=(
                    f"fra_adm0_area={float(fr.area_km2):.6f}; "
                    + ";".join(f"{c}={float(self.df('adm0', y).loc[self.df('adm0', y).iso3==c,'area_km2'].sum()):.6f}" for c in FRA_OVERSEAS)
                ),
                geometry_evidence=(
                    "original_global_adm0_wkb FRA intersects all five overseas ADM0 all 4 years; "
                    "2000 intersection/territory-area ratios="
                    + ";".join(f"{c}:{FRA_ADM0_GEOM_RATIO_2000[c]:.6f}" for c in FRA_OVERSEAS)
                    + "; covers=false (boundaries not identical)"
                ),
                spatial_assertion="ADM0 geometry measured: intersects/nested overlap; no identical-geometry claim",
                notes="Statistical flag only; FRA ADM0 kept for fixed-level global ADM0 sum; separate overseas packages remain original/downloadable.",
            ))
            for code in FRA_OVERSEAS:
                d = t_rows[code]
                ratio = FRA_ADM0_GEOM_RATIO_2000[code]
                d.update(
                    overlap_group_id=group,
                    original_role=f"separate_overseas_adm0_{code}_nested_in_fra_adm0",
                    overlap_granularity="adm0_nested_component",
                    overlap_relation="separate_overseas_adm0_nested_in_fra_adm0",
                    stat_keep_flag=0, stat_dedup_scope="global_ADM0_year_sum",
                    counterpart_row_key=fkey, counterpart_row_keys="",
                    counterpart_selector=f"ADM0|{y}|FRA|{fr.unit_id}",
                    group_row_count=6, group_unique_unit_count=6, group_unique_iso3_count=6,
                    internal_duplicate_extra_rows=0,
                    attribute_evidence=(
                        f"own_adm0_area={float(self.df('adm0', y).loc[self.df('adm0', y).iso3==code,'area_km2'].sum()):.6f}; "
                        f"fra_adm0_area={float(fr.area_km2):.6f}; fra_adm1_overseas_area="
                        f"{float(self.df('adm1', y).loc[(self.df('adm1', y).iso3=='FRA') & (self.df('adm1', y).name.map(ascii_upper).str.contains(FRA_OVERSEAS[code])),'area_km2'].sum()):.6f}"
                    ),
                    geometry_evidence=f"original_global_adm0_wkb FRA∩territory area ratio (2000)={ratio:.6f}; intersects all 4 years; covers=false",
                    spatial_assertion="ADM0 geometry measured intersects/nested overlap; no identical-geometry claim",
                    notes="Statistical flag only; exclude from global ADM0 sum when FRA ADM0 retained; original overseas package remains downloadable.",
                )
                self.add(**d)

    # ------------------------------------------------------------------ FRA ADM1
    def fra_adm1(self):
        for y in YEARS:
            a1 = self.df("adm1", y)
            fra = a1[a1.iso3 == "FRA"]
            own0 = self.df("adm0", y)
            for code, token in FRA_OVERSEAS.items():
                fr_rows = fra[fra.name.map(ascii_upper).str.contains(token, regex=False)]
                assert len(fr_rows) == 1, (y, code, len(fr_rows))
                fp = int(fr_rows.index[0]); fr = fr_rows.iloc[0]
                fkey = rowkey("adm1", y, "FRA", fr.unit_id, fp)
                own = a1[a1.iso3 == code]
                own_keys = [rowkey("adm1", y, code, r.unit_id, int(i)) for i, r in own.iterrows()]
                group = f"FRA_ADM1_{code}|{y}"
                ratio = FRA_ADM0_GEOM_RATIO_2000[code]
                own0_area = float(own0.loc[own0.iso3 == code, "area_km2"].sum())
                attr = (
                    f"fra_adm1_name={fr['name']}; fra_adm1_area={float(fr.area_km2):.6f}; own_adm0_area={own0_area:.6f}; "
                    f"own_adm1_rows={len(own)}; own_adm1_unique_units={own.unit_id.nunique()}; own_adm1_area_sum={float(own.area_km2.sum()):.6f}; "
                    f"area_diff_fra_minus_own_adm0={float(fr.area_km2)-own0_area:.6f}"
                )
                self.add(**self.detail(
                    "adm1", y, "FRA", fr.unit_id, fp,
                    overlap_group_id=group,
                    original_role=f"fra_adm1_overseas_region_{code}",
                    overlap_granularity="adm1_nested_domain",
                    overlap_relation="fra_adm1_overseas_region_vs_separate_entity_adm1",
                    stat_keep_flag=1, stat_dedup_scope="global_ADM1_year_sum",
                    counterpart_row_keys=";".join(own_keys),
                    counterpart_selector=f"ADM1|{y}|{code} (all rows)",
                    group_row_count=1 + len(own),
                    group_unique_unit_count=1 + int(own.unit_id.nunique()),
                    group_unique_iso3_count=2,
                    internal_duplicate_extra_rows=0,
                    attribute_evidence=attr,
                    geometry_evidence=f"FRA ADM0 exact WKB intersects territory all years; 2000 ratio={ratio:.6f}; ADM1 geometry NOT measured",
                    spatial_assertion="none at ADM1; domain overlap basis = measured ADM0 intersects + name/area; geometry not measured",
                    notes="Keep FRA ADM1 overseas region row for fixed-level global ADM1 sum; exclude separate entity rows when FRA retained; packages unchanged.",
                ))
                for i, r in own.iterrows():
                    i = int(i)
                    self.add(**self.detail(
                        "adm1", y, code, r.unit_id, i,
                        overlap_group_id=group,
                        original_role=f"separate_overseas_adm1_{code}_embedded_in_fra_adm1",
                        overlap_granularity="adm1_nested_domain",
                        overlap_relation="separate_overseas_adm1_overlaps_fra_adm1_region",
                        stat_keep_flag=0, stat_dedup_scope="global_ADM1_year_sum",
                        counterpart_row_key=fkey, counterpart_row_keys="",
                        counterpart_selector=f"ADM1|{y}|FRA|{fr.unit_id}",
                        group_row_count=1 + len(own),
                        group_unique_unit_count=1 + int(own.unit_id.nunique()),
                        group_unique_iso3_count=2,
                        internal_duplicate_extra_rows=0,
                        attribute_evidence=attr + f"; this_unit_area={float(r.area_km2):.6f}",
                        geometry_evidence=f"FRA ADM0 exact WKB intersects territory all years; 2000 ratio={ratio:.6f}; ADM1 geometry NOT measured",
                        spatial_assertion="none at ADM1; domain overlap basis = measured ADM0 intersects + name/area; geometry not measured",
                        notes="Exclude from global ADM1 sum when FRA ADM1 retained; original separate package remains downloadable; no source edit.",
                    ))

    # ------------------------------------------------------------------ FRA ADM2
    def fra_adm2(self):
        for y in YEARS:
            a1 = self.df("adm1", y); a2 = self.df("adm2", y)
            fra1 = a1[a1.iso3 == "FRA"]; fra2 = a2[a2.iso3 == "FRA"]
            for code in FRA_OVERSEAS_ADM2:
                token = FRA_OVERSEAS[code]
                f1rows = fra1[fra1.name.map(ascii_upper).str.contains(token, regex=False)]
                assert len(f1rows) == 1
                f1uid = f1rows.iloc[0].unit_id
                f2 = fra2[fra2.parent_unit_id == f1uid]
                own = a2[a2.iso3 == code]
                assert len(f2) == 1 and len(own) > 0, (y, code, len(f2), len(own))
                fp = int(f2.index[0]); fr = f2.iloc[0]
                fkey = rowkey("adm2", y, "FRA", fr.unit_id, fp)
                own_keys = [rowkey("adm2", y, code, r.unit_id, int(i)) for i, r in own.iterrows()]
                group = f"FRA_ADM2_{code}|{y}"
                attr = (
                    f"fra_adm2_coarse_region_rows=1; fra_adm2_area={float(fr.area_km2):.6f}; "
                    f"own_adm2_rows={len(own)}; own_adm2_unique_units={own.unit_id.nunique()}; own_adm2_area_sum={float(own.area_km2.sum()):.6f}; "
                    f"own_adm0_area={float(self.df('adm0', y).loc[self.df('adm0', y).iso3==code,'area_km2'].sum()):.6f}"
                )
                # FRA coarse whole-region row: recommend exclude when finer separate ADM2 kept
                self.add(**self.detail(
                    "adm2", y, "FRA", fr.unit_id, fp,
                    overlap_group_id=group,
                    original_role=f"fra_adm2_overseas_region_{code}_coarse_duplicate",
                    overlap_granularity="adm2_aggregate_domain",
                    overlap_relation="fra_adm2_whole_region_row_vs_separate_finer_adm2",
                    stat_keep_flag=0, stat_dedup_scope="global_ADM2_year_sum",
                    counterpart_row_keys=";".join(own_keys),
                    counterpart_selector=f"ADM2|{y}|{code} (all rows)",
                    group_row_count=1 + len(own),
                    group_unique_unit_count=1 + int(own.unit_id.nunique()),
                    group_unique_iso3_count=2,
                    internal_duplicate_extra_rows=0,
                    attribute_evidence=attr,
                    geometry_evidence="FRA ADM0 exact WKB intersects territory all years; ADM2 geometry NOT measured; no polygon identity claim",
                    spatial_assertion="none at ADM2; domain overlap basis = measured ADM0 intersects + attribute evidence; geometry not measured",
                    notes=(
                        "Keep finer separate territory ADM2 rows (when present) for global ADM2 sum; exclude this coarse whole-region FRA row. "
                        "MYT has no separate ADM2 row, so its coarse row is kept unflagged. Statistical flag only; source rows unchanged."
                    ),
                ))
                for i, r in own.iterrows():
                    i = int(i)
                    self.add(**self.detail(
                        "adm2", y, code, r.unit_id, i,
                        overlap_group_id=group,
                        original_role=f"separate_overseas_adm2_{code}_finer_keep",
                        overlap_granularity="adm2_aggregate_domain",
                        overlap_relation="separate_finer_adm2_overlaps_fra_coarse_adm2_row",
                        stat_keep_flag=1, stat_dedup_scope="global_ADM2_year_sum",
                        counterpart_row_key=fkey, counterpart_row_keys="",
                        counterpart_selector=f"ADM2|{y}|FRA|{fr.unit_id}",
                        group_row_count=1 + len(own),
                        group_unique_unit_count=1 + int(own.unit_id.nunique()),
                        group_unique_iso3_count=2,
                        internal_duplicate_extra_rows=0,
                        attribute_evidence=attr + f"; this_unit_area={float(r.area_km2):.6f}",
                        geometry_evidence="FRA ADM0 exact WKB intersects territory all years; ADM2 geometry NOT measured; no polygon identity claim",
                        spatial_assertion="none at ADM2; domain overlap basis = measured ADM0 intersects + attribute evidence; geometry not measured",
                        notes="Keep finer separate ADM2 row for global ADM2 sum; exclude coarse FRA row; original package unchanged.",
                    ))

    def build(self):
        self.usa_adm0()
        self.usa_adm1()
        self.usa_adm2()
        self.fra_adm0()
        self.fra_adm1()
        self.fra_adm2()
        return self.rows


def annotate_limits(rows):
    """Add machine-readable, conservative area/de-dup limits.

    ``stat_keep_flag`` is an ENTITY-DOMAIN de-duplication suggestion for a
    fixed level, never an instruction to subtract a whole component from an
    area sum.  ADM0 geometry ratios are only the measured values available;
    FRA 2010-2025 full ratio was not re-measured (only intersects/centroid),
    so those rows conservatively carry not_measured + retain residual.  For
    all ADM1/ADM2 rows geometry was not measured: no area subtraction or
    same-geometry assertion is permitted.
    """
    for r in rows:
        lvl = r["level"]; group = r["overlap_group_id"]
        y = int(r["snapshot_year"]); iso = r["iso3"]
        ratio = None
        scope = "not_measured_ADM1_or_ADM2"
        if lvl == "ADM0":
            if group.startswith("US_ADM0_TERRITORIES|"):
                if iso == "USA":
                    ratio = min(USA_ADM0_GEOM_RATIO[y].values())
                    scope = "ADM0_min_across_nested_components"
                elif iso in USA_TERRITORIES:
                    ratio = USA_ADM0_GEOM_RATIO[y][iso]
                    scope = "ADM0_single_component"
            elif group.startswith("FRA_ADM0_OVERSEAS|"):
                if y == 2000:
                    if iso == "FRA":
                        ratio = min(FRA_ADM0_GEOM_RATIO_2000.values())
                        scope = "ADM0_min_across_nested_components"
                    elif iso in FRA_OVERSEAS:
                        ratio = FRA_ADM0_GEOM_RATIO_2000[iso]
                        scope = "ADM0_single_component"
                else:
                    ratio = None
                    scope = "not_measured_full_ratio_2010_2025_only_intersects_checked"
        r["stat_dedup_scope"] = "entity_domain_dedup_only"
        r["keep_flag_meaning"] = "entity_domain_keep_flag_only_not_area_sum"
        r["measured_ratio_scope"] = scope
        if lvl != "ADM0":
            r["measured_area_overlap_ratio"] = "not_measured"
            r["uncovered_area_fraction"] = "not_measured"
            r["area_dedup_rule"] = "geometry_unmeasured_no_area_dedup_assertion"
            r["residual_area_disposition"] = "no_geometry_measurement_do_not_adjust_area"
            r["stat_dedup_limit"] = (
                "entity-domain flag only; ADM1/ADM2 geometry NOT measured -> "
                "no area subtraction, no spatial-equality assertion; preserve residual area"
            )
        elif ratio is None:
            r["measured_area_overlap_ratio"] = "not_measured"
            r["uncovered_area_fraction"] = "not_measured"
            r["area_dedup_rule"] = (
                "partial_or_unmeasured_adm0_overlap; do_not_subtract_full_component; "
                "compute_geometry_union_or_subtract_measured_intersection"
            )
            r["residual_area_disposition"] = "retain_unmeasured_residual_do_not_drop_full_component"
            r["stat_dedup_limit"] = (
                "entity-domain flag only; full ADM0 ratio NOT measured for this year "
                "(2000 FRA ratios 0.935152-0.999510; intersects all years, covers=false); "
                "do NOT drop full component; exact area requires geometry union/measured intersection"
            )
        else:
            res = max(0.0, 1.0 - ratio)
            r["measured_area_overlap_ratio"] = f"{ratio:.6f}"
            r["uncovered_area_fraction"] = f"{res:.6f}"
            if ratio >= 0.999999:
                r["area_dedup_rule"] = "measured_adm0_overlap_ratio_1.0; subtract_measured_intersection_or_union"
                r["residual_area_disposition"] = "measured_full_area_overlap_residual_0.000000"
                r["stat_dedup_limit"] = (
                    f"entity-domain flag only; measured ADM0 overlap ratio={ratio:.6f}; residual={res:.6f}; "
                    "exact area must still use geometry union or subtract measured intersection"
                )
            else:
                r["area_dedup_rule"] = (
                    "measured_adm0_partial_overlap; do_not_drop_uncovered_remainder; "
                    "compute_geometry_union_or_subtract_measured_intersection"
                )
                r["residual_area_disposition"] = f"retain_residual_{res:.6f}_do_not_drop"
                r["stat_dedup_limit"] = (
                    f"entity-domain flag only; measured ADM0 overlap ratio={ratio:.6f}; residual={res:.6f}; "
                    "do NOT drop uncovered remainder; exact area requires geometry union or subtract measured intersection"
                )
        # make notes wording match the renamed scope (never "year_sum")
        for old, new in (
            ("fixed-level global ADM0 sum", "entity-domain ADM0 dedup (not an area sum)"),
            ("fixed-level global ADM1 sum", "entity-domain ADM1 dedup (not an area sum)"),
            ("fixed-level global ADM2 sum", "entity-domain ADM2 dedup (not an area sum)"),
            ("global ADM0 sum", "entity-domain ADM0 dedup"),
            ("global ADM1 sum", "entity-domain ADM1 dedup"),
            ("global ADM2 sum", "entity-domain ADM2 dedup"),
        ):
            r["notes"] = r["notes"].replace(old, new)
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--slim-dir", required=True,
                    help="directory with cached non-geometry extracts adm{0,1,2}_{year}.parquet")
    ap.add_argument("--out", required=True, help="output CSV path")
    args = ap.parse_args()
    frames = load_frames(Path(args.slim_dir))
    rows = Builder(frames).build()
    rows = annotate_limits(rows)
    # deterministic ordering: year, level, iso3, source_row_index, group
    level_order = {"ADM0": 0, "ADM1": 1, "ADM2": 2}
    rows.sort(key=lambda r: (int(r["snapshot_year"]), level_order[r["level"]],
                             str(r["iso3"]), int(r["source_row_index"]), str(r["overlap_group_id"])))
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_name(out.name + ".tmp")
    with open(tmp, "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS, lineterminator="\n")
        w.writeheader()
        for r in rows:
            w.writerow(r)
    try:
        os.replace(tmp, out)
    except PermissionError:
        # Some network/Windows shares deny replacing an open target.  Fall back
        # to an in-place overwrite so the published CSV still updates.
        with open(out, "wb") as f:
            with open(tmp, "rb") as rf:
                while True:
                    chunk = rf.read(1024 * 1024)
                    if not chunk:
                        break
                    f.write(chunk)
        try:
            os.remove(tmp)
        except OSError:
            pass
    kept = sum(1 for r in rows if str(r["stat_keep_flag"]) == "1")
    drop = sum(1 for r in rows if str(r["stat_keep_flag"]) == "0")
    groups = len({r["overlap_group_id"] for r in rows})
    print(f"WROTE {out} rows={len(rows)} groups={groups} stat_keep_1={kept} stat_keep_0={drop}", flush=True)


if __name__ == "__main__":
    main()
