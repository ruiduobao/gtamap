/*!
 * Same-origin entry point for the GTAmap GeoParquet geometry reader.
 *
 * Pinned vendored dependencies (see package.json and LICENSE-*.txt):
 *   - hyparquet 1.35.2 (MIT)
 *   - fzstd 0.1.1 (MIT, Copyright (c) 2020 Arjun Barrett)
 */
export { readColumn } from './hyparquet-1.35.2/src/column.js'
export { parquetMetadata } from './hyparquet-1.35.2/src/metadata.js'
export { decompress as fzstdDecompress } from './fzstd-0.1.1/esm/index.mjs'
