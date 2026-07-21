import { SetMetadata } from '@nestjs/common';

export const RAW_RESPONSE_KEY = 'rawResponse';

/**
 * Opts a handler out of the standard response envelope.
 *
 * Needed for endpoints whose body shape is dictated by an external consumer rather
 * than by us — file downloads, health probes read by orchestrators, and webhook
 * acknowledgements that n8n expects in a fixed format.
 */
export const RawResponse = () => SetMetadata(RAW_RESPONSE_KEY, true);
