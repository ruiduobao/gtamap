#!/usr/bin/env python3
"""Build localized static country pages and the stable API from release metadata."""
import argparse
import csv
import io
import json
import re
from pathlib import Path

import directory
import profiles as profile_loader
import render
import sitemap
from country_i18n import (LANGS, LICENSE_ID, LICENSE_NOTE, LICENSE_URL, SITE, YEAR_BASIS_NOTE,
                          YEAR_PROVENANCE_URL, directory_url, page_url)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source-root', required=True, type=Path)
    parser.add_argument('--output-root', required=True, type=Path)
    args = parser.parse_args()
    source = args.source_root.resolve(strict=True)
    output = args.output_root.resolve()
    if not source.is_dir():
        parser.error('source-root must be a directory')
    if source == output:
        parser.error('output-root must differ from source-root')
    output.mkdir(parents=True, exist_ok=True)
    if not output.is_dir():
        parser.error('output-root must be a directory')

    release_version, profiles = profile_loader.load_profiles(source)
    entries = []
    seen = set()
    for profile in profiles:
        iso = profile.get('iso3')
        if not isinstance(iso, str) or not re.fullmatch(r'[A-Za-z]{3}', iso, flags=re.ASCII):
            raise ValueError(f'invalid ISO3: {iso!r}')
        slug = iso.lower()
        if slug in seen:
            raise ValueError(f'duplicate ISO3: {iso}')
        if 'schema_version' in profile:
            raise ValueError(f'profile contains reserved schema_version: {iso}')
        if (profile.get('page_url') != page_url(iso, 'en') or
                profile.get('api_url') != f'/api/v1/countries/{slug}.json'):
            raise ValueError(f'profile has inconsistent country URLs: {iso}')
        seen.add(slug)
        entries.append((slug, profile))

    def write(relative, content):
        target = output.joinpath(*relative.split('/'))
        if not target.resolve().is_relative_to(output):
            raise ValueError(f'output path escapes output-root: {relative}')
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding='utf-8', newline='\n')

    def json_text(value):
        return json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + '\n'

    def prepare_country_csvs():
        """Write country-scoped source/coverage/provenance CSVs and link maps."""
        specs = (
            ('open-data/v1.1-source-terms.csv', 'source', '-source-terms.csv'),
            ('open-data/v1.1-country-year-coverage.csv', 'coverage', '-year-coverage.csv'),
            ('open-data/v1.1-country-year-provenance.csv', 'provenance', '-year-provenance.csv'),
        )
        links = {profile['iso3'].upper(): {} for _, profile in entries}
        for relative, key, suffix in specs:
            path = source / relative
            if not path.is_file():
                continue
            with path.open(encoding='utf-8-sig', newline='') as stream:
                reader = csv.reader(stream)
                header = next(reader, None)
                if not header or 'iso3' not in header:
                    continue
                iso_index = header.index('iso3')
                rows_by_iso = {iso: [] for iso in links}
                for row in reader:
                    if len(row) > iso_index and row[iso_index] in rows_by_iso:
                        rows_by_iso[row[iso_index]].append(row)
            for iso, rows in rows_by_iso.items():
                buffer = io.StringIO()
                writer = csv.writer(buffer, lineterminator='\n')
                writer.writerow(header)
                writer.writerows(rows)
                relative_out = f'open-data/countries/{iso}{suffix}'
                write(relative_out, buffer.getvalue())
                links[iso][key] = '/' + relative_out
        for _, profile in entries:
            profile['_csv_links'] = links.get(profile['iso3'].upper(), {})

    prepare_country_csvs()

    # The English URLs are the x-default compatibility routes; the other eight
    # locales have distinct, canonical country paths and reciprocal hreflang.
    for locale in LANGS:
        write(directory_url(locale) + 'index.html', directory.render_directory(release_version, profiles, locale))
        for slug, profile in entries:
            write(page_url(profile['iso3'], locale).lstrip('/') + 'index.html',
                  render.render_country(profile, locale))

    license_fields = {
        'license': LICENSE_URL,
        'license_id': LICENSE_ID,
        'license_note': LICENSE_NOTE,
        'attribution_url': SITE + '/docs/en/attribution',
    }
    year_fields = {
        'year_basis': YEAR_BASIS_NOTE,
        'year_provenance': YEAR_PROVENANCE_URL,
    }

    countries = []
    for slug, profile in entries:
        countries.append({
            'iso3': profile['iso3'], 'name': profile['name'],
            'name_zh': profile['name_zh'], 'entity_type': profile['entity_type'],
            'page_url': profile['page_url'], 'api_url': profile['api_url'],
        })
        public_profile = {key: value for key, value in profile.items() if not str(key).startswith('_')}
        write(f'api/v1/countries/{slug}.json',
              json_text({'schema_version': '1.0', **public_profile, **license_fields, **year_fields}))
    write('api/v1/countries.json', json_text({
        'schema_version': '1.0', 'release_version': release_version,
        **license_fields, **year_fields,
        'count': len(countries), 'countries': countries,
    }))
    sitemap.write_sitemap(source, output, profiles)


if __name__ == '__main__':
    main()
