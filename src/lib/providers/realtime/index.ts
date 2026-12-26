export * from './types';
export * from './openaiRealtime';
export * from './geminiLive';

import { GeminiLiveClient } from './geminiLive';
import { OpenAIRealtimeClient } from './openaiRealtime';
import type { RealtimeClient, RealtimeProviderId, RealtimeSessionConfig } from './types';

export function createRealtimeClient(
  provider: RealtimeProviderId,
  config: RealtimeSessionConfig = {}
): RealtimeClient {
  switch (provider) {
    case 'openai_realtime':
      return new OpenAIRealtimeClient(config);
    case 'gemini_live':
      return new GeminiLiveClient(config);
    default: {
      const exhaustive: never = provider;
      throw new Error(`Unsupported realtime provider: ${String(exhaustive)}`);
    }
  }
}
