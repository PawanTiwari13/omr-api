import { Injectable, OnModuleInit, OnModuleDestroy, NotFoundException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }

  /**
   * Resolves an exam identifier (UUID, slug, or exam code) to the canonical exam UUID
   */
  async resolveExamId(slugOrId: string): Promise<string> {
    if (!slugOrId) {
      throw new NotFoundException('Exam identifier must be provided');
    }

    const trimmed = slugOrId.trim();

    // 1. UUID check
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed);
    if (isUuid) {
      const byId = await this.exam.findUnique({
        where: { id: trimmed },
        select: { id: true },
      });
      if (byId) return byId.id;
    }

    // 2. Exact slug match
    const normalizedSlug = trimmed.toLowerCase();
    const bySlug = await this.exam.findUnique({
      where: { slug: normalizedSlug },
      select: { id: true },
    });
    if (bySlug) return bySlug.id;

    // 3. Exact code match
    const byCode = await this.exam.findUnique({
      where: { code: trimmed.toUpperCase() },
      select: { id: true },
    });
    if (byCode) return byCode.id;

    // 4. Case-insensitive search on code or slug
    const fallback = await this.exam.findFirst({
      where: {
        OR: [
          { slug: { equals: normalizedSlug, mode: 'insensitive' } },
          { code: { equals: trimmed, mode: 'insensitive' } },
        ],
      },
      select: { id: true },
    });
    if (fallback) return fallback.id;

    throw new NotFoundException(`Examination not found for identifier "${slugOrId}"`);
  }
}

