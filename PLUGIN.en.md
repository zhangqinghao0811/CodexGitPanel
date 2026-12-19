# Codex Git Panel desktop guide

[简体中文](PLUGIN.md) · **English**

Review changes, commit files, and sync branches in the right panel of a local Codex thread. One installation works across projects. It needs no web server, Skill, or agent prompt.

**The plugin interface is in Chinese.** This guide pairs each key label with its English meaning.

## Install

On Windows, use Git for Windows 2.28+, Node.js 22.13+, and a Codex desktop build that supports local plugins, thread tabs, and local file viewers. Check that PowerShell can run `git`, `node`, and `codex plugin`.

**Building from source?** Run these commands in the repository root. You can build without installing npm dependencies.

```powershell
node pack-plugin.mjs
Set-Location .\dist\GitPanel
```

**Already have a packaged copy?** Skip the build. Put the entire `GitPanel` folder in a permanent location. Open PowerShell in the folder containing `.agents`, `plugins`, and `源代码管理.gitpanel`.

**For either option**, register the local marketplace and enable the plugin for your Codex user. Keep the package folder in place.

```powershell
codex plugin marketplace add .
codex plugin add git-panel@git-panel-local
```

## Open the panel

1. Fully quit and reopen Codex. Open a thread in a local project.
2. Click **+** on the right, then **…** next to **Open** (打开). Choose **Git 源代码管理** (Git Source Control). Use the pin beside it to add a shortcut. **Changes** (变更) opens the built-in Codex review.
3. Check the repository and branch at the top. Click the repository name or press `Ctrl+P` to switch. Only work with repositories you trust. Git runs the repository’s hooks when you commit.

## Review and commit

| Task | Action |
| --- | --- |
| Review a diff | Click a file row to open a separate tab. Choose **并排对比** (Side by side), **统一对比** (Unified), or **刷新** (Refresh). |
| Open the current file | Hover and click the open-file button, or right-click and choose **打开工作区文件** (Open working tree file). For a deleted file, use the diff. |
| Stage or unstage | Click `+` under **更改** (Changes) or `−` under **暂存的更改** (Staged Changes). The buttons in each group header apply to the whole group. |
| Commit | Enter a message, then click **提交** (Commit) or press `Ctrl+Enter`. Only staged changes are committed. Push separately. |
| Browse history | Expand **图形** (Graph) at the bottom, select a commit, then click a file. This also works with a clean working tree. |
| Read a full message | Hover over a commit and scroll inside the preview. Selecting a commit also displays its full message above the changed files. |
| Copy commit details | Right-click a commit or press `Shift+F10` on a focused row. Choose **复制提交 ID** (Copy commit ID) for the full hash or **复制提交信息** (Copy commit message) for the subject and body. If you only see DevTools, use the two buttons at the bottom of the hover preview. |

**Viewer permissions.** Codex may prompt separately for `.gitpanel` (panel launcher) and `.gitpaneldiff` (diff viewer). Choose **始终允许** (Always allow) to remember the viewer for that extension or **允许一次** (Allow once) for this request. These are the only extensions the plugin registers. The plugin renders diffs, and Codex may reuse a tab when you reopen the same diff.

## Read the graph and sync

The blue branch badge marks a local branch. The purple cloud marks a remote-tracking branch. Both appear when the branches point to the same commit. Blue dots mark local-only commits and purple dots mark commits already on the upstream branch. Colors reflect locally recorded upstream history. Without a remote upstream, the graph uses known remote-tracking branches.

The buttons on the right of **图形** (Graph) appear in this order. Hover over either arrow to see the target branch.

| Button | Behavior |
| --- | --- |
| ↓ **拉取** (Pull) | Fast-forwards only. Stops if the branches have diverged or local edits would be overwritten. No automatic stashing, rebasing, or merge commits. |
| ↑ **推送** (Push) | Sends committed changes to the current branch’s configured upstream. Never force-pushes or includes extra tags. |
| **刷新提交历史** (Refresh history) | Reads local history without contacting the remote. |

## Troubleshooting

**Missing menu entry?** Open `源代码管理.gitpanel` from the package folder in the right panel of Codex. Choose **Git 源代码管理** as the viewer. This file only opens the panel. Its contents never run as a command or set the project path.

**Can the agent call these tools?** The plugin communicates with Codex over standard input and output. It sets MCP Apps `visibility` to `["app"]` for every tool, so only the plugin UI can call them.

**Why did the repository picker open?** The plugin uses the current thread ID to look up its working directory in the local Codex state database. This read-only lookup skips chat content. If the thread is unsaved, the database format is incompatible, or no trusted or manually added repository matches, choose a repository. To add one, paste its absolute path and click **添加本地 Git 仓库** (Add local Git repository).

**Pull and Push disabled?** Check that the branch has a commit and a remote upstream, all conflicts are resolved, and `HEAD` is attached to a local branch.

**Stale diff?** After staging, committing, or restoring a file, reopen it from its current group or commit. The marker files in `%LOCALAPPDATA%\CodexGitPanel\views` store only the repository ID, relative path, group, and optional commit ID. They contain no source code or patch text.

## Uninstall

Close the plugin tabs, run these commands, then restart Codex. Local repositories and the standalone web version remain available.

```powershell
codex plugin remove git-panel@git-panel-local
codex plugin marketplace remove git-panel-local
```
