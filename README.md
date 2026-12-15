# GTAmap 网站与社区编辑器源码

GTAmap 提供全球多年度行政区划数据。本仓库是公开网站源码、轻量元数据与可复用研究成员样例，包含前台页面、资源文件、用户文档、社区共享边界编辑器、测试和覆盖/发现生成器。

**仓库内容速览：**

- **随仓库的完整研究成员**：`open-data/us-census/` 含 4 个美国联邦属地（**PRI、ASM、GUM、MNP**）的 **12 个完整研究级成员**（每地 ADM0 / ADM1 / ADM2 各 1 个原样发布的 `.parquet`；12 个数据成员合计 **82,494,397 B、1,620 行**，逐项字节数、SHA-256、来源与许可见 [open-data/us-census/README.md](open-data/us-census/README.md)）。它们是完整已发布成员，不是索引、占位或合成数据。
- **轻量元数据即可启动；完整发行查询另需 Web 图层**：仓库内 `data/` 仅含 v1.1 轻量公开清单，可直接启动静态预览与社区编辑器轻量模式；完整发行查询（基线搜索/读取/上下文）需下载 16 项 v1.1 Web 图层（226,925,264 B）到 `data/web/`（见“本地运行”）。完整研究数据包（GeoParquet、逐国 ZIP、PMTiles）不随仓库全量分发。
- **Node 发现构建**：建议 **`jsdom@24.1.3`**（`npm install --no-save --no-package-lock jsdom@24.1.3`）运行 `scripts/build_discovery.mjs`。
- 除上述 12 个随仓库研究成员外，本仓库不包含大体积研究数据包、`data/web` 与地图瓦片、SQLite 用户数据库、旧版 `data/`、凭据或内部交接记录。

## 真实数据与许可入口

- **网站与真实数据入口**：公开网站 https://gtamapdata.org/ ｜ 地图 https://gtamapdata.org/map.html ｜ 下载页 https://gtamapdata.org/download.html ｜ 发现清单 [catalog.json](catalog.json)、[dataset.json](dataset.json)、[data/index.json](data/index.json)（公开数据基址 `https://data.gtamapdata.org/data/packages/v1.1/` 只是对象前缀，不保证可列目录）。
- **成员/资产校验清单**：
  - [open-data/v1.1-release-members.csv](open-data/v1.1-release-members.csv)：712 项解包成员的 `path`、`bytes`、`sha256`（正式完整成员依据）。
  - [open-data/v1.1-country-packages.csv](open-data/v1.1-country-packages.csv)：244 个国家/地区 ZIP 的整包 `zip_bytes`、`zip_sha256`、`download_url`。
  - [open-data/v1.1-assets.csv](open-data/v1.1-assets.csv)：69 项公开资产的 `bytes`、`canonical_url` 与 hash 证据分级——**42 项本地 whole-object SHA-256**（`local_whole_object_verified`：15 Web GeoJSON、17 PMTiles、6 顶层元数据、3 事件表、1 个全球 GeoParquet）；**15 项公网整对象流式校验**（`remote_whole_object_verified`：13 crosswalk + 2 release metadata）；**11 项全球 GeoParquet 仅发行清单摘要 + HEAD 长度匹配**（`head_length_matched_manifest_digest`，**未做远端全量下载/复算**）；**1 项许可页仅 HEAD 200、无长度/哈希**（`license_notice_head_200_no_length`）。
  - [open-data/v1.1-source-terms.csv](open-data/v1.1-source-terms.csv)：按来源聚合的 `src_id`/`src_name`/`src_license` 与行数。
  - `data/manifest.csv` 为站点轻量副本：712 项中仅 701 项有 SHA-256（11 项非 Parquet/无哈希）；[data/country_manifest.csv](data/country_manifest.csv) 提供逐国 ZIP 大小。
- **全球 GeoParquet 查找方式**：`catalog.json` 的 `files` 只有 280 项且**不列**全球 GeoParquet。12 个全球研究级对象（2000/2010/2020/2025 × ADM0/ADM1/ADM2）请从 `open-data/v1.1-assets.csv` 筛选 `category=global_geoparquet`，使用各行 `canonical_url` 获取。
- **随仓库成员与许可**：[open-data/us-census/README.md](open-data/us-census/README.md) 说明 4 地 12 个成员的来源、实测限制、许可/引用与精确复算。本站原创代码采用 **Apache-2.0**（[LICENSE](LICENSE)、[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)）；在有权授权范围内原创文档/目录/整理贡献采用 **CC BY 4.0**，第三方数据不纳入且不存在全库 CC BY。完整来源、限制与引用见 [DATA_RIGHTS.md](DATA_RIGHTS.md)、[引用与许可（中文）](docs/zh/attribution.html) / [Attribution (EN)](docs/en/attribution.html)。
- **校验口径**：国家 ZIP 用 `v1.1-country-packages.csv` 的整包 SHA-256；解包成员用 `v1.1-release-members.csv` 的 712 项 `bytes`/`sha256`；Web/PMTiles/全球等用 `v1.1-assets.csv`（其中 11 个全球 GeoParquet 仅清单摘要 + HEAD 长度，非远端全量复算）。仓库用 `.gitattributes` 对 `data/`、`assets/country-coverage.json` 与 `open-data/` 原件禁用换行转换，保持字节/哈希。

