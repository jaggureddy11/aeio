import { describe, it, expect, beforeEach, vi } from 'vitest';
import worker, { Env, inMemoryRateLimitStore } from '../src/index';
import { invokeBedrockConverse } from '../src/bedrock';

describe('AWS Bedrock Backend Endpoints', () => {
  let mockEnv: Env;

  beforeEach(() => {
    inMemoryRateLimitStore.clear();
    mockEnv = {
      AWS_REGION: 'ap-southeast-2',
      AWS_ACCESS_KEY_ID: 'AKIAIOSFODNN7EXAMPLE',
      AWS_SECRET_ACCESS_KEY: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      BEDROCK_MODEL: 'amazon.nova-pro-v1:0',
      DAILY_MESSAGE_CAP: '30',
    };

    globalThis.fetch = vi.fn().mockImplementation(async (url: string | URL | Request, init?: RequestInit) => {
      const urlStr = String(url);

      if (urlStr.includes('bedrock-runtime.ap-southeast-2.amazonaws.com')) {
        return new Response(
          JSON.stringify({
            output: {
              message: {
                role: 'assistant',
                content: [
                  {
                    text: 'Bedrock response from Amazon Nova Pro: Task analyzed and ready.',
                  },
                ],
              },
            },
            usage: {
              inputTokens: 20,
              outputTokens: 15,
              totalTokens: 35,
            },
            stopReason: 'end_turn',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response('Not found', { status: 404 });
    });
  });

  it('GET /v1/models returns AWS Bedrock model catalog', async () => {
    const req = new Request('https://proxy.aeio.internal/v1/models', { method: 'GET' });
    const res = await worker.fetch(req, mockEnv);
    expect(res.status).toBe(200);
    const body: any = await res.json();
    expect(body.models).toBeDefined();
    expect(body.models.length).toBeGreaterThan(0);
    expect(body.region).toBe('ap-southeast-2');
    expect(body.models.some((m: any) => m.id === 'amazon.nova-pro-v1:0')).toBe(true);
  });

  it('POST /v1/chat routes to AWS Bedrock and formats response', async () => {
    const req = new Request('https://proxy.aeio.internal/v1/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Installation-Id': 'bedrock-client-001',
      },
      body: JSON.stringify({
        messages: [{ role: 'user', content: 'Organize my downloads folder' }],
      }),
    });

    const res = await worker.fetch(req, mockEnv);
    expect(res.status).toBe(200);
    const body: any = await res.json();
    expect(body.role).toBe('assistant');
    expect(body.content[0].text).toContain('Bedrock response from Amazon Nova Pro');
    expect(body.usage.input_tokens).toBe(20);
    expect(body.usage.output_tokens).toBe(15);
  });

  it('POST /v1/agent/plan generates structured execution plan', async () => {
    // Mock Bedrock returning a JSON plan in code fences
    globalThis.fetch = vi.fn().mockImplementation(async () => {
      const planJson = {
        goal: 'Open Spotify and play rock music',
        summary: 'Will launch Spotify and send media play command',
        estimatedSteps: 2,
        steps: [
          {
            stepNumber: 1,
            description: 'Open Spotify app',
            toolName: 'open_app',
            toolArgs: { appName: 'Spotify' },
            requiresApproval: false,
          },
          {
            stepNumber: 2,
            description: 'Start playback of rock genre',
            toolName: 'play_spotify',
            toolArgs: { query: 'classic rock' },
            requiresApproval: false,
          },
        ],
      };

      return new Response(
        JSON.stringify({
          output: {
            message: {
              role: 'assistant',
              content: [{ text: `\`\`\`json\n${JSON.stringify(planJson)}\n\`\`\`` }],
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const req = new Request('https://proxy.aeio.internal/v1/agent/plan', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Installation-Id': 'agent-planner-client',
      },
      body: JSON.stringify({
        goal: 'Open Spotify and play rock music',
        availableTools: [
          { name: 'open_app', description: 'Opens application by name' },
          { name: 'play_spotify', description: 'Plays query on Spotify' },
        ],
      }),
    });

    const res = await worker.fetch(req, mockEnv);
    expect(res.status).toBe(200);
    const body: any = await res.json();
    expect(body.success).toBe(true);
    expect(body.plan.steps).toHaveLength(2);
    expect(body.plan.steps[0].toolName).toBe('open_app');
    expect(body.plan.steps[1].toolName).toBe('play_spotify');
  });

  it('POST /v1/agent/step decides single next action', async () => {
    globalThis.fetch = vi.fn().mockImplementation(async () => {
      const stepJson = {
        thought: 'Spotify is not running yet, I must launch it first.',
        toolName: 'open_app',
        toolArgs: { appName: 'Spotify' },
        isTerminal: false,
      };

      return new Response(
        JSON.stringify({
          output: {
            message: {
              role: 'assistant',
              content: [{ text: `\`\`\`json\n${JSON.stringify(stepJson)}\n\`\`\`` }],
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const req = new Request('https://proxy.aeio.internal/v1/agent/step', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Installation-Id': 'agent-step-client',
      },
      body: JSON.stringify({
        goal: 'Play rock on Spotify',
        stepsHistory: [],
        availableTools: [{ name: 'open_app', description: 'Opens application by name' }],
      }),
    });

    const res = await worker.fetch(req, mockEnv);
    expect(res.status).toBe(200);
    const body: any = await res.json();
    expect(body.success).toBe(true);
    expect(body.decision.toolName).toBe('open_app');
    expect(body.decision.isTerminal).toBe(false);
  });

  it('sustains 20 simultaneous concurrent users with anonymous rate tracking and zero errors', async () => {
    const CONCURRENT_USERS = 20;
    const requests = Array.from({ length: CONCURRENT_USERS }, (_, i) => {
      const clientId = `concurrent-user-${i + 1}`;
      const req = new Request('https://proxy.aeio.internal/v1/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Installation-Id': clientId,
        },
        body: JSON.stringify({
          messages: [{ role: 'user', content: `Query from user ${i + 1}` }],
        }),
      });
      return worker.fetch(req, mockEnv);
    });

    const responses = await Promise.all(requests);
    expect(responses).toHaveLength(CONCURRENT_USERS);

    for (let i = 0; i < responses.length; i++) {
      const res = responses[i];
      expect(res.status).toBe(200);
      const json: any = await res.json();
      expect(json.role).toBe('assistant');
      expect(json.content[0].text).toBeDefined();
    }
  });

  it('invokeBedrockConverse rejects unknown modelId before calling fetch', async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy;

    await expect(
      invokeBedrockConverse(
        {
          modelId: '../evil/model:0',
          messages: [{ role: 'user', content: 'Hello' }],
        },
        {
          accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
          secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
          region: 'ap-southeast-2',
        }
      )
    ).rejects.toThrow(/Unsupported Bedrock model ID/);

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('signs Bedrock requests with %3A-encoded model ID in SigV4 canonicalUri', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-15T12:00:00Z'));

    let capturedInit: RequestInit | undefined;
    globalThis.fetch = vi.fn().mockImplementation(async (_url: string | URL | Request, init?: RequestInit) => {
      capturedInit = init;
      return new Response(
        JSON.stringify({
          output: { message: { role: 'assistant', content: [{ text: 'ok' }] } },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const creds = {
      accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
      secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      region: 'ap-southeast-2',
    };

    try {
      await invokeBedrockConverse(
        {
          modelId: 'amazon.nova-pro-v1:0',
          messages: [{ role: 'user', content: 'hi' }],
        },
        creds
      );

      const headers = capturedInit?.headers as Record<string, string>;
      const auth = headers['Authorization'];
      const payload = String(capturedInit?.body);

      const enc = new TextEncoder();
      const sha256Hex = async (s: string) => {
        const buf = await crypto.subtle.digest('SHA-256', enc.encode(s));
        return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
      };
      const hmac = async (key: ArrayBuffer | Uint8Array, s: string) => {
        const raw = key instanceof Uint8Array ? key : new Uint8Array(key);
        const k = await crypto.subtle.importKey('raw', raw as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
        return crypto.subtle.sign('HMAC', k, enc.encode(s));
      };
      const toHex = (buf: ArrayBuffer) =>
        Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');

      const payloadHash = await sha256Hex(payload);
      const canonicalHeaders =
        `accept:application/json\n` +
        `content-type:application/json\n` +
        `host:bedrock-runtime.ap-southeast-2.amazonaws.com\n` +
        `x-amz-date:20260115T120000Z\n`;
      const signedHeaders = 'accept;content-type;host;x-amz-date';
      const canonicalRequest = [
        'POST',
        '/model/amazon.nova-pro-v1%3A0/converse',
        '',
        canonicalHeaders,
        signedHeaders,
        payloadHash,
      ].join('\n');
      const scope = '20260115/ap-southeast-2/bedrock/aws4_request';
      const stringToSign = ['AWS4-HMAC-SHA256', '20260115T120000Z', scope, await sha256Hex(canonicalRequest)].join('\n');
      const kDate = await hmac(enc.encode('AWS4' + creds.secretAccessKey), '20260115');
      const kRegion = await hmac(kDate, 'ap-southeast-2');
      const kService = await hmac(kRegion, 'bedrock');
      const kSigning = await hmac(kService, 'aws4_request');
      const expectedSig = toHex(await hmac(kSigning, stringToSign));

      expect(auth).toContain(`Signature=${expectedSig}`);
    } finally {
      vi.useRealTimers();
    }
  });

  it('POST /v1/agent/plan and /v1/agent/step return X-RateLimit-* headers and enforce bounds', async () => {
    const planReq = new Request('https://proxy.aeio.internal/v1/agent/plan', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Installation-Id': 'rate-limit-header-client',
      },
      body: JSON.stringify({ goal: 'Check headers' }),
    });
    const planRes = await worker.fetch(planReq, mockEnv);
    expect(planRes.status).toBe(200);
    expect(planRes.headers.get('X-RateLimit-Limit')).toBe('30');
    expect(planRes.headers.get('X-RateLimit-Remaining')).toBe('29');
    expect(planRes.headers.get('X-RateLimit-Reset')).toBeTruthy();

    const stepReq = new Request('https://proxy.aeio.internal/v1/agent/step', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Installation-Id': 'rate-limit-header-client',
      },
      body: JSON.stringify({ goal: 'Check headers step' }),
    });
    const stepRes = await worker.fetch(stepReq, mockEnv);
    expect(stepRes.status).toBe(200);
    expect(stepRes.headers.get('X-RateLimit-Limit')).toBe('30');
    expect(stepRes.headers.get('X-RateLimit-Remaining')).toBe('28');
    expect(stepRes.headers.get('X-RateLimit-Reset')).toBeTruthy();

    // Whitespace-only goal rejected with 400
    const blankGoalRes = await worker.fetch(
      new Request('https://proxy.aeio.internal/v1/agent/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Installation-Id': 'bounds-client' },
        body: JSON.stringify({ goal: '   ' }),
      }),
      mockEnv
    );
    expect(blankGoalRes.status).toBe(400);

    // Oversized goal (> 4000 chars) rejected with 400
    const longGoalRes = await worker.fetch(
      new Request('https://proxy.aeio.internal/v1/agent/step', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Installation-Id': 'bounds-client' },
        body: JSON.stringify({ goal: 'a'.repeat(4001) }),
      }),
      mockEnv
    );
    expect(longGoalRes.status).toBe(400);
  });

  it('POST /v1/agent/plan and /v1/agent/step return 503 when Bedrock is not configured (even if Anthropic is)', async () => {
    const anthropicOnlyEnv: Env = {
      ANTHROPIC_API_KEY: 'sk-ant-test-only',
      DAILY_MESSAGE_CAP: '30',
    };

    for (const path of ['/v1/agent/plan', '/v1/agent/step']) {
      const res = await worker.fetch(
        new Request(`https://proxy.aeio.internal${path}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Installation-Id': 'no-bedrock-client',
          },
          body: JSON.stringify({ goal: 'Open browser' }),
        }),
        anthropicOnlyEnv
      );
      expect(res.status).toBe(503);
      const body: any = await res.json();
      expect(body.error).toBe('bedrock_unconfigured');
      expect(body.message).toContain('AWS Bedrock');
      expect(res.headers.get('X-RateLimit-Limit')).toBe('30');
      expect(res.headers.get('X-RateLimit-Remaining')).toBe('30');
    }
  });

  it('agent system prompts use Aeio without leftover JAGGU codename', async () => {
    const capturedBodies: string[] = [];
    globalThis.fetch = vi.fn().mockImplementation(async (_url: string | URL | Request, init?: RequestInit) => {
      capturedBodies.push(String(init?.body || ''));
      return new Response(
        JSON.stringify({
          output: { message: { role: 'assistant', content: [{ text: '{}' }] } },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    await worker.fetch(
      new Request('https://proxy.aeio.internal/v1/agent/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Installation-Id': 'brand-check' },
        body: JSON.stringify({ goal: 'Test branding' }),
      }),
      mockEnv
    );
    await worker.fetch(
      new Request('https://proxy.aeio.internal/v1/agent/step', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Installation-Id': 'brand-check' },
        body: JSON.stringify({ goal: 'Test branding' }),
      }),
      mockEnv
    );

    expect(capturedBodies).toHaveLength(2);
    for (const bodyStr of capturedBodies) {
      expect(bodyStr).toContain('You are Aeio');
      expect(bodyStr).not.toContain('JAGGU');
    }
  });
});

