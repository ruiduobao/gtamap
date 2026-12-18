# GTAmap Cloudflare Pages 发布脚本

本目录是 GTAmap 站点（Cloudflare Pages Direct Upload 项目 `gtamap`）的最小可重复 staging / 配置 / 本地预览 / 部署入口。与 `scripts/build_community_baseline.py`、`community/`、`cloudflare/`、`functions/` 等基线/API/UI 文件完全分离；本目录的脚本不改写它们，也不做 R2 写入或 Cloudflare 账号/绑定 API 写入。

## 文件

| 文件 | 用途 |
|---|---|
| `build_pages_stage.ps1` | 组装独立 release 根：静态白名单、正式数据小文件、可选基线、显式应用清单、校验、审计清单 |
| `deploy_pages.ps1` | 生成 `wrangler.json`、本地受控预览、预览/生产部署、部署列表、下载现有项目配置 |
| `pages_config.py` | 合并现有设置与 D1 绑定，生成相对路径的 `wrangler.json`；拒绝生产/预览共用 DB |
| `check_baseline.py` | 基线静态准入：版本、availability、manifest、SHA-256、25 MiB/文件数限制 |
| `verify_release.py` | 发布目录校验：必需静态路径、文档/open-data、data 路径、路由隔离、基线、审计一致性、SHA-256 清单 |
| `wrangler.pages.template.json` | 独立 Pages 配置模板（不含账号、ID 或密钥） |
| `_headers` / `_routes.json` | 已验证 `_headers` 模板与仅匹配 `/api/community/*` 及精确 `/api/auth/callback/github` 的路由模板 |
| `release_include.txt` | 显式应用/迁移与已审核运行时资产清单（需存在于已提交源码树，缺失即失败）；不递归抓取未跟踪文件 |

`build_pages_stage.ps1` 输出结构（整个目录可复制到另一个临时目录后继续使用）：

```
<OutputRoot>/
  dist/                     # 仅此目录作为 Pages 静态资产上传
  functions/                # 仅显式清单列出的 /api/community 入口
  cloudflare/community/     # 仅显式清单列出的函数依赖模块（含 migrations 供 D1 迁移）
  release-info.json         # 发布溯源与校验期望（在 dist 外，不上传）
  dist-sha256.txt           # dist 全量 SHA-256（在 dist 外，不上传）
```

`wrangler.json` 由 `deploy_pages.ps1` 生成在 release 根（`dist/` 外），不会被当作静态资产上传；不要提交生成后的配置（可能含当前项目设置）。

## 静态与数据边界

- 静态文件只来自 Git 跟踪的公开白名单：
  - 根级 `*.html` 与公开元数据/许可/发现文件（`index.html`…、`catalog.json`、`dataset.json`、`citation.*`、`CITATION.cff`、`LICENSE`、`README.md`、`DATA_RIGHTS.md`、`THIRD_PARTY_NOTICES.md`、`robots.txt`、`sitemap.xml`、`llms.txt`、`favicon.*`、`_headers`）；
  - `assets/**` 中的公开扩展名（`.js .css .svg .png .jpg .jpeg .webp .gif .ico .woff .woff2 .ttf .otf .wasm .json .geojson .txt` 与 `assets/vendor/**` 下的 LICENSE 文件）；`.map`、`.bak*`、隐藏文件和源脚本一律不进入 dist；地图新增的同源 vendored 文件（`assets/vendor/maplibre-gl/*`、`assets/vendor/pmtiles/*`）、可选公开脚本 `assets/js/svg-basemap.js` / `assets/js/global-adm0-geometry.js`、`assets/data/raw-geometry/v1/*.json`、`assets/data/feature-provenance/v1/<ISO3>.json`、`assets/data/global-adm0/v1/*.json`、`assets/data/global-detail-policy.json` 等已提交公开资产由同一条资产白名单规则接收；`assets/**.mjs` 不在自动扩展名白名单内，只有作为已审核的必要运行时文件显式列入 `release_include.txt` 时才进入 dist；
  - `docs/**` 的 72 个 HTML 静态文档与 8 个 Markdown（含 `制图标准与边界政策.md`）；
  - `open-data/` 的公开清单（`v1.1-assets.csv`、`v1.1-country-packages.csv`、`v1.1-release-members.csv`、`v1.1-source-terms.csv`、年度两份 `v1.1-country-year-coverage.csv` 与 `v1.1-country-year-provenance.csv`、可选研究审计 `v1.1-unit-identity-audit.csv` / `v1.1-geometry-quality.csv` / `v1.1-temporal-quality.csv`、可选 `v1.1-global-adm1-corrections.csv`（存在且被 Git 跟踪时纳入）及 `us-census/README.md`、`MANIFEST.csv`；`open-data/us-census` 的 40 MB 研究数据包不进入 Pages，避免突破 25 MiB 单文件限制）；
  - 根级 `data/` 六个轻量元数据（`stats.json`、`index.json`、`manifest.csv`、`country_manifest.csv`、`country_zip_contents.json`、`events_summary.csv`）。
  - 根级 API 发现文件 `openapi.json` 与 `api.md` 在存在时纳入静态白名单（旧发行缺失二者仍可通过校验）；`_headers` 为其设置 `application/json` / `text/markdown`、匿名 CORS，并在既有 `Link` 头加入 `rel="service-desc"` / `rel="service-doc"`。
