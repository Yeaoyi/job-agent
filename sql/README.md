# 本地数据结构

当前发行版仍使用版本化 JSON 文件，尚未启用 SQLite。这样可以避免在 Electron 初期阶段引入原生数据库模块及其打包、ABI 兼容成本。

- 运行数据：`%APPDATA%\job-agent\workspace-v1.json`
- 简历原文件：`%APPDATA%\job-agent\resume-files\`
- 模型配置：`%APPDATA%\job-agent\ai-settings-v1.json`
- API Key：写入模型配置前由 Electron `safeStorage` 调用 Windows 系统加密能力加密，不保存明文。

用户可以在应用设置中把当前数据目录切换到其他可写文件夹。默认目录中的 `data-location-v1.json` 只保存当前目录地址，不保存简历内容或 API Key。切换会复制工作区、原始简历和模型配置，旧目录不会自动删除。

`schema.sql` 是后续迁移到 SQLite 时的目标结构，不是当前运行时数据库。个人数据和 `.db` 文件不应存放或提交到 Git 仓库。
