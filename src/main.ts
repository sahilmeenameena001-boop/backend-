import 'reflect-metadata';

import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { type NestExpressApplication } from '@nestjs/platform-express';

import { AppModule } from './app.module';
import { configureApp } from './bootstrap/configure-app';
import { setupSwagger } from './bootstrap/swagger';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    // Buffered until Winston is installed in `configureApp`, so early framework
    // messages are not emitted in a different format from everything that follows.
    bufferLogs: true,
    // Nest registers its own body parser before any `app.use()` middleware. That
    // parser consumes the request stream, so the one configured in `configureApp` —
    // the one whose `verify` hook captures the raw bytes — would never see a body,
    // and every webhook signature would fail to verify. Disabling it here leaves a
    // single parser, ours, in the chain.
    bodyParser: false,
  });

  const config = configureApp(app);

  if (config.swaggerEnabled) {
    setupSwagger(app, config);
  }

  await app.listen(config.port);

  const logger = new Logger('Bootstrap');
  logger.log(`${config.appName} listening on ${config.appUrl} [${config.nodeEnv}]`);
  logger.log(`API base path: /${config.apiPrefix}/v1`);

  if (config.swaggerEnabled) {
    logger.log(`API reference: ${config.appUrl}/${config.swaggerPath}`);
  }
}

void bootstrap().catch((error: unknown) => {
  // The logger may not exist yet if configuration validation failed, so this is the
  // one place a bare console write is correct.
  console.error('Application failed to start:', error);
  process.exit(1);
});
