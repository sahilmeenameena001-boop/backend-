import { randomUUID } from 'node:crypto';

import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import sharp from 'sharp';
import { type Logger } from 'winston';

import { ErrorCode } from '@common/constants/error-code.constant';
import { Permissions } from '@common/constants/permission.constant';
import { AppException, ResourceNotFoundException } from '@common/exceptions/app.exception';
import { type Paginated } from '@common/interfaces/api-response.interface';
import { paginate } from '@common/utils/pagination.util';
import { stripHtml } from '@common/utils/sanitize.util';
import { MediaType } from '@infrastructure/prisma/generated/client';
import { PrismaService } from '@infrastructure/prisma/prisma.service';
import { StorageAdapter } from '@infrastructure/storage/storage.adapter';
import { type AuthenticatedUser } from '@modules/auth/interfaces/jwt-payload.interface';

import { type ListMediaQueryDto, type MediaResponse, type UpdateMediaDto } from './dto/media.dto';
import { detectFileType, sanitizeFilename } from './file-type.util';

export interface UploadedFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

/** Ceiling on decoded pixel count, independent of file size. */
const MAX_PIXELS = 50_000_000;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const THUMBNAIL_WIDTH = 400;

type MediaRecord = {
  id: string;
  filename: string;
  originalName: string;
  mimeType: string;
  type: MediaType;
  size: number;
  url: string;
  thumbnailUrl: string | null;
  width: number | null;
  height: number | null;
  altText: string | null;
  caption: string | null;
  uploadedById: string;
  createdAt: Date;
  _count?: { featuredForBlogs: number };
};

