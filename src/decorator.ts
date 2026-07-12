import { Injectable } from '@angular/core'
import { NotificationsService } from 'tabby-core'
import { TerminalDecorator, BaseTerminalTabComponent } from 'tabby-terminal'
import { BufferFileUpload } from './bufferUpload'

// electron is provided by the Tabby runtime (marked external in webpack).
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { clipboard } = require('electron')

/** Remote directory that pasted images are uploaded into. */
const REMOTE_DIR = '/tmp/paste-img'

function makeRemoteName (): string {
    // base36-encoded millisecond timestamp: compact and chronologically sortable
    return `${Date.now().toString(36)}.png`
}

/**
 * Wraps the paste() method of every terminal tab. When the clipboard holds an
 * image and the tab is an SSH session, the image is uploaded via SFTP and its
 * remote path is typed into the terminal instead of the (broken for images)
 * default text paste. All other cases fall back to the original paste().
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

            // 2. Does this tab expose an SSH session with SFTP?
            const ssh: any = (terminal.session as any)?.ssh
            if (!ssh || typeof ssh.openSFTP !== 'function') {
                // Not an SSH tab (or SFTP unavailable) -> normal paste behaviour
                return originalPaste()
            }

            const png = image.toPNG()
            if (!png || !png.length) {
                return originalPaste()
            }

            const fileName = makeRemoteName()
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

                // Type the remote path (single-quoted) into the terminal input.
                terminal.sendInput(`'${remotePath}' `)

                this.notifications.notice(`Image uploaded: ${remotePath}`)
            } catch (e) {
                this.notifications.error(`Image upload failed: ${e}`)
            }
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
