# Cloudflare community D1 维护指南

本指南覆盖审核者（`feedback_admins`）的手工授予/撤销、本地隔离验证与生产只读核查。不要通过公开 API、环境变量、用户名/邮箱规则或默认数据行授予审核权限。

## 实际 D1 列定义（以迁移为准）

- `users`（`migrations/0001_init.sql`）：`id INTEGER PRIMARY KEY AUTOINCREMENT`、`username TEXT NOT NULL`、`username_key TEXT NOT NULL UNIQUE`、`password_hash`、`created_at`。`id` 是数字主键；`username` 是公开显示名（公开 handle，不是邮箱）。
- `feedback_admins`（`migrations/0003_feedback.sql`）：`user_id INTEGER PRIMARY KEY`、`created_at TEXT NOT NULL`。**没有** `username`、邮箱、角色、通配符或默认 `0` 行；应用仅按会话中的数字 `users.id` 查询本表。
- 审核权限只在首次正常反馈写入（`POST /api/community/feedback` 或 `POST .../uploads`）时由运行期 `schema-init.js` 建表，或由迁移 `0003` 创建；审核读取端点不会建表。

## 授予/撤销前核实（缺一不可）

1. **核实环境与授权**：操作前须确认目标环境（本地隔离 / preview / production）、目标配置、D1 绑定 `COMMUNITY_DB` 一致且已获得相应授权（由环境或数据所有者确认）；本地路径不得指向共享状态，preview 与 production 的 D1 不得混用。本指南不自动执行任何远端操作。
2. **核实表结构**：确认 `feedback_admins`、`users` 已存在且列名与上面定义一致。反馈管理员表只需先具备适用的 `0001_init.sql` 与 `0003_feedback.sql` 依赖（`0004_github_oauth.sql` 仅用于 GitHub OAuth，与本授权无关，不强制开通）；若 `feedback_admins` 尚不存在，先应用这两项迁移，不要试图通过审核 GET 或首次请求触发建表。
3. **核实用户数字 ID 与公开名**：
   - 按公开名：`SELECT id, username, username_key FROM users WHERE username_key = lower('<public_name>');` 必须恰好返回 1 行，`id` 为正整数，且 `username` 与预期公开名一致（生成的 handle 可能是 `user_xxxxxxxx` 或 `gh_xxxxxxxx`）。
   - 若从登录邮箱定位：`SELECT u.id, u.username FROM users u JOIN email_identities e ON e.user_id = u.id WHERE e.email_key = lower('<email>');` 只取 `id`/`username`，不要把邮箱写入公开记录。**注意：`email_identities.email_verified` 默认且恒为 0，邮箱未经核验，绝不能仅凭邮箱匹配直接授予权限；必须另行通过可信渠道核实数字 ID 与公开名。**
   - 再用 `SELECT id, username FROM users WHERE id = <id>;` 复核同一行。任何 0 行、多行、类型异常或姓名不符都停止，不得猜测或批量匹配。
4. **避免默认授权**：`feedback_admins` 正常初始为空；不插入种子行、不按用户名/邮箱模糊匹配、不授予多个 ID、不设置角色列、不使用环境变量白名单。每次只为一名已核实用户写入一行。

## 手工授予（最小可审计步骤）

操作前已核实环境和授权后，仅执行一条锚定数字 ID 的语句（`created_at` 必须为 UTC ISO 秒时间，不能省略）：

```sql
INSERT INTO feedback_admins(user_id, created_at)
VALUES (<verified_numeric_id>, '<YYYY-MM-DDTHH:MM:SSZ>')
ON CONFLICT(user_id) DO NOTHING;
```

随后只读核验并保存输出：

```sql
SELECT id, username FROM users WHERE id = <verified_numeric_id>;
SELECT user_id, created_at FROM feedback_admins WHERE user_id = <verified_numeric_id>;
SELECT COUNT(*) AS total_admins FROM feedback_admins;
```

- 新授予期望 1 行；重复执行 `changes=0` 且核验已有行时视为幂等成功。
- 当前数据库没有授予/撤销审计表（`feedback_review_log` 只记录报告状态变更）。审计记录保存在变更单中：目标环境/绑定、操作者与复核人、工单/原因、UTC 时间、数字 ID、公开名、执行前后查询原始输出。不要记录邮箱、会话或令牌。

