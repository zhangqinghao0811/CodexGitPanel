# Git Panel 桌面插件

这是本机 Codex 会话的侧栏插件。使用打包在本机的 HTML 界面和 Node.js 标准输入输出，不需要启动 HTTP 服务、安装 Skill 或向 Agent 发送消息。插件工具以 MCP Apps 的 `visibility: ["app"]` 注册。仅在支持会话插件和本地文件打开接口的桌面客户端上使用。

## 手动打开

1. 首次安装后重启 Codex，在本地会话点右侧「＋」打开新标签页。
2. 点「打开」标题旁的「…」，在完整菜单中选「Git 源代码管理」。点菜单项右侧的图钉，可以把它固定到新标签页。「变更」仍然打开 Codex 自带的审查界面。
3. 点击面板顶部的仓库名选择项目。面板不会自动跟踪会话目录，请在操作前确认仓库和分支。只对自己信任的仓库执行 Git 操作。

如果暂时找不到菜单项，可以在 Codex 右侧打开安装包根目录里的 `源代码管理.gitpanel`，在查看器选择框中选「Git 源代码管理」。该文件会打开同一个面板，内容不会被当作命令或项目路径。然后可以再查看「…」菜单。

## 文件和差异标签

- 点击文件行会请求桌面端打开独立的差异标签。工作区干净时，可以先在下方「源代码管理图」选择一个提交，再点文件查看历史差异。
- 插件只注册 `.gitpanel` 面板入口和 `.gitpaneldiff` 差异入口。首次遇到「是否允许 Git 源代码管理 打开 .gitpaneldiff 文件？」时，选「始终允许」可记住这个扩展名的查看器，选「允许一次」仅用于当前请求。两个扩展名分别授权。
- 悬停并点击文件图标或右键选择“打开工作区文件”，请求 Codex 打开当前版本的源文件。删除的文件请查看差异。
- 每个差异入口以仓库、路径、变更分组和历史版本区分。重复打开同一文件时桌面端可能会复用标签。差异查看器可以刷新、并排或统一对比。该标签由插件渲染，不接管 Codex 原生变更审查器。
- 在 `%LOCALAPPDATA%\CodexGitPanel\views` 中只保留差异入口的仓库 ID、文件相对路径、分组和可选提交号，不保存源代码或差异正文。未提交的更改被暂存、提交或还原后，重新打开对应的新分组即可。

## 安装和移除

要求本机已安装 Git、Node.js 22+ 和支持本地插件的 Codex。使用已打包版本时把 GitPanel 文件夹解压到一个固定位置，在含有 `.agents` 和 `plugins` 的目录中运行以下命令。如从源码构建，先执行 `node pack-plugin.mjs`，再进入 `dist/GitPanel`。

```powershell
codex plugin marketplace add .
codex plugin add git-panel@git-panel-local
```

如需移除，在退出插件界面后运行以下命令，然后重新打开桌面端。

```powershell
codex plugin remove git-panel@git-panel-local
codex plugin marketplace remove git-panel-local
```

安装会修改当前用户的插件来源和启用配置。卸载插件后，已有的本地仓库和网页版仍可使用。
