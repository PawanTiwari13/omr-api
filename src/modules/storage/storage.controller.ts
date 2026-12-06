import {
  BadRequestException,
  Controller,
  Get,
  Logger,
  NotFoundException,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { Request, Response } from 'express';
import * as path from 'path';
import { Readable } from 'stream';
import { StorageService } from './storage.service';

@Controller('storage/blob')
export class StorageController {
  private readonly logger = new Logger(StorageController.name);

  constructor(private readonly storage: StorageService) {}

  /**
   * Streams private Vercel Blob assets (OMR template PNG previews, template PDFs,
   * submitted sheets, and annotated overlays) securely through the backend.
   * Example: GET /storage/blob/templates/69f4cf56-xxx.png
   */
  @Get('*')
  async servePrivateBlob(
    @Req() req: Request,
    @Res() res: Response,
    @Query('download') download?: string,
  ) {
    let pathname: string;
    try {
      pathname = decodeURIComponent(req.path.replace(/^\/storage\/blob\/+/, '')).trim();
    } catch {
      throw new BadRequestException('Malformed storage path');
    }

    if (!pathname || pathname.includes('..') || pathname.startsWith('/')) {
      throw new BadRequestException('Invalid storage path');
    }

    if (!this.storage.isBlobEnabled()) {
      throw new NotFoundException('Blob storage is not configured');
    }

    const ifNoneMatch =
      typeof req.headers['if-none-match'] === 'string'
        ? req.headers['if-none-match']
        : undefined;

    const result = await this.storage.getBlobStream(pathname, ifNoneMatch);
    if (!result) {
      throw new NotFoundException('Stored file not found');
    }

    if (result.statusCode === 304) {
      res.status(304).end();
      return;
    }

    res.setHeader('Content-Type', result.blob.contentType || 'application/octet-stream');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    if (result.blob.etag) {
      res.setHeader('ETag', result.blob.etag);
    }
    if (typeof result.blob.size === 'number') {
      res.setHeader('Content-Length', String(result.blob.size));
    }
    if (download === '1' || download === 'true') {
      const filename = path.posix.basename(result.blob.pathname);
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    }

    const nodeStream = Readable.fromWeb(result.stream as any);
    nodeStream.on('error', (err) => {
      this.logger.error(`Error streaming blob ${pathname}: ${err.message}`);
      if (!res.headersSent) {
        res.status(500).end();
      } else {
        res.destroy(err);
      }
    });
    nodeStream.pipe(res);
  }
}

