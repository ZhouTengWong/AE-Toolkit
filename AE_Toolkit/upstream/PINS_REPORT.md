# 用 SHA 复现上游（pins / fetch-upstream）说明报告

> 生成日期：2026-11-25（Windows Git Bash / Node v22.23.4 / git 2.55.0.windows.3）
> 事实源：`upstream/inventory.json`（实读，append-only 审计轨迹）、`upstream/INVENTORY.md`（实读）、`manifest.json` / `NOTICE.md` / `docs/REMOVAL_MANIFEST.md`（role 依据）。
> 本次新增 3 个文件：`upstream/pins.json`、`scripts/fetch-upstream.mjs`、`upstream/PINS_REPORT.md`。**未修改任何现有文件，未执行 `git fetch` / `git clone`，未联网下载，未安装依赖，未改动 `upstream/` 下任何克隆仓库内容。**

## 0. 一句话结论（TL;DR）

把「用完整 40 位 SHA 复现上游」从文档说法变成可执行工具：分发包只带 `pins.json`（5,980 B）+ `INVENTORY.md`，不带上克隆目录；接收方若要复现，必须**显式**运行 `node scripts/fetch-upstream.mjs --fetch`。脚本默认 `--dry-run` 只打印计划，`--verify` 只做本地只读比对，**绝不自动下载**。

## 1. 13 仓去重规则

`upstream/inventory.json` 是 **append-only 审计轨迹**，实读共 **14 条记录**（不是 13 条）。之所以要「去重」而不是直接照抄，是因为同名仓库存在多次记录：

- `adobe-skills` 有 **2 条**：
  - 第 8 条：`clone_ok = false` —— Windows 长路径（`Filename too long`）导致的**部分检出**历史记录，工作树仅 2946/2949 文件；
  - 第 14 条（补记「2026-11-25」追加）：`clone_ok = true` —— 长路径修复后 `git -c core.longpaths=true reset --hard HEAD` 的**复核记录**，工作树 2949/2949、`git status --porcelain` = 0 行。
  - 两条 `head_sha` 相同（`6974af8e…`），但按规则采用后者（`clone_ok === true`）。
- 其余 12 个仓库各 1 条，均为 `clone_ok = true`。

**去重规则**：按 `name` 分组；同名多条时优先保留 `clone_ok === true` 的那条；若同名多条都为 `true`，保留**最后追加**的一条（append-only 轨迹中越靠后越新）。去重后 **13 个唯一仓库**，`pins.json` 的 `count = 13`、`repos.length = 13`。

对应 `INVENTORY.md`：正文汇总表列 12 仓，补记 A 节追加 `ae-motion`（第 13 个唯一仓）、补记 B/D 节追加 `adobe-skills` 复核条（不新增唯一仓）。`docs/SBOM.json` / `docs/REMOVAL_MANIFEST.md:168` 亦记 `uniqueRepos:13`、「13（12 MIT + 1 Apache-2.0）」，与此处一致。

13 仓（按 inventory 首次出现顺序）：

| # | name | role | spdx |
|---|------|------|------|
| 1 | `surehand-mcp` | reference | MIT |
| 2 | `aftr` | reference | MIT |
| 3 | `fansist-mcp` | **runtime** | MIT |
| 4 | `snail-mcp` | reference | MIT |
| 5 | `kumo-mcp` | reference | MIT |
| 6 | `engine-room-mcp` | reference | MIT |
| 7 | `junkdoge-mcp` | reference | MIT |
| 8 | `adobe-skills` | reference | Apache-2.0 |
| 9 | `pouulll-extended` | reference | MIT |
| 10 | `ae-ai-starter` | reference | MIT |
| 11 | `irfanabdulhameed-mcp` | reference | MIT |
| 12 | `dakkshin-baseline` | reference | MIT |
| 13 | `ae-motion` | reference | MIT |

## 2. `pins.json` 字段含义

顶层对象：

| 字段 | 含义 |
|------|------|
| `schemaVersion` | 结构版本，当前 `1`，便于后续演进时兼容判断。 |
| `generatedAt` | 生成时刻，ISO 8601 UTC；实读 `date -u` = `2026-11-25T09:28:12Z`。 |
| `policy.spdxAllowed` | 分发许可门禁白名单 `["MIT","Apache-2.0"]`。实读 13 仓 `spdx` 集合恰为 MIT(12) + Apache-2.0(1)，全部在白名单内。 |
| `policy.note` | 说明 spdx 判定口径（仅依据 LICENSE 原文 / `package.json license` / README License 段实读，未根据仓库名推断）与「本文件不下载、不安装、不改源码」。 |
| `repos[]` | 13 个去重后的仓库对象，字段见下。 |
| `count` | `13`，与 `repos.length` 一致（实测校验通过）。 |
| `note` | 去重规则、`adobe-skills` 两条记录的取舍、role 推断依据、字段完整性与 UNKNOWN 说明。 |

