import { FileUpload } from 'tabby-core'

/**
 * A FileUpload backed by an in-memory buffer (e.g. a PNG produced from the
 * clipboard). Lets us reuse SFTPSession.upload() which handles the temp-file
 * write + atomic rename for us.
 */
export class BufferFileUpload extends FileUpload {
    private position = 0
    private readonly chunkSize = 256 * 1024

    constructor (
        private name: string,
        private buffer: Buffer,
        private mode: number = 0o644,
    ) {
        super()
    }

    getName (): string {
        return this.name
    }

    getMode (): number {
        return this.mode
    }

    getSize (): number {
        return this.buffer.length
    }

    async read (): Promise<Buffer> {
        if (this.position >= this.buffer.length) {
            return Buffer.alloc(0)
        }
        const end = Math.min(this.position + this.chunkSize, this.buffer.length)
        const chunk = this.buffer.subarray(this.position, end)
        this.position = end
        this.increaseProgress(chunk.length)
        return chunk
    }

    close (): void {
        // nothing to release for an in-memory buffer
    }
}
