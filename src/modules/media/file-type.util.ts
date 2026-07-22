import { MediaType } from '@infrastructure/prisma/generated/client';

export interface DetectedType {
  mimeType: string;
  extension: string;
  mediaType: MediaType;
}

interface Signature {
  mimeType: string;
  extension: string;
  mediaType: MediaType;
  /** Byte pattern; `null` matches any byte at that position. */
  magic: (number | null)[];
  offset?: number;
  /** Extra bytes that must appear at a further offset (used by RIFF containers). */
  also?: { offset: number; bytes: number[] };
}

/**
 * Magic-number signatures for every accepted format.
 *
 * The `Content-Type` header and the filename extension are both supplied by the
 * client and neither is evidence of anything: renaming `shell.php` to `photo.jpg` and
 * declaring `image/jpeg` is the standard way an upload endpoint becomes remote code
 * execution. Reading the actual leading bytes is the only check that cannot be
 * spoofed by relabelling.
 */
const SIGNATURES: Signature[] = [
  {
    mimeType: 'image/jpeg',
    extension: 'jpg',
    mediaType: MediaType.IMAGE,
    magic: [0xff, 0xd8, 0xff],
  },
  {
    mimeType: 'image/png',
    extension: 'png',
    mediaType: MediaType.IMAGE,
    magic: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  },
  {
    mimeType: 'image/gif',
    extension: 'gif',
    mediaType: MediaType.IMAGE,
    magic: [0x47, 0x49, 0x46, 0x38],
  },
  {
    // RIFF....WEBP — the container tag alone is ambiguous, so the format is confirmed
    // by the WEBP marker at offset 8.
    mimeType: 'image/webp',
    extension: 'webp',
    mediaType: MediaType.IMAGE,
    magic: [0x52, 0x49, 0x46, 0x46],
    also: { offset: 8, bytes: [0x57, 0x45, 0x42, 0x50] },
  },
  {
    mimeType: 'image/avif',
    extension: 'avif',
    mediaType: MediaType.IMAGE,
    magic: [null, null, null, null, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66],
  },
  {
    mimeType: 'application/pdf',
    extension: 'pdf',
    mediaType: MediaType.DOCUMENT,
    magic: [0x25, 0x50, 0x44, 0x46],
  },
  {
    mimeType: 'video/mp4',
    extension: 'mp4',
    mediaType: MediaType.VIDEO,
    magic: [null, null, null, null, 0x66, 0x74, 0x79, 0x70],
  },
  {
    mimeType: 'audio/mpeg',
    extension: 'mp3',
    mediaType: MediaType.AUDIO,
    magic: [0x49, 0x44, 0x33],
  },
];

/**
 * SVG is deliberately absent from the accepted formats.
 *
 * An SVG is an XML document that can carry `<script>` and event handlers, so serving
 * user-uploaded SVG from the application's own origin is stored XSS with extra steps.
 * Accepting it safely would require rasterising or sanitising every file; refusing it
 * is simpler and costs almost nothing.
 */
export const REJECTED_EXTENSIONS = ['svg', 'html', 'htm', 'xhtml', 'xml', 'js', 'php'];

function matches(buffer: Buffer, signature: Signature): boolean {
  const offset = signature.offset ?? 0;

  if (buffer.length < offset + signature.magic.length) {
    return false;
  }

  for (const [index, expected] of signature.magic.entries()) {
    if (expected !== null && buffer[offset + index] !== expected) {
      return false;
    }
  }

  if (signature.also) {
    const { offset: alsoOffset, bytes } = signature.also;

    if (buffer.length < alsoOffset + bytes.length) {
      return false;
    }

    for (const [index, expected] of bytes.entries()) {
      if (buffer[alsoOffset + index] !== expected) {
        return false;
      }
    }
  }

  return true;
}

/** Returns the detected type, or null when the bytes match no accepted format. */
export function detectFileType(buffer: Buffer): DetectedType | null {
  for (const signature of SIGNATURES) {
    if (matches(buffer, signature)) {
      return {
        mimeType: signature.mimeType,
        extension: signature.extension,
        mediaType: signature.mediaType,
      };
    }
  }

  return null;
}

/**
 * Strips a filename down to something safe to echo back and store.
 *
 * Directory separators, null bytes and leading dots are removed, so the value cannot
 * be used for traversal if it ever reaches a path, and cannot produce a hidden file.
 */
export function sanitizeFilename(name: string, maxLength = 200): string {
  const cleaned = [...name]
    // Control characters (including NUL) are dropped by code point rather than by a
    // regex range, which is easy to corrupt silently when a file is re-encoded.
    .filter((char) => (char.codePointAt(0) ?? 0) > 31)
    .join('')
    .replace(/[/\\]/g, '_')
    // Leading dots would produce a hidden file, and `..` a traversal segment.
    .replace(/^\.+/, '')
    .replace(/[^\w.\- ]/g, '')
    .trim();

  return (cleaned || 'file').slice(0, maxLength);
}