- `scripts/`、`community/`、`cloudflare/`、`functions/` 在源码树内不进入 `dist/`；SQLite、`.sql`、`.env`、`.key`、`.pem`、`credentials*`、`.bak`、`.map`、日志/临时目录由校验器拒绝。
- 传入 `-DataSourceRoot` 时只复制正式数据根中已有且必要的小文件：
  - 六个元数据必须与 Git 跟踪副本逐字节一致（校验 SHA-256）；
  - `data/all_events.csv`、`data/pmtiles/index.json`；
  - `data/web/` 中所有 `.geojson`/`.json` 且单文件 ≤25 MiB 的现有网页层（含四年 ADM0 与 `events_summary.json`；超限文件记录在 `release-info.json`，例如 `data/web/global_adm1_2025.geojson` 不复制）；
  - 可用 `-ExtraPmtiles`（相对于数据根）显式补入 ≤25 MiB 的预览瓦片：正式预览建议同时加入 `pmtiles/map/adm0_2025.pmtiles`（4,178,565 B）与 `pmtiles/map/adm1_2025.pmtiles`（13,258,759 B，保证 2025 ADM1 在预览可显示）；不写 R2、不改 R2 CORS。162,862,622 B 的 `web/global_adm1_2025.geojson` 明确不进入 Pages 包。
  - `-DataSourceRoot` 省略时只得到轻量元数据 staging，不复制 `data/web`、`all_events.csv` 或 `pmtiles/index.json`，避免从旧主站仓库整树盲拷数据。
- 不修改 R2；现有 `data/packages/v1.1/...` 路径与下载页链接保持不变。

### 基线静态准入

`-BaselineRoot` 显式传入（即基线生成命令 `--out` 指定的**新的基线目录**），才会复制到 `dist/data/community-baseline/v1.1/`。准入检查 `check_baseline.py` 验证：

- `availability.json` / `manifest.json` 的 `version == v1.1`、`storage.url_base == /data/community-baseline/v1.1/`；
- availability matrix 与 manifest layers 完整对应、每层有文件；
- `SHA256SUMS` 覆盖全部文件且逐个重算匹配；
- 单文件 ≤25 MiB、总文件数 ≤20,000。

不满足即失败；脚本不会从主站 `data/` 猜测或整树复制旧基线。`--require-full` 检查用于生产（要求 ADM0/ADM1 四个锚点完整且至少一个完整 ADM2 层；预览可用部分预检结果）。

基线产物可复算入口（需 Python 与 **Shapely 2.x**；脚本拒绝覆盖既有输出目录，请使用全新目录）：

```powershell
python -I -B scripts/build_community_baseline.py `
  --data-root '<v1.1 正式数据根>' `
  --out '<新的基线目录>'
```

生成完成后，将 `<新的基线目录>` 直接传给发布命令的 `-BaselineRoot`（该目录应包含 `availability.json`、`manifest.json`、`SHA256SUMS` 等）；不要复用既有目录或把基线输出放进站点仓库根目录。

### Equal Earth 投影制件（`-EqualEarthRoot`）

地图使用 WGS 84 / Equal Earth Greenwich（`EPSG:8857`）原生分块瓦片。投影清单为 Git 跟踪的 `assets/data/equal-earth/v1/index.json`（按静态资产白名单发布到 `/assets/data/equal-earth/v1/index.json`）；固定大小分块是显式新制件，必须通过 `-EqualEarthRoot <新的制件根>` 传入，不得放进站点仓库。

