import { safeStorage } from "electron";
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";

/** Secrets never cross IPC. DPAPI is required; no plaintext fallback. */
export class Vault {
  private queue = Promise.resolve();
  private directory: string;
  constructor(directory: string) { this.directory = directory; }
  async read<T>(key: string, fallback: T): Promise<T> {
    if (!safeStorage.isEncryptionAvailable())
      throw Error("Windows credential protection is unavailable.");
    try {
      return JSON.parse(
        safeStorage.decryptString(
          await readFile(join(this.directory, key + ".bin")),
        ),
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return fallback;
      throw Error("Protected local data could not be opened.");
    }
  }
  remove(key: string) {
    const operation = this.queue.then(() => rm(join(this.directory, key + ".bin"), { force: true }));
    this.queue = operation.catch(() => {});
    return operation;
  }
  write(key: string, value: unknown) {
    const operation = this.queue.then(async () => {
      if (!safeStorage.isEncryptionAvailable())
        throw Error("Windows credential protection is unavailable.");
      await mkdir(this.directory, { recursive: true });
      const path = join(this.directory, key + ".bin");
      // On the disk itself before it takes the file's place: a power cut right after the rename would otherwise leave an
      // empty file where the last good copy was.
      const file = await open(path + ".tmp", "w");
      try { await file.writeFile(safeStorage.encryptString(JSON.stringify(value))); await file.sync(); }
      finally { await file.close(); }
      // Windows refuses while anything has the old copy open (a read of Clem's own, a virus scan): a moment later it goes.
      for (let wait = 10; ; wait *= 3) {
        try { await rename(path + ".tmp", path); break; }
        catch (error) {
          if (wait > 1000 || !["EPERM", "EACCES", "EBUSY"].includes((error as NodeJS.ErrnoException).code || "")) throw error;
          await new Promise((done) => setTimeout(done, wait));
        }
      }
    });
    this.queue = operation.catch(() => {});
    return operation;
  }
}