每个 `repos[]` 元素：

| 字段 | 含义 |
|------|------|
| `name` | 仓库目录名，对应 `upstream/<name>/`，也是 `--only` 的参数值。 |
| `url` | 原始 `git clone` URL，取自 inventory 实读。 |
| `head_sha` | **完整 40 位小写十六进制 commit SHA**，全部实读自 inventory（由 `git rev-parse HEAD` 取得），未编造；脚本用它做 `git fetch --depth 1 origin <head_sha>` 与 `--verify` 比对。 |
| `head_date` | committer date（ISO 8601，保留原始时区偏移），实读自 inventory。 |
| `spdx` | 许可证 SPDX 标识，实读判定；`MIT` ×12、`Apache-2.0` ×1。 |
| `license_file_present` | 顶层 LICENSE 是否实读存在；13 仓均为 `true`。 |
| `role` | **推断值**（inventory.json 实读 **无 `role` 字段**，实测 `HAS_ROLE_FIELD=false`）。按既定口径：只有 `fansist-mcp` 是 `runtime`（运行时唯一基座），其余 12 仓为 `reference`。依据 `manifest.json:runtime.base = "Fansist/MCP"`、`manifest.json` 的 `runtimeBases:1 / referenceOnly:12`、`NOTICE.md:5`「运行时唯一基座」、`docs/REMOVAL_MANIFEST.md:126`「**runtime（唯一）** fansist-mcp」与 `:122`「唯一进入运行时的仍是 `fansist-mcp`；其余 12 仓为 reference」。已在 `pins.json` 的 `note` 中注明「role 为推断值，不是 inventory.json 实读字段」。 |

**缺失字段 / null / UNKNOWN**：13 仓的 `name / url / head_sha / head_date / spdx / license_file_present` 全部实读齐备，均为完整 40 位 SHA，无缺失、无 `null`、无许可证 `UNKNOWN`。故 `pins.json` 中**没有任何字段需要写 `null`**，也没有任何项被标记 `UNKNOWN`。注意：`INVENTORY.md:7,46,536` 亦记「UNKNOWN / 无 LICENSE：0 个」；`package_json_license = null` 表示**实读未找到该字段**（如 .NET 项目无 package.json），不等于许可证 UNKNOWN；`docs/CEP_EOL.md:43` 的 UNKNOWN 是 AE 27.0 的 CSXS 键号，与本清单的许可证/SHA 无关。

## 3. `scripts/fetch-upstream.mjs` 参数与行为

Node ESM（`import` / `spawnSync`），路径由 `import.meta.url` 推导，可在任意工作目录运行：

| 参数 | 行为 |
|------|------|
| 无参数 / `--dry-run` | **默认**。只打印每仓的计划（4 步命令），**不执行任何 git 命令**（`existsSync` 是纯 fs 检查）。 |
| `--verify` | 对每仓执行只读 `git -C <dir> rev-parse HEAD`，与 `head_sha` 逐仓比对，输出 `PASS` / `FAIL` / `MISSING`。 |
| `--only <name>` | 只处理指定仓（可与三种模式组合）；名字不存在时报错退出码 2。 |
| `--fetch` | **唯一会联网 / 写盘的模式**，必须由用户**显式**指定；本任务中未运行。 |

- 三种模式都**在最后一行输出一行 JSON 汇总**。
- 所有 git 调用统一 `spawnSync('git', args, { shell: false, timeout: 180000, encoding: 'utf8' })`，不拼 shell 字符串；`--verify` 用 `spawnSync('git',['-C',dir,'rev-parse','HEAD'])`。
- 目录不存在在 `--verify` 中标 `MISSING` 而**不是 `FAIL`**——因为分发包本来就不带克隆目录，缺失是预期状态，不算校验失败（退出码 0）。
- 已存在目录在 `--fetch` 中**跳过并报告**，不改动其内容。

## 4. `--verify` 实测结果

实跑命令：`node scripts/fetch-upstream.mjs --verify`（2026-11-25，本地工作副本中 13 个克隆目录均存在）。