- 特性门控：`map.html` 引用 `assets/js/equal-earth*.js`（或该运行时已被 Git 跟踪）即视为启用 Equal Earth；此时必须同时跟踪上述清单，否则 staging 直接失败，防止漏提交 manifest 却发布只能回退的空地图。当源码树跟踪了清单时，必须提供 `-EqualEarthRoot`，否则 staging 失败；未跟踪清单且无 Equal Earth 运行时的旧回滚构建保持兼容。
- 准入（`verify_release.py`，staging 复制前先调用 `--equal-earth-root/--equal-earth-manifest`，复制后再全量校验）：清单顶层 `schema` 为整数 `1`、`tile_format` 为 `MVT`、`projection` 为 `EPSG:8857`、`data_version` 为 `v1.1`、`tile_grid` 为 ±20037508.342789244 方形、`tile_size=256`、`minzoom=0`、`maxzoom=8`；`files[]` 必须是完整四期 ADM0/ADM1（2000/2010/2020/2025）与 2025 七洲 ADM2（`africa asia europe north_america south_america oceania other`）的唯一身份集合，`key` 唯一。
- 分块：`chunks/<key>/<seq>.bin`，`seq` 为数组下标（允许前导零），必须为安全整数；`chunk_size=1048576`。校验每个分块大小与 SHA-256、按数组顺序拼接后的 archive SHA-256、缺失/多余/重复分块与尺寸篡改；显式根内只允许 `index.json` 与 `chunks/`，拒绝符号链接/联接点逃逸；仅复制清单引用的分块。非空 archive 必须 ≥127 字节且具备真实 PMTiles v3 头与 `PMTiles` magic（`tile_type=1` MVT）；`empty_placeholder=true` 的条目须为零字节、空 `chunks` 且 `bbox=null`；非空条目的 `bbox` 必须是真实 EPSG:4326 度（`[-180,180,-90,90]`，仅容忍 `1e-6` 浮点微差），拒绝米制与逆序。运行时与许可证：`assets/js/equal-earth.js`、`equal-earth-geometry.js`、`equal-earth-tiles.js`、`equal-earth-raster.js`、`equal-earth-map.js`、`assets/vendor/openlayers/{ol.js,ol.css,LICENSE,THIRD_PARTY_LICENSES.txt}`、`assets/vendor/polygon-clipping/{polygon-clipping.umd.min.js,LICENSE,THIRD_PARTY_LICENSES.txt}`、`assets/css/map.css` 必须存在（由既有静态资产白名单发布，不放宽白名单）。
- 发布路径：分块按 `data_version` 版本化到 `dist/data/equal-earth/v1.1/chunks/<key>/<seq>.bin`，避免未来同名分块命中旧浏览器缓存；`_headers` 为 `/data/equal-earth/*` 设置 `Content-Type: application/octet-stream`、匿名 CORS 与 `Cache-Control`，并为 `/assets/data/equal-earth/v1/index.json` 设置 JSON 头。客户端 URL 为 `/data/equal-earth/<data_version>/<chunk.path>`。

## 常用命令（PowerShell）

在站点仓库根目录执行；`-OutputRoot` 必须是新的目录（脚本拒绝覆盖已有目录，也不提供递归删除能力）：

```powershell
# 真实 staging（含正式数据小文件、完整基线、显式应用模块、默认清单含地图 vendor 资产）
# 输出放仓库同级的新目录，避免 260MB 未跟踪产物落在仓库根内
$ReleaseRoot = Join-Path (Split-Path -Parent "${PWD}") 'release_final'
$DataSourceRoot = '<v1.1 正式数据目录>'
$BaselineRoot = '<新的基线目录>'

& .\scripts\deploy\build_pages_stage.ps1 `
  -SourceRoot "${PWD}" `
  -OutputRoot "${ReleaseRoot}" `
  -DataSourceRoot "${DataSourceRoot}" `
  -BaselineRoot "${BaselineRoot}" `
  -ExtraPmtiles @('pmtiles/map/adm0_2025.pmtiles', 'pmtiles/map/adm1_2025.pmtiles')