## 本地运行（无需固定盘符；克隆后默认使用仓库内相对路径）

实测环境：Python 3.12.10、Shapely 2.1.1、pytest 7.4.4、Node.js 24.3.0。建议 Python 3.10+、Node.js 20 LTS+；地图底图和 CDN 脚本需要联网。

### 1. 最短启动与两种模式

**轻量模式（克隆即可，无需下载 Web 图层）**：

```bash
# 静态预览（默认站点根=仓库，数据根=./data）
node scripts/preview_site.mjs
# 打开 http://127.0.0.1:8099/

# 社区编辑器（先建 venv 并安装依赖）
python -m venv .venv
# 按当前 shell 激活 .venv，然后：
python -m pip install "shapely>=2,<3" "pytest>=7,<9"
python -I community/server.py --host 127.0.0.1 --port 8765 --data-root ./data --db ../gtamap-community.sqlite3
# 打开 http://127.0.0.1:8765/community.html
```

- **轻量态 UI/API 行为**：仓库自带合法 v1.1 轻量元数据但缺 `data/web/` 时，服务仍严格校验 `stats.json` 版本并固定 6 个轻量清单指纹，不会编造几何。社区页可打开，显示 `Editing service unavailable — browsing is read-only.` 横幅与地图边界不可用提示，层级/保存控件禁用且不显示登录/注册入口，**不能从页面新建或修改**；`GET /api/community/status` 返回 200 且 `available=false`、`baseline_available=false`、`unavailable_reason`，`/context`、发行搜索/读取和修改发行要素返回 `503 baseline_unavailable`。静态预览只提供公开文件白名单，不含 `scripts/`、`community/`、`.git` 或 SQLite；无 `data/web` 时地图页没有 Web 几何可绘制。
- **轻量态仍需写操作时仅 API 可用**：独立社区 SQLite 可经同源 API 完成——`POST /api/community/register` 注册本地账号，`POST /api/community/changes`（`unit_id: null` + `geometry`）新建独立社区单元并读取/更新其历史；页面 UI 在轻量态不提供这些登录/编辑入口。
- **完整发行查询模式**：把 16 项 Web 图层下载到 `data/web/`（见下节）后，停服并用同一数据库重启上述命令；或把完整数据放在任意位置，用 `GTAMAP_DATA_ROOT` / `--data-root` 指定。届时地图、基线搜索/单要素/上下文、页面登录与编辑恢复。版本错误或轻量元数据指纹变化会拒绝启动。
- **静态预览与数据根**：默认数据根 `./data`，可用 `GTAMAP_DATA_ROOT` 或首个参数指定，`PORT` 指定端口；仅服务公开文件白名单（页面、`assets/`、`docs/`、`open-data/` 的 CSV/JSON/MD/parquet、根许可/权利文档、`data/` 白名单）。`data/` 白名单含轻量清单、`web/`、`pmtiles/`、`countries/`、`packages/`，以及仅当外置数据根确有文件时才提供的 `global/{year}/*.geoparquet`；否则按上文 `open-data/v1.1-assets.csv` 的 `category=global_geoparquet` / `canonical_url` 获取。它不支持 Range，地图自动回退 `data/web/` GeoJSON。
- **数据库与账号**：`--data-root` 默认仓库内 `data/`（也支持 `GTAMAP_DATA_ROOT` / `RDB_BASELINE_DATA_ROOT`）。`--db` 建议仓库外（也支持 `RDB_COMMUNITY_DB`）；省略时默认创建在仓库同级 `<仓库目录名>_community/community.sqlite3`，不依赖盘符或 cwd；运行中可能伴生 `-wal`/`-shm`，数据库不得放入站点根。服务没有管理员角色或管理员 CLI；本地账号通过 `/community.html` 或同源 `POST /api/community/register` 创建，仅监听本地回环。社区修订写入独立 SQLite 并标为未发布，不修改只读 v1.1 基线；CHN/TWN 始终只读。

