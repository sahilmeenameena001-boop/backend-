import { Global, Module } from '@nestjs/common';

import { PrismaService } from './prisma.service';

/**
 * Global so feature modules inject `PrismaService` without repeating an import.
 *
 * One instance means one connection pool. Instantiating the client per module would
 * multiply pool size by module count and exhaust the provider's connection limit —
 * the failure appears under load, not in development.
 */
@Global()
@Module({
  providers: [PrismaService],
  exports: [PrismaService],
})
export class PrismaModule {}