```

脚本输出固定行 `Pages stage ready: <OutputRoot>`，并运行 `verify_release.py`；失败退出码非 0。

独立 `build.py` 冒烟输出（空目录，非完整站点树）用 `python -I -B scripts/countries/verify.py --source-root <repo> --output-root <tmp> --allow-source-fallback` 校验；严格校验（不带该参数）要求 output-root 是已铺好静态资源和 `docs/` 的完整 staging dist，由上面的 stage 脚本组装。

```powershell
# 仅校验 release 目录（不联网、不需登录）
& .\scripts\deploy\deploy_pages.ps1 `
  -Mode verify -ReleaseRoot "${ReleaseRoot}"

# 本地受控预览（仅 127.0.0.1；本地 D1 状态放在 release 目录之外）
$PreviewState = Join-Path (Split-Path -Parent "${PWD}") 'local-preview-d1-state'
$PreviewPort = 28788
& .\scripts\deploy\deploy_pages.ps1 `
  -Mode local -ReleaseRoot "${ReleaseRoot}" `
  -PreviewD1Id '<本地测试 D1 UUID（仅本机占位，远端禁止复用）>' `
  -Port "${PreviewPort}" -PersistTo "${PreviewState}"

# 预览部署（默认分支 community-online-preview；不会命中生产分支 main）
$PreviewConfig = '<已下载的当前项目 wrangler.toml 路径>'
& .\scripts\deploy\deploy_pages.ps1 `
  -Mode preview -ReleaseRoot "${ReleaseRoot}" `
  -PreviewD1Id '<预览 D1 UUID>' -ExistingConfig "${PreviewConfig}" -DryRun

# 生产部署（先 DryRun；正式执行需主审批准后加 -ApproveProduction）
& .\scripts\deploy\deploy_pages.ps1 `
  -Mode production -ReleaseRoot "${ReleaseRoot}" `
  -ProductionD1Id '<生产 D1 UUID>' -PreviewD1Id '<预览 D1 UUID>' `
  -ExistingConfig "${PreviewConfig}" -ApproveProduction -DryRun
```

`-DryRun` 只做校验、生成 `wrangler.json` 并打印将要运行的 Wrangler 命令，不调用云 API。`-Mode preview` / `production` 在生成配置前还会调用 `verify_release.py`；生产模式额外要求 `-ApproveProduction`、分支为 `main`、源码工作树干净（必须由已审查的干净提交构建；未提交/未跟踪文件不进入生产包，`-AllowDirtySource` 不豁免生产）、完整基线、Functions 与生产/预览两个不同 D1 ID。`-StaticOnly` 仅用于不含 Functions 的静态 release 应急/夹具，release 内含 Functions 时直接拒绝。

## 从现有项目保留设置并生成配置

Cloudflare 官方文档说明：现有 Pages 项目支持 `wrangler pages download config <project>`；配置文件成为部署配置源后，匹配的 dashboard 字段变为只读并由文件决定。为了让发布配置保留当前设置（兼容日期 `2026-09-27`、兼容 flags、现有 vars/其他绑定等），主审在有登录态的终端执行一次：

```powershell
# 在一个全新的空目录执行；命令写入该目录的 wrangler.toml
wrangler pages download config gtamap
```

将下载的 `wrangler.toml` 路径通过 `-ExistingConfig` 传给 `deploy_pages.ps1`。生成的 release 根 `wrangler.json` 使用相对 `pages_build_output_dir: "./dist"`，合并保留现有设置，并注入：

- 顶层 `d1_databases` 的 `COMMUNITY_DB` 绑定 → 生产 D1（`ProductionD1Id` 或现有配置中的对应项）；
- `env.preview.d1_databases` 的**同名** `COMMUNITY_DB` 绑定 → 独立预览 D1（`PreviewD1Id` 或现有配置中的对应项）；
- 若配置已有 `env.production` 块，同时保证其中的 `COMMUNITY_DB` 指向生产 D1；
- 合并后的 D1 条目带有 `"migrations_dir": "cloudflare/community/migrations"`，便于主审在发布的 release 根内执行本地/远端迁移。

`pages_config.py` 强制：
- 生产与预览 D1 ID 必须不同；缺失且无现有配置时按模式失败；
- 不写死账户 ID、API token、D1 UUID；UUID 仅从 CLI 参数或已下载现有配置注入；
- placeholder 未替换即失败。

生产 D1 `gtamap-community` 的建库/迁移确认、预览库 `gtamap-community-preview` 与生产库隔离，均由主审在批准生产前复核；本脚本不创建数据库、不改账户计费、不写 R2。

## 本地受控预览与多人编辑验收

