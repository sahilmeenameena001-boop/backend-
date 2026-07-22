export interface StoredObject {
  /** Provider-agnostic key. The only thing persisted; URLs are derived from it. */
  key: string;
  url: string;
  size: number;
}

/**
 * Storage behind an interface.
 *
 * The database stores a `storageKey`, never a provider URL, so moving from local disk
 * to S3 is a new implementation of this interface plus a config change — no migration
 * of stored rows and no changes at any call site.
 */
export abstract class StorageAdapter {
  abstract save(key: string, data: Buffer, contentType: string): Promise<StoredObject>;
  abstract delete(key: string): Promise<void>;
  abstract exists(key: string): Promise<boolean>;
  abstract urlFor(key: string): string;
}
