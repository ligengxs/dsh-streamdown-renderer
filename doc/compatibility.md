# DSH 兼容性验证

插件 0.6.0 保留 `engines.dsh = 0.3.0-rc.4`。当前实测只覆盖这个版本的 Web 环境。未验证其他版本的加载和渲染行为。

## 实测记录

使用本地源码快照 `2052ebb` 中的预构建 bundle。实测归档由本地 npm pack 生成，SHA-256 为 `9cd275a76473af881e2e6e27300f4a9d4b1f7c9ec2c429bf8cf6684a45510fbd`。该摘要仅标识本次测试输入，不能作为正式发布凭据。测试环境为 Linux x64、Node 24.24.0、DSH Web 0.3.0-rc.4 和 Chromium 140.0.7339.0。

| 检查项 | 结果 | 证据和限制 |
| --- | --- | --- |
| 版本与安装 | 通过 | CLI 与 app-boot 版本一致。隔离 profile 安装成功，安装清单与归档一致 |
| Host 加载及重启 | 通过 | 独立 Host 检查两次启动，登录后扩展列表均返回 HTTP 200、write 权限和数组 |
| 插件设置入口 | 两次启动均通过 | 在插件详情确认包名、扩展列表和开关。无效包名禁用安装按钮，有效包名启用。未提交扩展安装或更改开关 |
| 合成聊天 | 两次启动均通过 | 每轮从真实客户端发送独有提示，确认流式加粗文本带有本轮回复标记。完成态的同一正文中，加粗文本和表格单元格都带有该标记，流式标记已消失 |
| 重启复验 | 通过 | 同一 profile 重启后用新浏览器上下文复验。两轮页面异常和控制台错误均为 0，合成请求累计 2 次、4 次，完整检查退出码为 0。未验证扩展开关持久化 |

消息归属定向测试通过。测试覆盖标题生成、压缩、工具结果、重复请求、过期消息以及跨轮放行。表中请求数包含辅助请求，聊天通过与否以本轮回复标记和页面状态为准。

### 首次启动的工作区

| 证据来源 | 观察与结论 |
| --- | --- |
| rc.4 源码 | 初次导航时，若工作区和会话列表均为空，客户端会尝试自动初始化默认工作区。取得工作区后，客户端会尝试连接或新建空白会话。在 Linux 上，若未指定文档目录，Host 会调用 `xdg-user-dir DOCUMENTS` |
| 隔离 Host 预验 | 测试机的 PATH 中未找到 `xdg-user-dir`。通过 `--patch` 将 `workspace-controller` 的 `documentsDirectory` 指向该进程专用的临时目录后，`initializeDefault` 创建了默认工作区。已确认 `sessionController.create` 返回的空白会话归入该工作区 |
| 浏览器实测 | 首次访问显示预览说明，应用主体暂时不可操作。关闭说明后能打开插件详情，但聊天在提交前超时，合成服务收到 0 次消息请求。指定临时文档目录后，使用原浏览器操作及断言，首次启动和重启后的聊天均通过 |

超时记录只表明请求未到达合成服务。当时未采集工作区、会话及编辑器的就绪状态，无法据此判定哪个前置条件失败。

## 合成版本检查

脚本从目标安装目录解析 `@deepseek-ai/dsh-app-boot`，对归档清单调用 `evaluatePluginCompatibility`，豁免表为空。真实运行时检查省略版本参数。下表列出给同一函数传入版本参数的结果。仅找到一个可核实的本地 DSH 安装版本。

| 传入版本 | 门禁结果 |
| --- | --- |
| `0.3.0-rc.4` | 通过 |
| `0.3.0-rc.3`、`0.3.0-rc.5`、`0.3.0`、`0.3.1-alpha.1`、`0.4.0-rc.1` | 均因精确声明不匹配被拒绝 |

DSH 在 SemVer 匹配时启用 `includePrerelease`。用合成清单检查时，`^0.3.0` 拒绝当前 rc.4，`^0.3.0-rc.4` 接受未经实装验证的 `0.3.1-alpha.1`。保留精确声明，避免扩大支持范围。

## 在 CI 中复验

准备 Node 24、tar、pnpm 和目标 DSH 安装包。将 `DSH_INSTALL_DIR` 指向 CLI 安装根目录。将 `T` 指向本次测试专属的绝对临时目录。避免让不同任务共享可写目录。以下步骤使用同一个 shell，以便保留变量。

