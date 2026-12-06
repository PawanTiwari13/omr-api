import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module';
import { ConfigService } from '@nestjs/config';
import * as express from 'express';
import * as path from 'path';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  // Global validation
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: false,
    }),
  );

  const configService = app.get(ConfigService);

  // Enable CORS (supports comma-separated CORS_ORIGIN / FRONTEND_URL for Render & Vercel deploys)
  const defaultOrigins = [
    'http://localhost:5253',
    'http://127.0.0.1:5253',
    'http://localhost:3000',
    'http://127.0.0.1:3000',
  ];
  const envOrigins = (
    configService.get<string>('CORS_ORIGIN') ||
    configService.get<string>('FRONTEND_URL') ||
    ''
  )
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  const allowedOrigins = Array.from(new Set([...defaultOrigins, ...envOrigins]));

  app.enableCors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      const clean = origin.replace(/\/+$/, '');
      if (allowedOrigins.includes('*') || allowedOrigins.includes(clean)) {
        return callback(null, true);
      }
      return callback(new Error(`Origin ${origin} not allowed by CORS`), false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Accept'],
  });

  // Serve local static folders as dev fallback when Vercel Blob is not configured
  const storageDir = path.resolve(process.cwd(), 'storage');
  const uploadsDir = path.resolve(process.cwd(), 'uploads');
  app.use('/storage', express.static(storageDir));
  app.use('/uploads', express.static(uploadsDir));

  const port = configService.get<number>('PORT', 6162);

  await app.listen(port);
  console.log(`\n======================================================`);
  console.log(`🚀 Smart OMR Evaluation System Backend running on port ${port}`);
  console.log(`👉 API base: http://localhost:${port}/api`);
  console.log(`👉 Static Storage: http://localhost:${port}/storage`);
  console.log(`======================================================\n`);
}

bootstrap();

