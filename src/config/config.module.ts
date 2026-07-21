import { Global, Module } from '@nestjs/common';
import { ConfigModule as NestConfigModule } from '@nestjs/config';

import { AppConfigService } from './app-config.service';
import { validateEnv } from './env.schema';

/**
 * Global so that every module can inject `AppConfigService` without repeating an
 * import. Configuration is a genuine cross-cutting concern — this is one of the few
 * places where a global module is the right call rather than a shortcut.
 */
@Global()
@Module({
  imports: [
    NestConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      expandVariables: true,
      validate: validateEnv,
      // `.env.local` holds developer-specific overrides and is never committed.
      envFilePath: ['.env.local', '.env'],
      // Tests supply their own environment (see test/setup-env.ts). Reading `.env`
      // during a test run makes the suite depend on whatever the developer happens
      // to have configured locally — it would pass on one machine and fail on another.
      ignoreEnvFile: process.env['NODE_ENV'] === 'test',
    }),
  ],
  providers: [AppConfigService],
  exports: [AppConfigService],
})
export class AppConfigModule {}