逐仓表（SHA 取前 8 位；「HEAD 是否匹配」= `git rev-parse HEAD` 与 `pins.json.head_sha` 全串比对）：

| name | SHA 前 8 位 | HEAD 是否匹配 |
|------|-------------|----------------|
| `surehand-mcp` | `0073d99e` | ✅ 匹配（PASS） |
| `aftr` | `628397d7` | ✅ 匹配（PASS） |
| `fansist-mcp` | `9f4e095e` | ✅ 匹配（PASS） |
| `snail-mcp` | `e6359eaf` | ✅ 匹配（PASS） |
| `kumo-mcp` | `73fea512` | ✅ 匹配（PASS） |
| `engine-room-mcp` | `a65fe088` | ✅ 匹配（PASS） |
| `junkdoge-mcp` | `10b0154c` | ✅ 匹配（PASS） |
| `adobe-skills` | `6974af8e` | ✅ 匹配（PASS） |
| `pouulll-extended` | `c2a7b2dd` | ✅ 匹配（PASS） |
| `ae-ai-starter` | `b37b5ab5` | ✅ 匹配（PASS） |
| `irfanabdulhameed-mcp` | `6b88736c` | ✅ 匹配（PASS） |
| `dakkshin-baseline` | `88d5fbf0` | ✅ 匹配（PASS） |
| `ae-motion` | `dbb16168` | ✅ 匹配（PASS） |

`--verify` 末行真实 JSON 汇总：

```json
{"mode":"verify","total":13,"match":13,"mismatch":0,"missing":0}
```

补充实测：`node scripts/fetch-upstream.mjs --verify --only fansist-mcp` → `{"mode":"verify","total":1,"match":1,"mismatch":0,"missing":0}`；`--only does-not-exist` 报错并退出码 2。

> 说明：本工作副本里 13 个克隆都在，故 `match=13 / missing=0`。若换成分发包（只带 `pins.json` + `INVENTORY.md`，无克隆目录），同样命令会给出 `match=0, mismatch=0, missing=13` —— 这是**预期**结果，`MISSING` 不是 `FAIL`，退出码仍为 0。

`--dry-run` 末行真实 JSON 汇总：

```json
{"mode":"dry-run","total":13,"match":0,"mismatch":0,"missing":0,"would_fetch":0,"skip_existing":13,"git_commands_run":0}
```

`git_commands_run: 0` 证明 dry-run 一条 git 命令都没执行。

## 5. `--fetch` 使用方法与「未实跑」声明

**使用方法**（需用户自己显式执行，脚本绝不会自动触发）：

```bash
node scripts/fetch-upstream.mjs --fetch                    # 全部 13 仓
node scripts/fetch-upstream.mjs --fetch --only ae-motion  # 只复现 1 仓
node scripts/fetch-upstream.mjs --verify                  # 下载后复核 HEAD
```

每仓按 4 步执行（`spawnSync`，`shell:false`，`timeout: 180000`）：

```
git init <upstream/<name>>
git remote add origin <url>
git fetch --depth 1 origin <head_sha>
git checkout FETCH_HEAD
```

已存在目录则跳过并报告；下载完成后脚本再跑一次 `git -C <dir> rev-parse HEAD` 复核是否等于 pin。末行汇总形如 `{"mode":"fetch","total":13,"match":…,"mismatch":…,"missing":0,"fetched":…,"skipped":…,"failed":…,"git_commands_run":…}`。

> **未实跑声明**：本任务中 `--fetch` 分支**只写进代码、从未执行**；没有执行任何 `git fetch` / `git clone`，没有联网下载，没有安装，没有删除文件，也没有改动 `upstream/` 下任何克隆仓库。上述 fetch 汇总 JSON 是**代码行为描述**，不是实测输出。任何下载都必须由用户显式输入 `--fetch` 才会发生。
>
> 前提：`git fetch --depth 1 origin <sha>` 要求服务端允许按 SHA 取可达对象（GitHub 对 reachable commit 支持 `allowReachableSHA1InWant`）；若某托管端不允许，需管理员开启或改用带 ref 的抓取方式。

## 6. 为什么 `git fetch --depth 1 <sha>` 优于 `clone --depth 1` + checkout

`git clone --depth 1 --single-branch` 只拉取**远端默认分支当前顶端**的 1 个 commit 及其 tree/blob。问题在于：

