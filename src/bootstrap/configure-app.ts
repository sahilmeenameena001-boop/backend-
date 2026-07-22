import { join } from 'node:path';

import { ValidationPipe, VersioningType } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { type NestExpressApplication } from '@nestjs/platform-express';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import express from 'express';
import helmet from 'helmet';
import { WINSTON_MODULE_NEST_PROVIDER, WINSTON_MODULE_PROVIDER } from 'nest-winston';
import { type Logger as WinstonLogger } from 'winston';

import { AllExceptionsFilter } from '@common/filters/all-exceptions.filter';
import { PrismaExceptionFilter } from '@common/filters/prisma-exception.filter';
import { LoggingInterceptor } from '@common/interceptors/logging.interceptor';
import { ResponseInterceptor } from '@common/interceptors/response.interceptor';
import { validationExceptionFactory } from '@common/pipes/validation-exception.factory';
import { TimeoutInterceptor } from '@common/interceptors/timeout.interceptor';
import { AppConfigService } from '@config/app-config.service';

/**
 * Applies every global concern to the application instance.
 *
 * This lives apart from `main.ts` so end-to-end tests boot the *same* configuration
 * that production runs. Configuring globals inline in `bootstrap()` is the usual way
 * a suite ends up passing against an app whose validation, envelope and error
 * handling differ from the deployed one.
 */
export function configureApp(app: NestExpressApplication): AppConfigService {
  const config = app.get(AppConfigService);
  const winstonLogger = app.get<WinstonLogger>(WINSTON_MODULE_PROVIDER);

  app.useLogger(app.get(WINSTON_MODULE_NEST_PROVIDER));

  // ---- Security ----

  app.use(
    helmet({
      // The Swagger UI loads inline styles and scripts; a strict CSP would blank it.
      // The API itself serves JSON, where CSP is not the relevant control.
      contentSecurityPolicy: config.isProduction ? undefined : false,
      crossOriginEmbedderPolicy: false,
      hsts: config.isProduction
        ? { maxAge: 31_536_000, includeSubDomains: true, preload: true }
        : false,
    }),
  );

  app.enableCors({
    origin: config.corsOrigins.includes('*') ? true : config.corsOrigins,
    // Required for the dashboard's httpOnly cookie session to be sent cross-origin.
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id', 'Idempotency-Key'],
    exposedHeaders: ['X-Request-Id'],
    maxAge: 86_400,
  });

  app.use(cookieParser(config.cookieSecret));
  app.use(compression());

  // Bounded body size: an unbounded parser is a trivial memory-exhaustion vector.
  app.use(
    express.json({
      limit: config.bodyLimit,
      // Retains the exact bytes received so webhook signatures can be verified against
      // them. Re-serialising the parsed object yields different bytes for the same
      // JSON — key order, spacing and number formatting all vary — and every signature
      // would fail. Only kept for the webhook path, so ordinary requests do not carry
      // a second copy of their body in memory.
      verify: (req, _res, buf) => {
        if (req.url?.includes('/webhooks/')) {
          (req as express.Request & { rawBody?: Buffer }).rawBody = Buffer.from(buf);
        }
      },
    }),
  );
  app.use(express.urlencoded({ extended: true, limit: config.bodyLimit }));

  // Serves locally stored uploads. `index: false` prevents directory listing, and
  // the long max-age is safe because stored keys are UUIDs — a file's bytes never
  // change under the same URL.
  app.useStaticAssets(join(process.cwd(), 'uploads'), {
    prefix: '/uploads/',
    index: false,
    maxAge: '30d',
    setHeaders: (res: express.Response) => {
      // `nosniff` stops the browser second-guessing the declared content type, which
      // is what turns a file that merely looks like markup into executable HTML in
      // our own origin.
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', 'inline');
    },
  });

  // Trust the first proxy hop so `req.ip` reflects the real client behind a load
  // balancer — rate limiting and audit logs are worthless if every request appears
  // to originate from the proxy.
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // ---- API surface ----

  app.setGlobalPrefix(config.apiPrefix);
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });

  app.useGlobalPipes(
    new ValidationPipe({
      // Unknown properties are rejected rather than silently dropped, so a client
      // sending `isAdmin: true` to a profile update gets an error instead of a
      // false sense that it was honoured.
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
      validationError: { target: false, value: false },
      // Preserves the real property name for each failure instead of leaving the
      // filter to parse it out of the message text.
      exceptionFactory: validationExceptionFactory,
    }),
  );

  app.useGlobalInterceptors(
    new LoggingInterceptor(winstonLogger),
    new TimeoutInterceptor(config.requestTimeoutMs),
    new ResponseInterceptor(app.get(Reflector)),
  );
  // The Prisma filter inspects database errors first and delegates anything else to
  // the catch-all, so both are registered as a single chain rather than relying on
  // Nest's filter ordering.
  const catchAll = new AllExceptionsFilter(winstonLogger, config.isProduction);
  app.useGlobalFilters(new PrismaExceptionFilter(catchAll));

  // Lets in-flight requests finish and connections close cleanly on SIGTERM instead
  // of being severed mid-response during a rolling deploy.
  app.enableShutdownHooks();

  return config;
}