### 2. 下载 Web 图层（仅完整发行查询需要）

轻量模式无需执行本节；只在需要地图 Web 图层或完整发行查询时执行。数据目录显式传入（下例 `./data`，可换其他数据根路径），共 16 项（15 个 GeoJSON 加 1 个 `web/events_summary.json`，合计 226,925,264 B）。命令在仓库根目录用 bash/Git Bash 运行（Windows 可存为临时 `.py`）：从 `open-data/v1.1-assets.csv` 取实际 whole-object SHA-256（`sha256_evidence=local_whole_object`）与字节数；已有文件即使大小相同也流式重算 SHA-256，不一致会重新下载。下载与校验按 1 MiB 流式读写，先写目标同目录临时文件，核对 `Content-Length`、字节数和 SHA-256 后 `os.replace` 原子替换；错误/中断不留下半成品或覆盖成坏文件，可重复运行。下载器用 `User-Agent` 声明项目名称和版本。已有完整 v1.1 数据的用户可以直接用 `GTAMAP_DATA_ROOT` 或 `--data-root` 指向本地数据根：

```bash
python -I - ./data <<'PY'
import csv, hashlib, os, pathlib, sys, tempfile, urllib.request

AGENT = "GTAmap-v1.1-web-downloader/1.0 (+https://gtamapdata.org/)"
root = pathlib.Path(sys.argv[1]).resolve()
with open("open-data/v1.1-assets.csv", encoding="utf-8", newline="") as fh:
    assets = [
        r for r in csv.DictReader(fh)
        if r["release_path"].startswith("web/")
        and r["sha256_evidence"] == "local_whole_object"
        and len(r["sha256"]) == 64
    ]
if len(assets) != 16 or sum(int(r["bytes"]) for r in assets) != 226925264:
    raise SystemExit("unexpected v1.1 web asset table")

for r in assets:
    rel = r["release_path"]
    dest = root / rel
    want_n, want_sha = int(r["bytes"]), r["sha256"].lower()
    if dest.is_file():
        h, n = hashlib.sha256(), 0
        with dest.open("rb") as fh:
            while chunk := fh.read(1 << 20):
                h.update(chunk)
                n += len(chunk)
        if n == want_n and h.hexdigest() == want_sha:
            continue
    dest.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=dest.name + ".", suffix=".part", dir=dest.parent)
    os.close(fd)
    tmp = pathlib.Path(tmp_name)
    try:
        h, n = hashlib.sha256(), 0
        req = urllib.request.Request(r["canonical_url"], headers={"User-Agent": AGENT})
        with urllib.request.urlopen(req, timeout=300) as resp, tmp.open("wb") as out:
            cl = resp.headers.get("Content-Length")
            if cl is not None and int(cl) != want_n:
                raise RuntimeError(f"Content-Length mismatch: {rel}")
            while chunk := resp.read(1 << 20):
                out.write(chunk)
                h.update(chunk)
                n += len(chunk)
        if n != want_n or h.hexdigest() != want_sha:
            raise RuntimeError(f"size/SHA-256 mismatch: {rel}")
        os.replace(tmp, dest)
    finally:
        tmp.unlink(missing_ok=True)

print(f"verified {len(assets)} web assets under {root / 'web'}")
PY
```

公开资产表由 `open-data/recompute_v11_assets.py` 生成/复核（用法见脚本说明；不下载大对象）。完整研究数据（逐国 ZIP 见 `v1.1-country-packages.csv`；其它资产见 `v1.1-assets.csv` 的 `canonical_url`；12 个全球 GeoParquet 见 `category=global_geoparquet`）不随仓库全量分发，可按需从下载页或上述清单获取；也可将完整数据放在任意位置，用 `GTAMAP_DATA_ROOT` 或 `--data-root` 指定。

### 3. 只读模式、备份与回滚（重跑）

**只读模式**：停止服务后设置环境变量重启，读取/历史仍可用，创建与修改返回 403。解除只读去掉该变量再用同一库重启即可（无 HTTP 解冻接口）：

```bash
RDB_COMMUNITY_FREEZE=1 python -I community/server.py --host 127.0.0.1 --port 8765 --data-root ./data --db ../gtamap-community.sqlite3
# PowerShell：$env:RDB_COMMUNITY_FREEZE='1'; python -I community/server.py ...（其余参数相同）
# 恢复正常：先停服务，Unset/Remove-Item Env:RDB_COMMUNITY_FREEZE 后按第 1 节命令重启
```

**在线备份**（运行中也可执行，放仓库外）：