1. **目标对象可能根本不在浅克隆里**。`pins.json` 锁的是 checkout 当时的 HEAD SHA；上游此后若继续提交，默认分支顶端会前移，浅克隆取到的是新顶端而不是 pin 的那个 commit。此时 `git checkout <sha>` 会报 `fatal: reference is not a tree` / `fatal: unable to read object …`，因为 `--depth 1` 的 object store 里没有该 SHA 的对象，且浅仓库的 graft/shallow 边界也不含历史。
2. **按 SHA 直接 fetch 没有这个缺口**。`git fetch --depth 1 origin <head_sha>` 把 SHA 作为 want 直接发给服务端，服务端返回**该 commit 本身**及其 tree/blobs（depth=1 只含这一层），`FETCH_HEAD` 必然指向目标对象，随后 `git checkout FETCH_HEAD` 稳定命中 pin。
3. **不依赖分支名 / ref 名**。pin 是 commit ID，不是 `main` / `master`；按 SHA 抓取与远端默认分支叫什么、是否改名、是否 force-push 无关，复现结果只由 SHA 决定。
4. **不浪费带宽**。先 clone 顶端再 discard、或为了凑对象再 `git fetch --unshallow`，都会拉下不需要的历史；按 SHA + `--depth 1` 只取目标快照。
5. 附带好处：`git init` + `remote add` 从空仓库开始，不会误把已有目录的本地改动带进复现结果；已存在目录直接跳过，天然幂等。

这也是 `INVENTORY.md:5` 原始操作用 `clone --depth 1 --single-branch`（当时顶端恰等于 pin）能成功、但对**未来任意时点的复现**不可靠的原因：pins 工具必须按对象 ID 抓取，而不是按分支顶端抓取。

## 7. 体积依据：分发包为什么只带 `pins.json` + `INVENTORY.md`

实测（2026-11-25，`du` / `wc -c`）：

| 项 | 实测值 |
|----|--------|
| `du -sh upstream/`（13 个克隆 + `.git` + 元数据） | **150M**（`du -sb` = 139,013,413 B ≈ 132.6 MiB） |
| 13 个克隆工作树合计（排除各仓 `.git`） | 92,135,242 B ≈ 87.9 MiB |
| 最大单仓 `upstream/adobe-skills/` | 41M |
| `upstream/INVENTORY.md` | 79,624 B |
| `upstream/inventory.json` | 65,742 B |
| **`upstream/pins.json`** | **5,980 B** |
| `scripts/fetch-upstream.mjs` | 8,719 B |

即：把 13 个克隆目录（约 150MB）随包分发，换来的只是「方便查看源码」；而许可证合规与可复现性只需要 **pins.json（5,980 B）+ INVENTORY.md（79,624 B）+ fetch-upstream.mjs（8,719 B）** 这不到 100KB 的文本。`manifest.json` / `docs/DISTRIBUTION.md:16` 亦记「其余 12 个仓库**零字节进入运行时**」——12 个 reference 仓对运行时零贡献，把 150MB 克隆塞进分发包没有收益。

因此分发口径：**只带 `pins.json` + `INVENTORY.md`（以及本报告 / 脚本），不带任何上克隆目录**。接收方凭完整 40 位 `head_sha` + `url` 即可用 `--fetch` 精确复现，或用 `--verify` 校验已有克隆。`spdx` / `license_file_present` / `policy.spdxAllowed` 让许可门禁不依赖克隆目录也能判定。

> MIT / Apache-2.0 本身允许再分发，体积不是唯一理由；核心收益是 **deterministic reproduction（由 SHA 决定内容）+ 小体积 + 不把参考仓库源码混进运行时**。再分发运行时基座时仍须按 `NOTICE.md` / `docs/DISTRIBUTION.md:73-74` 随附 `fansist-mcp` 的 LICENSE 全文与第三方归属声明。

## 8. 明确声明

- 本脚本**不自动下载**。默认 `--dry-run`；`--verify` 只读；只有用户显式输入 `--fetch` 才会执行 `git fetch`，且已存在目录一律跳过。
- 本任务中 `--fetch` **未实跑**，未执行任何联网下载 / 克隆，未修改任何现有文件（含 `inventory.json`、`pack.mjs`、`README.md`、`docs/*.md`、任何源码），未删除文件。
- 所有数字（14 条记录、13 个唯一仓、150M、各文件字节数、13/13 PASS）均来自实读或实跑；所有 SHA 与 SPDX 均来自 `inventory.json` 实读，未编造。
- **标记 UNKNOWN 的项：无（0 项）**。`pins.json` 与脚本输出均无 UNKNOWN；相关 `null` / UNKNOWN 语境见 §2 末段。
