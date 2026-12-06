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

  // Enable CORS
  app.enableCors({
    origin: [
      'http://localhost:5253',
      'http://127.0.0.1:5253',
      'http://localhost:3000',
      'http://127.0.0.1:3000',
    ],
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Accept'],
  });

  // Serve static folders for uploaded files & templates
  const storageDir = path.resolve(process.cwd(), 'storage');
  const uploadsDir = path.resolve(process.cwd(), 'uploads');
  app.use('/storage', express.static(storageDir));
  app.use('/uploads', express.static(uploadsDir));

  const configService = app.get(ConfigService);
  const port = configService.get<number>('PORT', 6162);

  await app.listen(port);
  console.log(`\n======================================================`);
  console.log(`🚀 Smart OMR Evaluation System Backend running on port ${port}`);
  console.log(`👉 API base: http://localhost:${port}/api`);
  console.log(`👉 Static Storage: http://localhost:${port}/storage`);
  console.log(`======================================================\n`);
}

bootstrap();

