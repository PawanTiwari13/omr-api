import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { put, del, get, GetBlobResult } from '@vercel/blob';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';

export interface MaterializedFile {
  localPath: string;
  cleanup: () => void;
}

export type BlobAccessMode = 'private' | 'public';

@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly blobToken: string | undefined;
  private readonly blobAccess: BlobAccessMode;

  constructor(private readonly configService: ConfigService) {
    const token = this.configService.get<string>('BLOB_READ_WRITE_TOKEN')?.trim();
    this.blobToken = token && token.length > 0 ? token : undefined;

    const rawAccess = (this.configService.get<string>('BLOB_ACCESS') || 'private')
      .trim()
      .toLowerCase();
    this.blobAccess = rawAccess === 'public' ? 'public' : 'private';

    this.logger.log(
      this.blobToken
        ? `Storage provider: Vercel Blob (${this.blobAccess} store)`
        : 'Storage provider: Local filesystem fallback (BLOB_READ_WRITE_TOKEN not set)',
    );
  }

  isBlobEnabled(): boolean {
    return Boolean(this.blobToken);
  }

  getBlobAccess(): BlobAccessMode {
    return this.blobAccess;
  }

  /**
   * Uploads a Buffer to Vercel Blob when configured, or writes to local fallback path.
   * For private Blob stores, returns "storage/blob/<pathname>" so NestJS streams it cleanly
   * to browsers (<img> previews & PDF downloads) without exposing the BLOB_READ_WRITE_TOKEN.
   */
  async uploadBuffer(
    buffer: Buffer,
    blobPathname: string,
    contentType: string,
    localRelativePath: string,
  ): Promise<string> {
    if (this.blobToken) {
      const cleanPath = blobPathname.replace(/^\/+/, '');
      const result = await put(cleanPath, buffer, {
        access: this.blobAccess,
        token: this.blobToken,
        contentType,
        addRandomSuffix: true,
      });

      if (this.blobAccess === 'private') {
        return `storage/blob/${result.pathname.replace(/^\/+/, '')}`;
      }
      return result.url;
    }

    const absTarget = path.resolve(process.cwd(), localRelativePath);
    const dir = path.dirname(absTarget);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(absTarget, buffer);
    return localRelativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  }

  /**
   * Uploads an existing file on disk to Vercel Blob (and optionally removes the temp file),
   * or keeps and returns the web-relative local path when Blob is not enabled.
   */
  async uploadLocalFile(
    localFilePath: string,
    blobPathname: string,
    contentType: string,
    localRelativePath: string,
    removeLocalAfterUpload: boolean = false,
  ): Promise<string> {
    if (this.blobToken) {
      const buffer = fs.readFileSync(localFilePath);
      const storedPath = await this.uploadBuffer(
        buffer,
        blobPathname,
        contentType,
        localRelativePath,
      );
      if (removeLocalAfterUpload) {
        try {
          fs.unlinkSync(localFilePath);
        } catch (_) {}
      }
      return storedPath;
    }

    return localRelativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  }

  /**
   * Fetches a blob stream from Vercel Blob (supports private & public stores + conditional ETag).
   */
  async getBlobStream(
    pathnameOrUrl: string,
    ifNoneMatch?: string,
  ): Promise<GetBlobResult | null> {
    if (!this.blobToken) return null;

    const cleanTarget = pathnameOrUrl.startsWith('http')
      ? pathnameOrUrl
      : pathnameOrUrl.replace(/^\/+/, '');

    try {
      return await get(cleanTarget, {
        access: this.blobAccess,
        token: this.blobToken,
        ifNoneMatch,
      });
    } catch (err: any) {
      if (err?.name === 'BlobNotFoundError') {
        return null;
      }
      throw err;
    }
  }

  /**
   * Ensures a file stored in Vercel Blob (private proxy path "storage/blob/...", private/public
   * blob URL, or arbitrary https URL) or locally on disk is available as a local file path
   * for the Python OpenCV OMR engine.
   */
  async materializeToLocalFile(
    filePathOrUrl: string,
    defaultExt: string = 'png',
  ): Promise<MaterializedFile> {
    const normalized = filePathOrUrl.replace(/\\/g, '/').trim();
    const proxyMatch = normalized.match(/^\/?storage\/blob\/(.+)$/i);
    const isPrivateBlobUrl = /\.private\.blob\.vercel-storage\.com/i.test(normalized);

    if (proxyMatch || isPrivateBlobUrl) {
      if (!this.blobToken) {
        throw new Error('BLOB_READ_WRITE_TOKEN is required to read private Vercel Blob files');
      }
      const target = proxyMatch ? proxyMatch[1] : normalized;
      const result = await get(target, {
        access: 'private',
        token: this.blobToken,
      });
      if (!result || result.statusCode !== 200 || !result.stream) {
        throw new Error(`OMR file not found in private Vercel Blob storage: ${target}`);
      }

      const extFromPath = path.extname(result.blob.pathname).replace('.', '').toLowerCase();
      const ext = extFromPath || defaultExt;
      const tmpPath = this.createTempFilePath(ext);

      await pipeline(Readable.fromWeb(result.stream as any), fs.createWriteStream(tmpPath));
      return {
        localPath: tmpPath,
        cleanup: () => {
          try {
            if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
          } catch (_) {}
        },
      };
    }

    if (/^https?:\/\//i.test(normalized)) {
      const response = await fetch(normalized);
      if (!response.ok) {
        throw new Error(`Failed to download OMR sheet from storage (${response.status})`);
      }
      const arrayBuf = await response.arrayBuffer();
      const buffer = Buffer.from(arrayBuf);

      const urlPath = new URL(normalized).pathname;
      const extFromUrl = path.extname(urlPath).replace('.', '').toLowerCase();
      const ext = extFromUrl || defaultExt;
      const tmpPath = this.createTempFilePath(ext);
      fs.writeFileSync(tmpPath, buffer);

      return {
        localPath: tmpPath,
        cleanup: () => {
          try {
            if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
          } catch (_) {}
        },
      };
    }

    const resolved = path.isAbsolute(filePathOrUrl)
      ? filePathOrUrl
      : path.resolve(process.cwd(), filePathOrUrl);

    return {
      localPath: resolved,
      cleanup: () => {},
    };
  }

  async deleteIfBlob(urlOrPath?: string | null): Promise<void> {
    if (!this.blobToken || !urlOrPath) return;

    const normalized = urlOrPath.replace(/\\/g, '/').trim();
    const proxyMatch = normalized.match(/^\/?storage\/blob\/(.+)$/i);
    const target = proxyMatch
      ? proxyMatch[1]
      : /^https?:\/\//i.test(normalized)
        ? normalized
        : null;

    if (!target) return;

    try {
      await del(target, { token: this.blobToken });
    } catch (err: any) {
      this.logger.warn(`Failed to delete blob ${target}: ${err.message}`);
    }
  }

  private createTempFilePath(ext: string): string {
    const tmpDir = path.join(os.tmpdir(), 'smart-omr-work');
    if (!fs.existsSync(tmpDir)) {
      fs.mkdirSync(tmpDir, { recursive: true });
    }
    return path.join(
      tmpDir,
      `sheet_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`,
    );
  }
}
