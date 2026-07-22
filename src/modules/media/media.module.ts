import { Module } from '@nestjs/common';

import { LocalStorageAdapter } from '@infrastructure/storage/local-storage.adapter';
import { StorageAdapter } from '@infrastructure/storage/storage.adapter';

import { MediaController } from './media.controller';
import { MediaService } from './media.service';

@Module({
  controllers: [MediaController],
  providers: [
    MediaService,
    // Bound to the abstract class, so swapping in an S3 implementation is a change
    // here and nowhere else.
    { provide: StorageAdapter, useClass: LocalStorageAdapter },
  ],
  exports: [MediaService, StorageAdapter],
})
export class MediaModule {}