@Injectable()
export class MediaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageAdapter,
    @Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger,
  ) {}

  async list(query: ListMediaQueryDto): Promise<Paginated<MediaResponse>> {
    const where: Record<string, unknown> = {};

    if (query.type) {
      where.type = query.type;
    }

    if (query.uploadedById) {
      where.uploadedById = query.uploadedById;
    }

    if (query.search) {
      where.OR = [
        { originalName: { contains: query.search, mode: 'insensitive' } },
        { altText: { contains: query.search, mode: 'insensitive' } },
      ];
    }

    const [total, media] = await Promise.all([
      this.prisma.db.media.count({ where }),
      this.prisma.db.media.findMany({
        where,
        include: { _count: { select: { featuredForBlogs: true } } },
        orderBy: [{ [query.sortBy]: query.sortOrder }, { id: 'asc' }],
        skip: query.skip,
        take: query.limit,
      }),
    ]);

    return paginate(
      media.map((m) => this.toResponse(m)),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(id: string): Promise<MediaResponse> {
    const media = await this.prisma.db.media.findUnique({
      where: { id },
      include: { _count: { select: { featuredForBlogs: true } } },
    });

    if (!media) {
      throw new ResourceNotFoundException('Media', id);
    }

    return this.toResponse(media);
  }

  /**
   * Stores an uploaded file.
   *
   * The declared MIME type is ignored entirely — the type is determined from the
   * leading bytes. Images are additionally re-encoded through sharp, which both
   * strips EXIF (location data in an uploaded photo is a privacy leak the uploader
   * rarely intends) and guarantees the stored bytes are a real image rather than a
   * polyglot file that is valid in two formats at once.
   */
  async upload(file: UploadedFile, user: AuthenticatedUser): Promise<MediaResponse> {
    if (!file.buffer || file.buffer.byteLength === 0) {
      throw new AppException(
        ErrorCode.BAD_REQUEST,
        'The uploaded file is empty',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (file.buffer.byteLength > MAX_FILE_BYTES) {
      throw new AppException(
        ErrorCode.PAYLOAD_TOO_LARGE,
        `Files may be at most ${MAX_FILE_BYTES / 1024 / 1024} MB`,
        HttpStatus.PAYLOAD_TOO_LARGE,
      );
    }

    const detected = detectFileType(file.buffer);

    if (!detected) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'Unsupported file type. Accepted: JPEG, PNG, GIF, WebP, AVIF, PDF, MP4, MP3.',
        HttpStatus.BAD_REQUEST,
        [{ field: 'file', message: 'the file contents do not match any accepted format' }],
      );
    }

    const originalName = sanitizeFilename(file.originalname);
    const key = `${new Date().getFullYear()}/${randomUUID()}.${detected.extension}`;

    let data = file.buffer;
    let width: number | null = null;
    let height: number | null = null;
    let thumbnailUrl: string | null = null;

    if (detected.mediaType === MediaType.IMAGE) {
      const processed = await this.processImage(file.buffer, detected.extension);

      data = processed.data;
      width = processed.width;
      height = processed.height;

      const thumbnailKey = `${key.replace(/\.[^.]+$/, '')}_thumb.webp`;
      const thumbnail = await this.buildThumbnail(file.buffer);
      const stored = await this.storage.save(thumbnailKey, thumbnail, 'image/webp');

      thumbnailUrl = stored.url;
    }

    const stored = await this.storage.save(key, data, detected.mimeType);

    const media = await this.prisma.db.media.create({
      data: {
        filename: key.split('/').pop() ?? key,
        originalName,
        mimeType: detected.mimeType,
        type: detected.mediaType,
        size: stored.size,
        storageKey: key,
        url: stored.url,
        thumbnailUrl,
        width,
        height,
        uploadedById: user.id,
      },
      include: { _count: { select: { featuredForBlogs: true } } },
    });

    this.logger.info('Media uploaded', {
      context: 'MediaService',
      mediaId: media.id,
      type: detected.mimeType,
      size: stored.size,
      userId: user.id,
    });

    return this.toResponse(media);
  }

  async update(id: string, dto: UpdateMediaDto): Promise<MediaResponse> {
    const existing = await this.prisma.db.media.findUnique({ where: { id } });

    if (!existing) {
      throw new ResourceNotFoundException('Media', id);
    }

    const media = await this.prisma.db.media.update({
      where: { id },
      data: {
        // Stripped rather than sanitised: these render as plain text in an alt
        // attribute and a caption, where markup has no legitimate use.
        altText: dto.altText !== undefined ? stripHtml(dto.altText) : undefined,
        caption: dto.caption !== undefined ? stripHtml(dto.caption) : undefined,
      },
      include: { _count: { select: { featuredForBlogs: true } } },
    });

    return this.toResponse(media);
  }

  /**
   * Soft-deletes a media item.
   *
   * The underlying file is deliberately left in storage: the row is recoverable, and a
   * blog still referencing the URL would otherwise show a broken image the moment
   * somebody tidies the library. Orphaned files are swept by a scheduled job in
   * Phase 5, once nothing has referenced them for a retention window.
   */
  async remove(id: string, user: AuthenticatedUser): Promise<void> {
    const media = await this.prisma.db.media.findUnique({
      where: { id },
      include: { _count: { select: { featuredForBlogs: true } } },
    });

    if (!media) {
      throw new ResourceNotFoundException('Media', id);
    }

    if (
      media.uploadedById !== user.id &&
      !user.permissions.includes(Permissions.MEDIA_DELETE_ANY)
    ) {
      throw new AppException(
        ErrorCode.INSUFFICIENT_PERMISSIONS,
        'You may only delete media you uploaded',
        HttpStatus.FORBIDDEN,
      );
    }

    if (media._count.featuredForBlogs > 0) {
      throw new AppException(
        ErrorCode.DEPENDENCY_EXISTS,
        `This image is the featured image of ${media._count.featuredForBlogs} blog(s)`,
        HttpStatus.CONFLICT,
      );
    }

    await this.prisma.db.media.delete({ where: { id } });

    this.logger.info('Media soft-deleted', {
      context: 'MediaService',
      mediaId: id,
      userId: user.id,
    });
  }

  // =========================================================================
  // Image processing
  // =========================================================================

  /**
   * Re-encodes an image and reads its dimensions.
   *
   * `limitInputPixels` guards against a decompression bomb: a few-kilobyte PNG can
   * declare gigapixel dimensions and exhaust memory on decode, which a file-size limit
   * alone does not catch.
   */
  private async processImage(
    buffer: Buffer,
    extension: string,
  ): Promise<{ data: Buffer; width: number | null; height: number | null }> {
    try {
      const pipeline = sharp(buffer, { limitInputPixels: MAX_PIXELS, failOn: 'error' })
        // Drops EXIF, including GPS coordinates, while keeping the orientation the
        // metadata implied so the image does not appear rotated.
        .rotate();

      const metadata = await pipeline.metadata();

      // GIF is passed through untouched: re-encoding would flatten the animation.
      const data =
        extension === 'gif'
          ? buffer
          : await pipeline
              .toFormat(extension === 'png' ? 'png' : 'jpeg', { quality: 85 })
              .toBuffer();

      return {
        data,
        width: metadata.width ?? null,
        height: metadata.height ?? null,
      };
    } catch (error) {
      this.logger.warn('Image processing failed', {
        context: 'MediaService',
        error: error instanceof Error ? error.message : String(error),
      });

      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'The image could not be processed. It may be corrupt or too large.',
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  private async buildThumbnail(buffer: Buffer): Promise<Buffer> {
    return (
      sharp(buffer, { limitInputPixels: MAX_PIXELS })
        .rotate()
        // `withoutEnlargement` avoids upscaling a small image into a larger, blurrier one.
        .resize(THUMBNAIL_WIDTH, null, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 80 })
        .toBuffer()
    );
  }

  private toResponse(media: MediaRecord): MediaResponse {
    return {
      id: media.id,
      filename: media.filename,
      originalName: media.originalName,
      mimeType: media.mimeType,
      type: media.type,
      size: media.size,
      url: media.url,
      thumbnailUrl: media.thumbnailUrl,
      width: media.width,
      height: media.height,
      altText: media.altText,
      caption: media.caption,
      uploadedById: media.uploadedById,
      usageCount: media._count?.featuredForBlogs,
      createdAt: media.createdAt,
    };
  }
}