## 手工撤销

仅执行一条锚定数字 ID 的语句：

```sql
DELETE FROM feedback_admins WHERE user_id = <verified_numeric_id>;
```

- 核验 `changes=1`，再查 `SELECT user_id, created_at FROM feedback_admins WHERE user_id = <verified_numeric_id>;` 必须 0 行；`users` 行和既有会话不删除。角色到期或人员离岗后及时撤销；若 `changes=0` 先查明原因，不做无条件批量删除。
- 应用每次请求都会重新查询 `feedback_admins`，撤销在下一次审核/下载请求生效；既有会话仍可作为普通用户使用。
- 撤销同样保存变更单记录与前后查询输出。

## 本地隔离 D1 验证（真跑合成授予/撤销）

先在**专用隔离目录**中应用迁移（不要指向任何共享/远端状态），再在隔离库上执行上面的授予、撤销 SQL：

1. 依次应用审核者验证所需的 `0001_init.sql` → `0003_feedback.sql`（0004 GitHub OAuth 无关，不按需启用即可不应用；若需验证邮箱登录再加 0002）。
2. 插入合成用户（如 `synth_reviewer`、`synth_other`），确认 `feedback_admins` 初始计数为 0。
3. 用合成用户数字 ID 执行授予：断言新增 1 行、重复授予 `changes=0`、目标用户审核查询命中、未授予的另一用户查询为空、公开名与 ID 关联一致。
4. 执行撤销：断言 `changes=1`、计数回到 0、`users` 行仍为 1、重复撤销 `changes=0`。
5. 验证完成后丢弃该临时库；测试中不得使用真实用户或真实数据。

本地 Wrangler 可对独立持久化目录使用 `--local --persist-to <隔离目录>` 执行迁移与上述单条语句；不要使用 `--remote`。本指南的验证不访问网络。

## 生产只读核查

以下检查只允许 `SELECT` 或只读 GET，不执行迁移、写入、授予或撤销：

- D1 只读：`SELECT value FROM meta WHERE key = 'schema_version';`、`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('users','feedback_admins');`，以及上面的 `users`、`feedback_admins` 的单行查询，核对目标环境、数字 ID/公开名与现有授予状态。
- HTTP 只读：同源 `GET /api/community/feedback/status`（不写库、不迁移）。有效会话且环境可用、表已初始化且 `users.id` 在 `feedback_admins` 中时返回 `can_review: true`；匿名或无权限会话为 `false`，响应绝不返回邮箱。旧库尚未创建反馈表时，审核读取端点可能返回 `503 storage_unavailable`，这不代表授权成功。
- 生产环境的授予/撤销本身不是只读操作：应先在隔离库验证，并在操作前核实环境与授权后按同一 SQL 执行，随后立即用上述只读查询留档。本次复核未执行任何远端操作。

## 反馈幂等与过期保留（维护者须知）

- `feedback_idempotency(scope, key_hash, request_hash, response_json, created_at)`：主键 `(scope, key_hash)`；`scope` 为 `anon` 或 `u:<user_id>`，`key_hash` 为 `Idempotency-Key` 的 SHA-256，`request_hash` 绑定规范化请求体与 `receipt_token_hash`。`response_json` 不含令牌/联系邮箱，包含回执与附件元数据。重试在同键同体同令牌时先于配额校验返回缓存；键相同而载荷/令牌不同返回 409。**没有 TTL 或清理任务**，记录会一直保留；报告被审核后缓存中的 `status` 仍可能是 `new`。
- 待处理上传的 `expires_at` 为初始化后 86400 秒；状态 `init/uploading/ready` 过期后返回 410 `upload_expired`。清理函数仅在 `POST /api/community/feedback/uploads`（initUpload）中调用，每次最多删除 50 条过期待处理上传及其孤儿分块；没有定时任务，过期数据在下次初始化前可能继续占用容量。已附加到报告的上传 `expires_at=NULL`，随报告长期保留。
- `feedback_rate_limits`、`feedback_idempotency` 以及已提交的 `feedback_reports`/附件/`feedback_review_log` 均无自动 TTL 删除（审核日志由触发器禁止更新/删除）；`github_oauth_states` 过期行只在下次 `/start` 时清理，回调不会删除过期行。需要按隐私请求清理报告时须走人工流程，不能只依赖过期时间。
