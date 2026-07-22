import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, normalize, resolve, sep } from 'node:path';

import { Injectable } from '@nestjs/common';

import { AppConfigService } from '@config/app-config.service';

import { StorageAdapter, type StoredObject } from './storage.adapter';

/**
 * Local-disk storage, for development and single-node deployments.
 *
 * Not suitable for multiple replicas — each would hold a different subset of files.
 * The S3 implementation replaces this without touching the media module.
 */
@Injectable()
export class LocalStorageAdapter extends StorageAdapter {
  private readonly root: string;

  constructor(private readonly config: AppConfigService) {
    super();
    this.root = resolve(process.cwd(), 'uploads');
  }

  /**
   * Resolves a key to an absolute path, refusing anything that escapes the root.
   *
   * Keys are generated internally today, but this is the single point where a
   * user-influenced key could become a path — `../../.env` written through an
   * unchecked join is how an upload endpoint becomes arbitrary file write.
   */
  private pathFor(key: string): string {
    const target = resolve(this.root, normalize(key));

    if (target !== this.root && !target.startsWith(this.root + sep)) {
      throw new Error(`Refusing to access a path outside the storage root: ${key}`);
    }

    return target;
  }

  async save(key: string, data: Buffer, _contentType: string): Promise<StoredObject> {
    const path = this.pathFor(key);

    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, data);

    return { key, url: this.urlFor(key), size: data.byteLength };
  }

  async delete(key: string): Promise<void> {
    // `force` so deleting an already-missing file is not an error: the caller's intent
    // is "ensure this is gone", and a failed prior delete should not block cleanup.
    await rm(this.pathFor(key), { force: true });
  }

  async exists(key: string): Promise<boolean> {
    try {
      await stat(this.pathFor(key));
      return true;
    } catch {
      return false;
    }
  }

  urlFor(key: string): string {
    return `${this.config.appUrl}/uploads/${key.split(sep).join('/')}`;
  }

  /** Absolute path to the served directory, for the static file middleware. */
  get servedDirectory(): string {
    return join(this.root);
  }
}
