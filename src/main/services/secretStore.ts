import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { safeStorage, app } from 'electron';

type EncryptedSecretMap = Record<string, string>;

export class SecretStore {
  private readonly filePath = path.join(app.getPath('userData'), 'secrets.json');
  private cache: EncryptedSecretMap | null = null;
  private readonly seededEnvironment = new Set<string>();

  async get(name: string): Promise<string | null> {
    const secrets = await this.readSecrets();
    const fromEnvironment = process.env[name]?.trim();
    if (fromEnvironment) {
      // An explicitly supplied value replaces a stored key, so rotation works.
      if (!this.seededEnvironment.has(name)) {
        this.seededEnvironment.add(name);
        try {
          if (await safeStorage.isAsyncEncryptionAvailable()) {
            secrets[name] = (await safeStorage.encryptStringAsync(fromEnvironment)).toString('base64');
            await this.writeSecrets(secrets);
          }
        } catch (error) {
          this.seededEnvironment.delete(name);
          throw error;
        }
      }
      return fromEnvironment;
    }
    const encoded = secrets[name];
    if (encoded && await safeStorage.isAsyncEncryptionAvailable()) {
      try {
        const decrypted = await safeStorage.decryptStringAsync(Buffer.from(encoded, 'base64'));
        if (decrypted.shouldReEncrypt) {
          secrets[name] = (await safeStorage.encryptStringAsync(decrypted.result)).toString('base64');
          await this.writeSecrets(secrets);
        }
        return decrypted.result;
      } catch {
        // Fall back to an explicitly configured environment variable when stored data is unreadable.
      }
    }

    return null;
  }

  async set(name: string, value: string): Promise<void> {
    const secrets = await this.readSecrets();
    if (await safeStorage.isAsyncEncryptionAvailable()) {
      secrets[name] = (await safeStorage.encryptStringAsync(value)).toString('base64');
      await this.writeSecrets(secrets);
    } else {
      throw new Error('Encryption not available');
    }
  }

  private async readSecrets(): Promise<EncryptedSecretMap> {
    if (this.cache) return this.cache;
    try {
      const raw: unknown = JSON.parse(await readFile(this.filePath, 'utf8'));
      if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
        const entries = Object.entries(raw).filter((entry): entry is [string, string] => typeof entry[1] === 'string');
        this.cache = Object.fromEntries(entries);
      } else {
        this.cache = {};
      }
    } catch {
      this.cache = {};
    }
    return this.cache;
  }

  private async writeSecrets(secrets: EncryptedSecretMap): Promise<void> {
    this.cache = secrets;
    await writeFile(this.filePath, `${JSON.stringify(secrets, null, 2)}\n`, 'utf8');
  }
}