- `-Mode local` 使用已安装的 Wrangler（默认复用 `../toolchain/node_modules/.bin/wrangler*.cmd`，可用 `-WranglerPath` 覆盖）运行 `wrangler pages dev ./dist --ip 127.0.0.1 --port <Port> --persist-to <PersistTo>`；不需要 Cloudflare 登录。
- 本地模式会在 release 根生成仅用于本机的 `wrangler.json`（顶层绑定使用传入的预览 D1 ID 占位），并在 `PersistTo` 执行 `wrangler d1 migrations apply COMMUNITY_DB --local --persist-to <PersistTo> --force`；不会连接远端 D1。**本地临时 D1 UUID 与本地 `PersistTo` SQLite 仅用于本机测试，不是远端数据库身份，禁止用于远端绑定、迁移或复用；远端绑定只能来自主审提供的已确认参数或当前项目配置。**
- 受控范围：仅监听 loopback `127.0.0.1`；本地 D1 状态放在 release 目录之外，避免污染 release/静态资产与仓库；验收完停止进程即可。
- 已知本机 workerd 限制：`wrangler pages dev` 对静态 `dist/data/pmtiles/map/*.pmtiles` 的 `Range: bytes=...` 返回 HTTP 200 chunked 全量内容而非 206；生产数据子域此前已核验的 Range 206 证据不受影响，真实 HTTPS 预览上的静态 Range 需等远端预览验收判定；不得为模拟器修改生产 R2 路径。
- 页面验收建议：
  1. `curl.exe -s http://127.0.0.1:28788/api/community/status` 返回 `application/json`，`community.storage.binding == "COMMUNITY_DB"`；
  2. 打开 `http://127.0.0.1:28788/map.html`、`/community.html`、`/docs/zh/attribution.html`、`/open-data/v1.1-assets.csv` 与四年 ADM0 GeoJSON；
  3. 浏览器两个独立会话（不同本地账号）各自 `POST /api/community/register` 后登录，编辑不同/同一单元验证历史、冲突、幂等与只读边界；CHN/TWN 保持只读；
  4. 确认静态页面不触发 Functions（`_routes.json` 仅 include `/api/community/*`），API 身份/写入响应由 Functions 自身设置 `Cache-Control: no-store`（`_headers` 仅约束静态响应，不能替代 Functions 响应头）。
- 本机 `curl` 访问 `/api/community/status` 若返回 JSON，证明本地 workerd + D1 + 静态基线同根装配可用。预览部署的 HTTPS 验收由主审执行：预览分支上的 `/api/community/status` 必须是本次 Functions 返回的 JSON，而不是静态 HTML/404。
- 同源地图一致性验收：预览包含四年 ADM0 GeoJSON 原字节（`data/web/global_adm0_{2000,2010,2020,2025}.geojson`）；2025 ADM1 的 `13,258,759 B` PMTiles 与 ADM0 2025 的 `4,178,565 B` PMTiles（<25 MiB 时）用于预览；`162,862,622 B` 的 `web/global_adm1_2025.geojson` 绝不进入 Pages。

## 预览 / 生产 D1 绑定隔离

- `-Mode local`、`-Mode preview`：要求预览 D1 (`PreviewD1Id` 或现有 `env.preview` 配置)；部署 branch 不能等于项目 `production_branch`（`main`），默认 `community-online-preview`。配置的 `env.preview.COMMUNITY_DB` 指向独立预览库。若同时传生产 ID，生成器仍拒绝两者相同。
- `-Mode production`：分支必须是 `main`，必须显式 `-ApproveProduction`；要求顶层生产绑定与 `env.preview` 预览绑定都存在且 ID 不同；`-AllowPartialBaseline` 默认关闭，即要求完整基线；源码工作树必须干净（仅从已审查的干净提交构建，未跟踪/未提交文件不入包）。`-AllowDirtySource` 保留兼容但不再绕过生产干净源码检查。
- 本地预览请求只命中本地测试 D1；**所有会写数据库的 API 测试仅限本机本地 D1 或远端隔离的 preview 部署**（`community-online-preview` 分支 → `env.preview` 独立预览库）。**生产部署仅做只读巡查**（GET / 静态路径 / `/api/community/status` 等只读入口），不在生产或生产 D1 上执行写入/注册/编辑操作；生产写入 API 不做“最终发布核验”。本脚本本身不执行写 API。
- 预览与生产 D1 不得共用：`pages_config.py` 与 `deploy_pages.ps1` 拒绝两端 database_id 相同；预览分支不得等于 `main`；远端预览/生产绑定由主审提供并复核，本地临时 UUID 不复用。