1. 在仓库根目录准备隔离环境，运行消息归属测试。该测试使用本地回环服务，无需浏览器。

```sh
set -eu
: "${T:?}" "${DSH_INSTALL_DIR:?}"
export HOME="$T/home" TMPDIR="$T/tmp" npm_config_cache="$T/cache/npm"
export XDG_CONFIG_HOME="$T/config" XDG_CACHE_HOME="$T/cache" XDG_DATA_HOME="$T/data"
export npm_config_userconfig=/dev/null DSH_HOME="$T/dsh"
mkdir -p "$HOME" "$TMPDIR"
node --test test/compat-messages.mjs
```

2. 按构件来源设置 `TGZ` 和 `SHA`。

**本地构建自验**。在可信源码根目录安装锁定依赖。打包命令会先构建客户端和许可文件。下列命令从打包结果中提取本地文件的绝对路径和 SHA-256。

```sh
npm ci --ignore-scripts
OUT="$T/out"
mkdir -p "$OUT"
PACK=$(npm run --silent pack:bundle -- "$OUT")
TGZ=$(node -p 'JSON.parse(process.argv[1]).path' "$PACK")
SHA=$(node -p 'JSON.parse(process.argv[1]).sha256' "$PACK")
```

标准输出为一行 JSON，字段为 `name`、`version`、`path`、`sha256` 和 `files`。`path` 是归档的绝对路径，`sha256` 是 64 位小写十六进制字符串，`files` 是包内相对路径数组，不含 `package/` 前缀。诊断信息写入标准错误，打包失败时返回非零退出码。使用同一次打包输出的摘要只能确认测试读取的字节与本地打包结果一致。

**发布包校验**。使用同一提交的源码，无需安装开发依赖或本地构建。将 `TGZ` 设为待验归档的绝对路径，将 `SHA` 设为从可信发布渠道独立取得的预期摘要。不要从待验文件本身生成预期值。

3. 先检查摘要和版本。任一不匹配时停止安装。

```sh
: "${TGZ:?}" "${SHA:?}"
node scripts/compat.mjs "$TGZ" --sha256 "$SHA" --dsh "$DSH_INSTALL_DIR" --gate-only
```

4. 如果只验证安装和 Host 重启，执行以下命令后结束。完整 Web 验证直接从第 3 步转到第 5 步。两种模式都需要从 npm 公共注册表解析运行依赖。

```sh
node scripts/compat.mjs "$TGZ" --sha256 "$SHA" --dsh "$DSH_INSTALL_DIR" --tmp "$T" --host-only
```

5. 在本次测试的临时区创建一个新的空目录，安装两个固定版本的浏览器依赖。安装失败时停止，不进入第 6 步。

```sh
BROWSER_TOOLS=$(mktemp -d "$T/browser-tools.XXXXXXXX")
npm install --prefix "$BROWSER_TOOLS" --registry=https://registry.npmjs.org/ \
  --ignore-scripts --no-audit --no-fund --no-save --package-lock=false \
  playwright-core@1.55.0 @sparticuz/chromium@140.0.0
```

6. 执行完整检查并保留退出码和脱敏输出。

```sh
node scripts/compat.mjs "$TGZ" --sha256 "$SHA" --dsh "$DSH_INSTALL_DIR" \
  --tmp "$T" --browser "$BROWSER_TOOLS"
```

完整检查使用单独的临时 Web profile、包缓存和空工作目录。两个启动周期复用同一安装，每次打开新的浏览器上下文。Web 与合成 Messages 服务只监听随机回环端口。测试使用占位密钥，无需真实模型或账户。不要记录登录 URL、Cookie 或完整页面。

每次启动都需从插件详情打开扩展表单。聊天检查为本轮输入和回复分别生成随机标记。合成服务只对最后一个用户回合中完整匹配的文本块分段回复。标题生成、压缩和过期请求不能占用本轮回复。

流式正文的加粗文本必须包含本轮回复标记。放行其余数据后，流式标记应消失，完成态的同一正文中必须同时出现匹配的加粗文本和带本轮标记的表格单元格。任一断言失败即返回非零退出码。记录失败阶段和未执行项。只有在目标版本上完整验证后，才评估调整声明。
