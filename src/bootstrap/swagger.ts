import { type INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

import { type AppConfigService } from '@config/app-config.service';

/**
 * Publishes the OpenAPI document.
 *
 * Auth schemes are registered here rather than per controller so that `@ApiBearerAuth`
 * on a route resolves to a real scheme, and the "Authorize" button in the UI works for
 * both token styles the API accepts.
 */
export function setupSwagger(app: INestApplication, config: AppConfigService): void {
  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle(`${config.appName} API`)
      .setDescription(
        'Backend API for the enterprise CMS dashboard.\n\n' +
          '**Response format** — every endpoint returns a standard envelope: ' +
          '`{ success, data, meta?, timestamp, path, requestId }`. Failures return ' +
          '`{ success: false, error: { code, message, details? }, ... }`. Branch on ' +
          '`error.code`, which is stable, rather than on the human-readable message.\n\n' +
          '**Correlation** — every response carries an `x-request-id` header. Quote it ' +
          'when reporting a problem so the exact request can be found in the logs.',
      )
      .setVersion('1.0')
      .addBearerAuth(
        {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
          description: 'Access token. Used by the mobile app and internal services.',
        },
        'access-token',
      )
      .addCookieAuth(
        'access_token',
        {
          type: 'apiKey',
          in: 'cookie',
          description: 'httpOnly cookie session. Used by the browser dashboard.',
        },
        'cookie-auth',
      )
      .addServer(config.appUrl)
      .build(),
    { operationIdFactory: (_controllerKey, methodKey) => methodKey },
  );

  SwaggerModule.setup(config.swaggerPath, app, document, {
    jsonDocumentUrl: `${config.swaggerPath}/json`,
    swaggerOptions: {
      // Survives page reloads, so exploring a protected API does not mean
      // re-pasting a token after every navigation.
      persistAuthorization: true,
      tagsSorter: 'alpha',
      operationsSorter: 'alpha',
      displayRequestDuration: true,
    },
    customSiteTitle: `${config.appName} API Reference`,
  });
}
