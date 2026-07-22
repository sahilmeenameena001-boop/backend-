import { Module } from '@nestjs/common';

import { TagsModule } from '@modules/tags/tags.module';

import { N8nController } from './n8n.controller';
import { N8nSignatureGuard } from './n8n-signature.guard';
import { N8nService } from './n8n.service';

@Module({
  imports: [TagsModule],
  controllers: [N8nController],
  providers: [N8nService, N8nSignatureGuard],
  exports: [N8nService],
})
export class N8nModule {}
