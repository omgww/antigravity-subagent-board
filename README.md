<div align="center">
  <img src="assets/logo.svg" width="56" height="56" alt="Subagent Board Logo">
  <h1>Subagent Board</h1>
  <p>A read-only local sidecar plugin for Google Antigravity that displays multi-level subagent trees, team messages, and live status.</p>
  <p><strong>English</strong> · <a href="README.zh-TW.md">繁體中文</a></p>
</div>

<p align="center">
  <img src="assets/preview.png" alt="Subagent Board preview" width="960"><br>
  <sub>Preview</sub>
</p>

## Features

- **Multi-level org tree**: Expands main, lead, and subagent hierarchies with active models and runs. Opening from a subagent conversation traces back to the root conversation automatically.
- **Team message feed**: Categorizes dispatches, reports, and peer messages, with toggles between main-thread progress and all activity.
- **Live status and error alerts**: Pins working, errored, or stuck agents along with their current activity at the top.
- **Collaboration graph**: Displays the multi-level hierarchy on the right panel; click any node to inspect agent details.
- **State-reactive avatars**: Uses built-in animated icons by default, with `Gemini-chan` selectable from the top bar; click **Avatars** to upload (PNG, JPG, WebP, or GIF, max 2 MB) or drag-to-swap slots.

> Runs locally as an Antigravity sidecar with zero dependencies, fully offline, and read-only access to conversation logs. Custom avatars and preferences are saved under `~/.gemini/config/`.

## Installation

Without Git, download the archive from [Releases](https://github.com/omgww/antigravity-subagent-board/releases), extract it, and run the install script below.

**Windows (PowerShell)**
```powershell
git clone https://github.com/omgww/antigravity-subagent-board.git
cd antigravity-subagent-board
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

**macOS / Linux**
```bash
git clone https://github.com/omgww/antigravity-subagent-board.git
cd antigravity-subagent-board
chmod +x install.sh && ./install.sh
```

1. Open **Customizations -> Plugins** in Antigravity and enable `Subagent Board`.
2. Click **+** at the top right of any conversation and select `Subagent Board`.

To update, run `git pull`, re-run the install script, and toggle `Subagent Board` off and back on under Plugins.

## License

- **Source code and default icons**: [MPL-2.0](LICENSE)
- **Gemini-chan avatar artwork**: [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) (non-commercial use only; character concept by **ZipZipPipe**, see [NOTICE.md](assets/starter-personas/gemini-chan/NOTICE.md))
