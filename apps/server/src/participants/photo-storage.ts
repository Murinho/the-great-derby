import { open, mkdir, readFile, unlink } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
export interface PhotoStorage {
  put(key: string, bytes: Buffer): Promise<void>;
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
}
export class FilesystemPhotoStorage implements PhotoStorage {
  constructor(private readonly directory: string) {
    if (!isAbsolute(directory))
      throw new Error("PHOTO_STORAGE_DIR must be absolute");
  }
  private path(key: string) {
    if (!/^[0-9a-f-]{36}$/.test(key)) throw new Error("Invalid photo key");
    return join(this.directory, `${key}.jpg`);
  }
  async put(key: string, bytes: Buffer) {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const file = await open(this.path(key), "wx", 0o600);
    try {
      await file.writeFile(bytes);
      await file.sync();
    } finally {
      await file.close();
    }
    const directory = await open(this.directory, "r");
    try {
      await directory.sync();
    } finally {
      await directory.close();
    }
  }
  get(key: string) {
    return readFile(this.path(key));
  }
  async remove(key: string) {
    try {
      await unlink(this.path(key));
    } catch (e) {
      if (!(e && typeof e === "object" && "code" in e && e.code === "ENOENT"))
        throw e;
    }
  }
}
