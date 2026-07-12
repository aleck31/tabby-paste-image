# tabby-paste-image

[![npm](https://img.shields.io/npm/v/tabby-paste-image)](https://www.npmjs.com/package/tabby-paste-image) [![license](https://img.shields.io/npm/l/tabby-paste-image)](LICENSE)

A [Tabby](https://github.com/Eugeny/tabby) terminal plugin: when you paste inside an **SSH session** and the clipboard holds an **image**, the plugin automatically uploads it to the remote host over **SFTP** and types the remote file path into the terminal input. When the clipboard holds text, paste behaves normally.

Main use case: conveniently send a local (e.g. macOS) screenshot to a remote host so a tool running there (`kiro-cli chat`, Claude Code, etc.) can read/analyze it — no manual `scp`, and no X11 forwarding required.

## How it works

In Tabby, every paste trigger (right-click paste, middle-click paste, hotkey, context menu) ultimately calls the terminal tab's `paste()` method, which only reads **text** from the clipboard. This plugin uses a `TerminalDecorator` to wrap that `paste()` on every terminal tab:

1. Read the local clipboard with Electron's `clipboard.readImage()` — is there an image? If not, call the original `paste()`.
2. Is the current tab an SSH session (can we get `openSFTP()`)? If not, call the original `paste()`.
3. Upload it via SFTP to `/tmp/paste-img/<base36-timestamp>.png`.
4. Use `sendInput()` to type the remote path into the terminal input line.

Because it reads the **local** Electron clipboard, it never touches remote X11, which fundamentally avoids the `Could not connect to the X server` error.

## Build

```bash
npm install --legacy-peer-deps   # Tabby depends on the older Angular 9, so legacy-peer-deps is needed
npm run build                    # output goes to dist/index.js
```

During development, use `npm run watch` to rebuild automatically.

## Local installation (macOS)

Tabby loads plugins from the `node_modules` folder inside its plugins directory. Place this project there (a symlink is recommended — after `npm run build`, just restart Tabby):

```bash
# Plugins directory (macOS)
PLUGINS_DIR="$HOME/Library/Application Support/tabby/plugins/node_modules"

mkdir -p "$PLUGINS_DIR"
ln -sfn "$HOME/tabby-paste-image" "$PLUGINS_DIR/tabby-paste-image"
```

Plugins directory on other platforms:
- **Linux**: `~/.config/tabby/plugins/node_modules`
- **Windows**: `%APPDATA%\tabby\plugins\node_modules`

Then **fully quit and restart Tabby**. Once loaded, the plugin wraps the paste action on all terminal tabs.

> Tip: `npm link` also works, but Tabby only scans the `node_modules` under its plugins directory, so the symlink approach above is the most direct.

## Usage

1. Take a screenshot to the clipboard locally (macOS: `Ctrl+Cmd+Shift+4` — note the `Ctrl` is what copies to the clipboard).
2. Paste in an **SSH tab** (right-click / middle-click / hotkey all work).
3. After the plugin uploads the image, the remote path appears in the input line, e.g.:
   ```
   '/tmp/paste-img/lm4k2p9.png'
   ```
   The path is wrapped in single quotes so it stays safe when passed to a shell/CLI.
4. Hand that path to the remote tool, e.g. in `kiro-cli chat`: "take a look at this image <path>".

During and after the upload, Tabby shows a notification in the bottom-right corner (`Uploading pasted image…` / `Image uploaded: …`).

## Configuration

The remote directory and file name format are currently hard-coded in the source:

- Remote directory: `/tmp/paste-img` (`REMOTE_DIR` in `src/decorator.ts`)
- File name: `<base36-millisecond-timestamp>.png` (`makeRemoteName()`) — compact and chronologically sortable

To change them, edit those two spots, then `npm run build` and restart Tabby.

## Known limitations

- Only works for **SSH sessions that provide SFTP**; local terminals, serial tabs, etc. fall back to normal text paste.
- Images are always uploaded as **PNG** (`NativeImage.toPNG()`).
- The remote directory is created on upload (`mkdir`), ignoring the error if it already exists; it does not recursively create multi-level parent directories (`/tmp` exists by default).
- Relies on Tabby internals: it obtains the SSH session object from `tab.session.ssh`. If Tabby significantly changes its internal structure in the future, this may need to be updated.

## Project structure

```
tabby-paste-image/
├── package.json          # keywords includes "tabby-plugin", main: dist/index.js
├── tsconfig.json
├── webpack.config.js     # target:node, umd; externals include tabby-*/@angular/rxjs/electron
└── src/
    ├── index.ts          # @NgModule, registers the TerminalDecorator provider
    ├── decorator.ts      # ImagePasteDecorator: wraps paste(), SFTP upload + emits path
    └── bufferUpload.ts   # BufferFileUpload: adapts an in-memory PNG buffer to FileUpload
```

## License

MIT
