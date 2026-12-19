# Codex Git Panel

[简体中文](README.md) · **English**　|　[Desktop setup and troubleshooting](PLUGIN.en.md)

Review Git changes in a VS Code–style source control panel inside Codex. Click a file to inspect its diff, or right-click to open the working copy. Each opens in a separate tab, so you can return to the file list to stage, commit, pull, or push.

![The Orbit Notes repository in the light list view and dark tree view. Both show two staged files, four working tree changes, and main two commits ahead of its upstream.](docs/images/panel.jpg)

*Both views show the same sample repository. Switch between list and tree in the top toolbar, and change the theme from the **…** menu. The plugin UI is currently in Chinese. This guide includes the labels you’ll see on screen.*

## Install in Codex

On Windows, install Git for Windows 2.28+, Node.js 22.13+, and a Codex desktop build that supports local plugins and file viewers. Check that PowerShell can run `codex plugin`.

```powershell
git clone https://github.com/zhangqinghao0811/CodexGitPanel.git
Set-Location .\CodexGitPanel
node .\pack-plugin.mjs
Set-Location .\dist\GitPanel
codex plugin marketplace add .
codex plugin add git-panel@git-panel-local
```

Keep `dist\GitPanel` in place. Fully quit and reopen Codex. One installation works across local projects without npm dependencies, a Skill, or a web server.

1. In a local thread, click **+** on the right, then **…** next to **Open** (打开). Select **Git 源代码管理** (Git Source Control). Click the pin to keep it on the new tab page.
2. The panel selects the repository for the current thread. If it can’t find a match, it opens the repository picker. Click the repository name or press `Ctrl+P` to switch.
3. If the menu entry is missing, open `源代码管理.gitpanel` from the package folder in the right panel. See the [desktop guide](PLUGIN.en.md) for packaged installs and removal.

## Review and commit

In the example above, `list.js` and `pins.js` are staged. Pressing `Ctrl+Enter` commits the staged versions of those two files. The other four changes stay in the working tree.

| Task | Action |
| --- | --- |
| Inspect a diff | Click a file row. Switch between **并排对比** (Side by side) and **统一对比** (Unified) at the top right. |
| Open the current file | Right-click a row and select **打开工作区文件** (Open working tree file). |
| Stage or unstage | Hover over a file and click `+` or `−`. Use the same buttons in a group header to act on the group. |
| Commit | Enter a message, then click **提交** (Commit) or press `Ctrl+Enter`. Push separately. |
| Discard changes | Available for unstaged edits to tracked files. Confirming restores the staged version and discards your unstaged edits. |

![Side-by-side diff for src/search.js. Red marks the old lines on the left, green marks the new lines on the right, and darker highlights show changes within a line.](docs/images/diff.jpg)

The first time you open a diff, Codex may ask for permission to open `.gitpaneldiff` files. Choose **始终允许** (Always allow) to remember the viewer for this extension. Binary files show a notice. Text previews stop at 256 KiB or 3,200 lines, whichever comes first.

The panel uses `M` for modified, `A` for added, `D` for deleted, `R` for renamed, `U` for untracked, and `!` for conflicts. Resolve conflicts in your editor, then stage each file individually.

Press `Ctrl+F` to filter by path. Right-click a file to copy its relative or absolute path. The panel refreshes local status every 4.5 seconds while visible. To turn this off, open **…** and choose **关闭自动刷新** (Disable auto-refresh).

## Read the commit graph

![The local main branch is two commits ahead of origin/main. Selecting Show recent searches reveals the three files changed by that commit.](docs/images/history.jpg)

**图形** (Graph) shows the latest 60 commits on the current branch. Select a commit, then a file, to review its historical diff. Merge commits are compared with their first parent. Drag the divider to resize the graph or double-click to reset it.

Hover over a commit and move the pointer into the preview to scroll through the full message. Right-click the row and choose **复制提交 ID** (Copy commit ID) for the full hash or **复制提交信息** (Copy commit message) for the subject and multiline body. Both actions are also available at the bottom of the preview.

- **Blue** marks the local branch and local-only commits. Here, `main` is two commits ahead of `origin/main`.
- **Purple** marks the remote-tracking branch with a cloud icon. Purple dots show commits already on the upstream branch, based on the latest information stored locally.
- The buttons on the right are **↓ 拉取** (Pull), **↑ 推送** (Push), and **刷新** (Refresh), in that order. Pull only fast-forwards. Push targets the configured upstream and never force-pushes. Refresh reads local history.

## Optional web version

Run one of these scripts from the source directory. The web version displays diffs on the same page and opens the repository specified by the link or your last selection.

| Windows script | What it does |
| --- | --- |
| `复制面板链接.cmd` | Starts or reuses the service and copies a link to paste into the Codex browser. |
| `启动面板.cmd` | Opens the panel in your default browser. You can drag a repository folder onto this script. |
| `仅启动服务.cmd` | Restarts the service after a reboot. Refresh the existing browser tab. |
| `停止服务.cmd` | Stops the service and disconnects all web panels. |

Use the full link on first connection. **Keep it private because it contains a connection key.** The panel removes the key from the address bar after connecting. You can then reopen the [local panel](http://127.0.0.1:17391/) in the same browser. Copy a new link if you clear browser storage. Use `Alt+↑/↓` to switch files and `Esc` to return to the list in a narrow panel.

## Local data and development

Only add repositories you trust. Git runs any hooks configured by the repository. The plugin reads project trust settings and uses the current thread ID to look up its working directory in the local Codex state database. It does not read chat messages. The [desktop guide](PLUGIN.en.md) covers repository selection, viewer permissions, and diff marker files.

The web service listens on the loopback interface and checks the request origin and connection key. Manually added repositories, the web connection key, logs, and diff markers are stored under `%LOCALAPPDATA%\CodexGitPanel`. The browser stores connection details, preferences, and commit drafts locally.

Run `node --test` from the source directory. Tests create temporary repositories and use local bare repositories for pull and push. Stop the web service before updating, then restart it and refresh the browser.

```powershell
node launch.mjs --start
node launch.mjs --copy
node launch.mjs --stop
```