## Functions / D1 必要配置（Cloudflare 官方文档核对）

- 使用 Wrangler 4.x（本机已安装并验证版本 `4.173.1`）。Direct Upload 的 Functions 必须由 Wrangler 部署（Dashboard 拖拽不编译 `functions/`）；`functions/` 必须位于执行 `wrangler pages deploy` 的当前工作目录根，本脚本从 release 根运行，并只复制 `release_include.txt` 显式列出的 `functions/api/community/...`、精确新登录回调 `functions/api/auth/callback/github.js` 与 `cloudflare/community/...`（含新增 feedback/github 路由、`schema-init.js`、`feedback_files.js` 及 `0001`–`0004` 迁移；测试文件不进入包；SQL 迁移仅保留在 release 根供迁移命令使用，绝不进入 `dist/`）。未提交/未跟踪文件不会进入正式构建；正式构建只从已提交的干净提交生成。
- Pages 配置必须包含顶层 `name`、`pages_build_output_dir`、`compatibility_date`；本项目使用 `2026-09-27`。JSON/JSONC 与 TOML 均受支持（Wrangler 3.91+）；生成 `wrangler.json` 可被 Wrangler 发现并优先读取。Pages 配置文件不支持 `--env` 部署：
  - production 分支：`wrangler pages deploy ./dist --project-name gtamap --branch main` → 项目 top-level 配置；
  - preview 分支：`--branch community-online-preview` → `env.preview` 配置。
- D1 binding：`COMMUNITY_DB`。Pages Functions 使用 `env.COMMUNITY_DB`；`env.preview` 与顶层都必须显式给出同名 `d1_databases`，因为 D1 绑定不可继承。
- `_routes.json`：位于静态输出根 `dist/_routes.json`；`{ "version": 1, "include": ["/api/community/*", "/api/auth/callback/github"], "exclude": [] }` 保证只有 `/api/community/*` 与精确 canonical 登录回调 `/api/auth/callback/github` 调用 Functions，静态页面/数据读取不消耗 Functions 免费请求。`verify_release.py` 只允许以 `/api/community/` 开头或等于 `/api/community` 的规则与精确 `/api/auth/callback/github`（且必须包含 `/api/community/*`），拒绝 `/api/auth/*` 等更宽 include 规则；`functions/api/auth/callback/github.js` 与该精确路由必须成对出现，其他 `/api/auth/*` 处理器路径一律拒绝。
- `_headers` 沿用旧站验证文件（安全响应头、`Link` 发现、wasm content-type、catalog/dataset/citation 头）。Functions 的用户身份/写入响应需由函数代码返回 `Cache-Control: no-store`；`_headers` 规则不覆盖 Function 响应。
- 基线静态文件由 Functions 通过 `env.ASSETS.fetch` 读取 `dist/data/community-baseline/v1.1/`；发布器只在基线通过 `availability.json`/`manifest.json`/`SHA256SUMS`/版本准入后复制。
- 预览/生产部署需要操作者的 Cloudflare 鉴权。当前本机在未登录 shell 下实测 `wrangler whoami` 返回“You are not authenticated. Please run `wrangler login`.”（退出码 0，未读取/输出任何凭据）。安全复用入口：主审在有授权的终端执行 `wrangler login` 或提供临时授权环境后运行本脚本；脚本本身不读取或保存凭据。不要创建额外账号，不更改计费方案（Pages/Workers Free + D1 免费路径）。
- D1 迁移由主审在 release 根按确认后的配置执行，例如：
  - 本地：`wrangler d1 migrations apply COMMUNITY_DB --local --persist-to <PersistTo> --force`（`-Mode local` 自动执行；按 0001→0004 顺序对本地 SQLite 增量应用 release 根内已列出的全部迁移，SQL 文件不在 `dist/`，不公开）；
  - 预览：`wrangler d1 migrations apply COMMUNITY_DB --remote --env preview`（具体由主审复核绑定与迁移文件后执行，仅指向独立预览 D1，禁止对生产 D1 做测试写）；
  - 生产：待主审确认生产 D1 与迁移后再执行 `--remote`；正式部署仅从干净已审查提交构建，生产只做只读巡验，测试写仅限本地或隔离 preview D1。本脚本不自动执行任何远端迁移。
