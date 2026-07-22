import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Body,
  UploadedFile as UploadedFileParam,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';

import { Permissions } from '@common/constants/permission.constant';
import {
  ApiFailureResponse,
  ApiPaginatedResponse,
  ApiStandardResponse,
} from '@common/decorators/api-standard-responses.decorator';
import { CurrentUser } from '@common/decorators/current-user.decorator';
import { RequirePermissions } from '@common/decorators/permissions.decorator';
import { type Paginated } from '@common/interfaces/api-response.interface';
import { type AuthenticatedUser } from '@modules/auth/interfaces/jwt-payload.interface';

import { ListMediaQueryDto, MediaIdParamDto, MediaResponse, UpdateMediaDto } from './dto/media.dto';
import { MediaService, type UploadedFile } from './media.service';

@ApiTags('Media')
@ApiBearerAuth('access-token')
@Controller({ path: 'media', version: '1' })
export class MediaController {
  constructor(private readonly media: MediaService) {}

  @Get()
  @RequirePermissions(Permissions.MEDIA_READ)
  @ApiOperation({ summary: 'List media' })
  @ApiPaginatedResponse(MediaResponse)
  list(@Query() query: ListMediaQueryDto): Promise<Paginated<MediaResponse>> {
    return this.media.list(query);
  }

  @Get(':id')
  @RequirePermissions(Permissions.MEDIA_READ)
  @ApiOperation({ summary: 'Get a media item' })
  @ApiStandardResponse(MediaResponse)
  findOne(@Param() params: MediaIdParamDto): Promise<MediaResponse> {
    return this.media.findById(params.id);
  }

  @Post()
  @RequirePermissions(Permissions.MEDIA_UPLOAD)
  @HttpCode(HttpStatus.CREATED)
  // Held in memory rather than written to disk first: the file is validated by its
  // magic bytes and re-encoded before anything is persisted, so an unvalidated file
  // never touches the filesystem. The 10 MB cap keeps memory bounded.
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024, files: 1 } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiOperation({
    summary: 'Upload a file',
    description:
      'The declared content type is ignored — the format is determined from the file’s ' +
      'leading bytes. Images are re-encoded, which strips EXIF (including GPS data) and ' +
      'guarantees the stored bytes are a real image. SVG is not accepted, because it can ' +
      'carry scripts. A WebP thumbnail is generated for images.',
  })
  @ApiStandardResponse(MediaResponse)
  @ApiFailureResponse(400, 'VALIDATION_ERROR', 'Unsupported or corrupt file')
  @ApiFailureResponse(413, 'PAYLOAD_TOO_LARGE', 'The file exceeds 10 MB')
  upload(
    @UploadedFileParam() file: UploadedFile,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<MediaResponse> {
    return this.media.upload(file, user);
  }

  @Patch(':id')
  @RequirePermissions(Permissions.MEDIA_UPDATE)
  @ApiOperation({
    summary: 'Update media metadata',
    description: 'Alt text and caption only — the file itself is immutable.',
  })
  @ApiStandardResponse(MediaResponse)
  update(@Param() params: MediaIdParamDto, @Body() dto: UpdateMediaDto): Promise<MediaResponse> {
    return this.media.update(params.id, dto);
  }

  @Delete(':id')
  @RequirePermissions(Permissions.MEDIA_DELETE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Soft-delete media',
    description:
      'Refused while the item is a blog’s featured image. Deleting somebody else’s ' +
      'upload requires media:delete_any.',
  })
  @ApiFailureResponse(409, 'DEPENDENT_RESOURCES_EXIST', 'Still used as a featured image')
  remove(@Param() params: MediaIdParamDto, @CurrentUser() user: AuthenticatedUser): Promise<void> {
    return this.media.remove(params.id, user);
  }
}
