import { Injectable } from '@angular/core'
import { NotificationsService } from 'tabby-core'
import { TerminalDecorator, BaseTerminalTabComponent } from 'tabby-terminal'
import { BufferFileUpload } from './bufferUpload'

// electron, fs, os, path are provided by the runtime (marked external in webpack).
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { clipboard } = require('electron')
// eslint-disable-next-line @typescript-eslint/no-var-requires
const fs = require('fs')
// eslint-disable-next-line @typescript-eslint/no-var-requires
const os = require('os')
// eslint-disable-next-line @typescript-eslint/no-var-requires
const path = require('path')

/** Remote directory (on the SSH host) that pasted images are uploaded into. */
const REMOTE_DIR = '/tmp/paste-img'

/** Local directory pasted images are written into for non-SSH tabs. */
function localDir (): string {
    // On macOS os.tmpdir() is a per-user dir under /var/folders (often a space-constrained volume); 
    // so prefer /tmp on macOS, elsewhere trust os.tmpdir() (Linux -> /tmp, Windows -> %TEMP%).
    const base = process.platform === 'darwin' ? '/tmp' : os.tmpdir()
    return path.join(base, 'paste-img')
}

function makeFileName (): string {
    // base36-encoded millisecond timestamp: compact and chronologically sortable
    return `${Date.now().toString(36)}.png`
}

/**
 * Wraps the paste() method of every terminal tab. When the clipboard holds an
 * image, the image is saved and its path is typed into the terminal instead of
 * the (broken for images) default text paste: an SSH tab gets an SFTP upload to
 * REMOTE_DIR, any other tab gets a local file in a temp paste-img dir. When the
 * clipboard holds text (or saving fails), it falls back to the original paste().
 */
@Injectable()
export class ImagePasteDecorator extends TerminalDecorator {
    // Original paste() per terminal, so detach() can restore it and we never double-wrap.
    private originals = new WeakMap<BaseTerminalTabComponent<any>, () => Promise<void>>()

    constructor (
        private notifications: NotificationsService,
    ) {
        super()
    }

    attach (terminal: BaseTerminalTabComponent<any>): void {
        if (this.originals.has(terminal)) {
            return
        }
        const originalPaste = terminal.paste.bind(terminal)
        this.originals.set(terminal, originalPaste)

        const anyTerminal = terminal as any
        anyTerminal.paste = async (): Promise<void> => {
            // 1. Is there an image on the clipboard?
            let image: any = null
            try {
                image = clipboard.readImage()
            } catch {
                image = null
            }
            if (!image || image.isEmpty()) {
                return originalPaste()
            }

            const png = image.toPNG()
            if (!png || !png.length) {
                return originalPaste()
            }

            // 2. SSH tab with SFTP -> upload to the remote host; otherwise save
            //    locally. Each branch types the resulting path on success.
            const ssh: any = (terminal.session as any)?.ssh
            if (ssh && typeof ssh.openSFTP === 'function') {
                await this.uploadOverSFTP(terminal, ssh, png)
            } else {
                await this.saveLocally(terminal, png)
            }
        }
    }

    /** Upload the PNG to the SSH host via SFTP and type the remote path. */
    private async uploadOverSFTP (terminal: BaseTerminalTabComponent<any>, ssh: any, png: Buffer): Promise<void> {
        const fileName = makeFileName()
        const remotePath = `${REMOTE_DIR}/${fileName}`
        try {
            this.notifications.notice('Uploading pasted image…')

            const sftp = await ssh.openSFTP()

            // Ensure the target directory exists. We can't distinguish
            // "already exists" from other mkdir failures by error alone:
            // over SFTP, OpenSSH collapses both into SSH_FX_FAILURE (code 4).
            // So stat first, and only mkdir when it's actually missing —
            // then any mkdir error is a real failure and propagates.
            let dirExists = false
            try {
                await sftp.stat(REMOTE_DIR)
                dirExists = true
            } catch {
                dirExists = false
            }
            if (!dirExists) {
                await sftp.mkdir(REMOTE_DIR)
            }

            const upload = new BufferFileUpload(fileName, png)
            await sftp.upload(remotePath, upload)

            // The upload can take a while; the tab may have been detached
            // (closed) or its session torn down meanwhile. Only type into a
            // still-attached, live tab.
            if (!this.originals.has(terminal) || !(terminal.session as any)?.ssh) {
                return
            }

            terminal.sendInput(`'${remotePath}' `)
            this.notifications.notice(`Image uploaded: ${remotePath}`)
        } catch (e) {
            this.notifications.error(`Image upload failed: ${e}`)
        }
    }

    /** Write the PNG to a local temp file and type its path (non-SSH tabs). */
    private async saveLocally (terminal: BaseTerminalTabComponent<any>, png: Buffer): Promise<void> {
        const dir = localDir()
        const filePath = path.join(dir, makeFileName())
        try {
            await fs.promises.mkdir(dir, { recursive: true })
            await fs.promises.writeFile(filePath, png)

            // Bail if the tab was closed while writing.
            if (!this.originals.has(terminal)) {
                return
            }

            terminal.sendInput(`'${filePath}' `)
            this.notifications.notice(`Image saved: ${filePath}`)
        } catch (e) {
            this.notifications.error(`Image save failed: ${e}`)
        }
    }

    detach (terminal: BaseTerminalTabComponent<any>): void {
        super.detach(terminal)
        const originalPaste = this.originals.get(terminal)
        if (originalPaste) {
            (terminal as any).paste = originalPaste
            this.originals.delete(terminal)
        }
    }
}