- 可选 GitHub OAuth 登录：只有同时配置 `COMMUNITY_GITHUB_CLIENT_ID`、`COMMUNITY_GITHUB_CLIENT_SECRET`（仅 Pages secret，禁止写入仓库或日志）和 `COMMUNITY_PUBLIC_ORIGIN`（精确 HTTPS 源，生产 `https://gtamapdata.org`），并应用包含 `github_identities`/`github_oauth_states` 的 D1 迁移（`0004_github_oauth.sql`）后才可用；不要仅凭部署代码就宣称已启用。canonical 回调为 `https://gtamapdata.org/api/auth/callback/github`（`functions/api/auth/callback/github.js`，`_routes.json` 只加精确该路径）；旧 `/api/community/github/callback` wrapper 已退役，仅清除旧 `Path=/api/community/github` state cookie 并跳转 `/login?github_error=state` 让旧尝试重新开始（不交换 code、不消费 D1 state、不建会话）。`GET /api/community/github/start` 接受至多一个同站相对路径 `next`（有效回跳上限 2048 字符，安全规范化，默认 `/community`；缺失/重复/超限/不安全均回退而不返回 400），state cookie `rdb_community_github_state` 使用精确 `Path=/api/auth/callback/github`；以只读 `GET /api/community/github/status` 返回 `enabled: true` 为准。GitHub 路由仅 GET、同源、`Cache-Control: no-store` 且不发 CORS 头；非 GET 返回 405，未配置/未迁移时 start/两种回调返回 404 而 status 仍为 HTTP 200 `{enabled:false}`。公开工具与响应不记录或回显 OAuth 令牌、verifier 或密钥。

## 回滚到已知上一版本

每次回滚前，用只读列表定位候选目标，再从部署记录、授权 Dashboard 与项目配置补齐状态字段；不能沿用本文档中的固定编号，列表未暴露或查不到的不猜：

```powershell
& .\scripts\deploy\deploy_pages.ps1 -Mode list-deployments -ProjectName gtamap -Environment production -Json
```

字段来源：`list-deployments` 仅用于定位已暴露的部署 ID、短 ID、分支、来源 SHA/时间与列表状态（Wrangler CLI 不暴露 `latest_stage`）。`environment=production` 由 `-Environment production` 过滤或 Dashboard 核对。成功状态与 Functions 以授权 Dashboard 或当次部署记录为准。D1/R2 绑定以项目配置为准。仅成功且未删除的 production 部署可作为回滚目标，preview 不可。部署完成后的生产验收使用只读请求，不执行写入。示例目标统一写作 `<ROLLBACK_TARGET_ID>`（短 ID `<ROLLBACK_SHORT_ID>`，SHA `<ROLLBACK_COMMIT_SHA>`），实际值以上述来源为准，不使用占位符执行。

回滚方式：

1. **Cloudflare Pages Dashboard 回滚（推荐）**：Workers & Pages → `gtamap` → Deployments → 用列表得到的 ID/分支定位 production 部署，并以 Dashboard 显示的成功状态与 Functions 为准 → 选择 “Rollback to this deployment”。回滚不会撤销 D1/R2 等绑定资源的状态；生产 D1 与 preview D1 相互独立，回滚前须按项目配置确认绑定边界。
2. **API（由主审使用授权令牌执行）**：`POST https://api.cloudflare.com/client/v4/accounts/{account_id}/pages/projects/gtamap/deployments/<ROLLBACK_TARGET_ID>/rollback`（Pages Write 权限）。本脚本不处理令牌、不执行该写操作。
3. **重部署已知旧版本**：用旧 commit 重新执行 `build_pages_stage.ps1` 得到新的 release 目录，再按同样 `deploy_pages.ps1 -Mode production` 流程部署。公开源码的 `4de55e6` 提交可作为静态基线夹具复核。

可回滚目标以项目当前实际列出的 production 部署及部署记录为准；已删除或列表查不到的部署不能作为回滚目标。

## 生产运维状态

- 本脚本无默认 Mode，必须显式指定：`verify` 仅本地校验 release root（无网络），`list-deployments` 只读列出部署（需既有 Wrangler 登录态，无写操作）；远端部署、绑定与迁移需主审在已授权终端按既定门禁执行。
- 生产阶段以只读巡查为限，不自动写生产 D1/R2，不自动执行回滚；回滚目标每次按上一节从实际部署列表与记录读取。
