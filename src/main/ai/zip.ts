import { open, type FileHandle } from 'node:fs/promises'
import { crc32, deflateRawSync } from 'node:zlib'

/** Writes a .zip file by file: only one of them is in memory at a time. Under 4 GB (no ZIP64). */
export class ZipWriter {
  private readonly central: Buffer[] = []
  private offset = 0

  private constructor(private readonly file: FileHandle) {}

  static async create(path: string): Promise<ZipWriter> {
    return new ZipWriter(await open(path, 'w'))
  }

  async add(name: string, data: Buffer, date = new Date()): Promise<void> {
    const deflated = deflateRawSync(data)
    const stored = deflated.length >= data.length
    const body = stored ? data : deflated
    const fileName = Buffer.from(name, 'utf8')
    // The fields shared by the entry's own header and the central directory.
    const common = Buffer.alloc(26)
    common.writeUInt16LE(20, 0) // version needed
    common.writeUInt16LE(0x0800, 2) // UTF-8 names
    common.writeUInt16LE(stored ? 0 : 8, 4)
    common.writeUInt16LE((date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1), 6)
    common.writeUInt16LE(((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(), 8)
    common.writeUInt32LE(crc32(data), 10)
    common.writeUInt32LE(body.length, 14)
    common.writeUInt32LE(data.length, 18)
    common.writeUInt16LE(fileName.length, 22)
    const tail = Buffer.alloc(14) // no comment, first disk
    // Made on « Unix »: some tools (macOS's unzip) only read UTF-8 names then. A plain file, rw-r--r--.
    tail.writeUInt32LE((0o100644 << 16) >>> 0, 6)
    tail.writeUInt32LE(this.offset, 10)
    this.central.push(Buffer.concat([Buffer.from([0x50, 0x4b, 1, 2, 20, 3]), common, tail, fileName]))
    await this.write(Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), common, fileName, body]))
  }

  async finish(): Promise<void> {
    const start = this.offset
    const directory = Buffer.concat(this.central)
    const end = Buffer.alloc(22)
    end.writeUInt32LE(0x06054b50, 0)
    end.writeUInt16LE(this.central.length, 8)
    end.writeUInt16LE(this.central.length, 10)
    end.writeUInt32LE(directory.length, 12)
    end.writeUInt32LE(start, 16)
    await this.write(Buffer.concat([directory, end]))
    await this.file.close()
  }

  async abandon(): Promise<void> {
    await this.file.close().catch(() => undefined)
  }

  private async write(data: Buffer): Promise<void> {
    await this.file.writeFile(data)
    this.offset += data.length
  }
}