```bash
python -I -c "import sqlite3; s=sqlite3.connect('../gtamap-community.sqlite3'); d=sqlite3.connect('../gtamap-community-backup.sqlite3'); s.backup(d); d.close(); s.close()"
python -I -c "import sqlite3; print(sqlite3.connect('../gtamap-community-backup.sqlite3').execute('PRAGMA integrity_check').fetchone())"
```

**回滚/恢复**：先停服务，把当前库连同可能存在的 `-wal`、`-shm` 移走留档，将备份复制为同一 `--db` 路径，再按第 1 节命令重跑（同一库与数据根）；这会放弃备份之后的提交。修订表有禁止删除触发器，没有通过 API 物理删除修订或回滚到旧版本的功能。库会绑定首次使用的 v1.1 发布指纹；若换用不同/不完整数据根会拒绝启动，须恢复原匹配数据根或使用全新数据库。回滚后检查 `PRAGMA integrity_check` 与 `http://127.0.0.1:8765/api/community/status`。

## 测试、自测与生成器

```bash
# 干净副本（未下载完整公开数据）：服务端 25 通过 / 1 跳过；基线 14 通过 / 6 跳过
python -I -B community/test_server.py
python -I -B -m pytest -q -p no:cacheprovider community/test_baseline.py
node scripts/community_i18n_test.mjs

# 外置完整 v1.1 数据只读实测（数据可由 --data-root 指定，不写入数据根）：
# 服务端 26/26 通过；基线 20 通过 / 0 跳过
GTAMAP_DATA_ROOT=/path/to/v1.1/data python -I -B community/test_server.py
GTAMAP_DATA_ROOT=/path/to/v1.1/data python -I -B -m pytest -q -p no:cacheprovider community/test_baseline.py
```

干净副本已用合成小夹具通过真实 HTTP 覆盖新建/修改/历史/冲突/幂等/冻结与数据根隔离，以及基线可用性、搜索、单要素、转义属性、并发 single-flight 和只读检查；包含 cwd 启动、默认库落在站外且 SQLite/WAL 不可经静态服务下载，以及仅含合法 v1.1 轻量元数据时的降级启动、状态、社区新建/更新/历史与 503 提示测试。轻量副本的 7 项跳过均为完整发行数据集成项：`test_baseline.py` 的 6 个 `test_real_*`（四锚点矩阵、真实非中国实体/几何质量、重复 ID、转义属性只读、并发 single-flight、不可用组合）与 `test_server.py` 的 1 个 `test_real_release_status_baseline_reads_freeze_and_static`（完整状态/上下文、真实基线经 HTTP 更新与回看、PMTiles Range）。`test_baseline.py` 的 v1.0 拒绝专项由 `test_default_root_discovery_rejects_legacy_v10_fixture`（临时站点树 + v1.0 合成夹具经 cwd/默认根无参 `Baseline()` 验证拒绝，区别于显式传参测试，不再依赖已删除的 `LEGACY_V1_0_DATA_ROOT`）覆盖并在轻量/完整模式均通过；完整数据下基线 20 passed 无跳过、服务端 26/26 通过。社区九语自测 `FAIL=0`，保留 3 个未引用键的 `WARN`。

生成器与站点数据工具：

- `scripts/build_country_coverage.py`：读取公开 v1.1 数据根生成 `assets/country-coverage.json`；默认仓库 `data/` 与 `data/manifest.csv`，可用 `--data-root`、`--release-manifest`、`--output` 覆盖；完整重生成需要逐国 ZIP。
- `scripts/build_discovery.mjs`：重新生成发现文件；需在仓库根安装建议版本 `jsdom@24.1.3`（`npm install --no-save --no-package-lock jsdom@24.1.3`），数据根默认 `./data` 或 `GTAMAP_DATA_ROOT`，需要完整 v1.1 数据与 PMTiles 清单。
- `scripts/site_data/`（详 [scripts/site_data/README.md](scripts/site_data/README.md)）：历史站点数据构建工具。**串行入口** `build_site_data.py`（web/国家 ZIP/元数据）与 `build_pmtiles.py`（PMTiles）；**并行入口** `build_site_data_parallel.py` 与 `build_pmtiles_parallel.py`（与串行同一版本绑定/预检/输出规则，支持 `--workers`/`--mem-budget`/`--report`）。共用 `common.py`，回归 `test_site_data_regression.py`；输入为 staging 形态，不是从原始边界重建全球数据的流水线。
- `scripts/community_i18n_test.mjs`：零依赖检查社区页九语词表与前端联动。

站点页面默认使用公开网站与公开数据基址；本地预览/社区服务器只解析本地路径，不写入外部站点。
