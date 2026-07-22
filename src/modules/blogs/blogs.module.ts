import { Module } from '@nestjs/common';

import { TagsModule } from '@modules/tags/tags.module';

import { BlogsController } from './blogs.controller';
import { BlogsService } from './blogs.service';
import { ScheduledPublisherService } from './scheduled-publisher.service';

@Module({
  imports: [TagsModule],
  controllers: [BlogsController],
  providers: [BlogsService, ScheduledPublisherService],
  exports: [BlogsService],
})
export class BlogsModule {}
