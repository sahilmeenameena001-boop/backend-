import { Global, Module } from '@nestjs/common';
import { WinstonModule } from 'nest-winston';

import { AppConfigModule, AppConfigService } from '@config/index';

import { buildWinstonOptions } from './winston.config';

/**
 * Winston replaces Nest's default logger process-wide (wired in `main.ts`), so
 * framework log lines carry the same structure and correlation IDs as application
 * ones. Global because logging is needed everywhere and importing it per module
 * would be pure ceremony.
 */
@Global()
@Module({
  imports: [
    WinstonModule.forRootAsync({
      imports: [AppConfigModule],
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) =>
        buildWinstonOptions({
          level: config.logLevel,
          isProduction: config.isProduction,
          isTest: config.isTest,
          appName: config.appName,
        }),
    }),
  ],
  exports: [WinstonModule],
})
export class LoggerModule {}
