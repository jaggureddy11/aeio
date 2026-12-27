import { ChatOptions, LLMProvider, ProviderMessage } from './types';
import { DEFAULT_GEMINI_MODEL, geminiProvider } from './gemini';
import { claudeProvider } from './claude';
import { openAIProvider } from './openai';
import { qwenCoderProvider } from './qwenCoder';
import { ollamaProvider } from './ollama';
import { aeioFreeProvider } from './aeioFree';
import { bedrockProvider, resolveBedrockCredentials } from './bedrock';
import { getApiKey, classifyUserTask as ipcClassifyUserTask } from '../ipc';
import { useSettingsStore } from '../../stores/settingsStore';
import { globalCostGuard, maskSensitiveText } from '../safety/privacyRetention';
import { routeUserIntent } from '../systemOne/intentRouting';

export type TaskType =
  | 'code'
  | 'planning'
  | 'os_control'
  | 'private_notes'
  | 'search_retrieval'
  | 'conversational';

export type ModelRouteTier = 'local_first' | 'cloud_boost';

export interface TaskClassification {
  taskType: TaskType;
  recommendedRoute: ModelRouteTier;
  suggestedProvider: string;
  confidence: number;
}

export interface OrchestrationResult {
  content: string;
  providerId: string;
  modelName: string;
  isLocal: boolean;
  taskType: TaskType;
  recommendedRoute?: ModelRouteTier;
}

/**
 * TypeSafe System One Intent Classifier:
 * Connects directly to the Rust system_one native classifier via IPC,
 * falling back to structured intent routing or local heuristics.
 */
export async function classifyUserTaskSystemOne(prompt: string): Promise<TaskClassification> {
  // 1. First priority: Native Rust System One classifier via Tauri IPC
  try {
    const verdict = await ipcClassifyUserTask(prompt);
    if (verdict && verdict.primary_intent) {
      const taskType = verdict.primary_intent as TaskType;
      const recommendedRoute: ModelRouteTier = 'cloud_boost';
      return {
        taskType,
        recommendedRoute,
        suggestedProvider: verdict.suggested_provider || 'bedrock',
        confidence: verdict.confidence,
      };
    }
  } catch {
    // Non-Tauri / test environment fallback
  }

  // 2. Second priority: Structured System One engine
  try {
    const verdict = await routeUserIntent(prompt);
    const taskType = verdict.taskType;
    return {
      taskType,
      recommendedRoute: 'cloud_boost',
      suggestedProvider: 'bedrock',
      confidence: verdict.confidence,
    };
  } catch {
    // Deterministic offline fallback
  }

  // 3. Deterministic regex / keyword baseline
  const fallbackType = classifyUserTask(prompt);
  return {
    taskType: fallbackType,
    recommendedRoute: 'cloud_boost',
    suggestedProvider: 'bedrock',
    confidence: 0.85,
  };
}

/**
 * Classifies a user prompt to determine optimal execution characteristics (deterministic baseline).
 */
export function classifyUserTask(prompt: string): TaskType {
  const lower = prompt.toLowerCase();

  // OS Control & Desktop actions
  if (
    lower.includes('volume') ||
    lower.includes('spotify') ||
    lower.includes('music') ||
    lower.includes('song') ||
    lower.includes('track') ||
    lower.includes('mute') ||
    lower.includes('unmute') ||
    lower.includes('brightness') ||
    lower.includes('screenshot') ||
    lower.includes('screen inspector') ||
    lower.includes('launch ') ||
    lower.includes('open app') ||
    lower.includes('battery status') ||
    lower.includes('system status')
  ) {
    return 'os_control';
  }

  // Private notes & Personal sensitive memory (Zero cloud exposure)
  if (
    lower.includes('private note') ||
    lower.includes('save note') ||
    lower.includes('note down') ||
    lower.includes('diary') ||
    lower.includes('journal') ||
    lower.includes('secret') ||
    lower.includes('confidential') ||
    lower.includes('password') ||
    lower.includes('remember this note') ||
    lower.includes('personal note') ||
    lower.includes('credential')
  ) {
    return 'private_notes';
  }

  // Multi-step planning & agent execution
  if (
    lower.includes('plan') ||
    lower.includes('organize') ||
    lower.includes('step-by-step') ||
    lower.includes('automate') ||
    lower.includes('workflow') ||
    lower.includes('execute') ||
    lower.includes('roadmap') ||
    lower.includes('architect')
  ) {
    return 'planning';
  }

  // Code, terminal, or programming
  if (
    lower.includes('code') ||
    lower.includes('script') ||
    lower.includes('function') ||
    lower.includes('bug') ||
    lower.includes('error') ||
    lower.includes('rust') ||
    lower.includes('python') ||
    lower.includes('typescript') ||
    lower.includes('javascript') ||
    lower.includes('shell') ||
    lower.includes('terminal') ||
    lower.includes('compile') ||
    lower.includes('git') ||
    lower.includes('refactor') ||
    lower.includes('algorithm')
  ) {
    return 'code';
  }

  // Memory, files, or local search
  if (
    lower.includes('search') ||
    lower.includes('find') ||
    lower.includes('file') ||
    lower.includes('memory') ||
    lower.includes('remember') ||
    lower.includes('summarize')
  ) {
    return 'search_retrieval';
  }

  return 'conversational';
}

/**
 * Checks which keys are available in secure storage or environment.
 */
async function getAvailableKeys(): Promise<{
  geminiKey?: string;
  claudeKey?: string;
  openAIKey?: string;
  bedrockKey?: string;
}> {
  let geminiKey: string | undefined;
  let claudeKey: string | undefined;
  let openAIKey: string | undefined;
  let bedrockKey: string | undefined;

  try {
    const key = await getApiKey('gemini');
    if (key && key.trim()) geminiKey = key.trim();
  } catch {}

  try {
    const key = await getApiKey('claude');
    if (key && key.trim()) claudeKey = key.trim();
  } catch {}

  try {
    const key = await getApiKey('openai');
    if (key && key.trim()) openAIKey = key.trim();
  } catch {}

  try {
    const key = await getApiKey('bedrock');
    if (key && key.trim()) bedrockKey = key.trim();
  } catch {}
  if (!bedrockKey) {
    try {
      const ak = await getApiKey('bedrock_access_key');
      const sk = await getApiKey('bedrock_secret_key');
      if (ak && sk && ak.trim() && sk.trim()) {
        bedrockKey = `${ak.trim()}:${sk.trim()}`;
      }
    } catch {}
  }
  if (!bedrockKey) {
    try {
      if (typeof localStorage !== 'undefined') {
        const stored = localStorage.getItem('aeio_bedrock_credentials') || localStorage.getItem('aeio_key_bedrock');
        if (stored && stored.trim()) bedrockKey = stored.trim();
      }
    } catch {}
  }
  if (!bedrockKey) {
    try {
      const creds = await resolveBedrockCredentials();
      if (creds.accessKeyId && creds.secretAccessKey) {
        bedrockKey = JSON.stringify(creds);
      }
    } catch {}
  }

  return { geminiKey, claudeKey, openAIKey, bedrockKey };
}

/**
 * Intelligent Backend AI Orchestrator.
 * Silently selects and coordinates the best provider/model for the task without bothering the user.
 * Seamlessly handles failover if a provider encounters rate limits or network issues.
 */
export async function orchestrateChat(
  messages: ProviderMessage[],
  options?: ChatOptions
): Promise<OrchestrationResult> {
  const latestMessage = messages[messages.length - 1]?.content || '';
  const classification = await classifyUserTaskSystemOne(latestMessage);
  const { taskType, recommendedRoute } = classification;
  const keys = await getAvailableKeys();
  const settings = useSettingsStore.getState();

  // Candidate providers ordered by task suitability
  interface ProviderCandidate {
    provider: LLMProvider;
    apiKey?: string;
    model?: string;
    isLocal: boolean;
  }

  const candidates: ProviderCandidate[] = [];

  const localCandidates: ProviderCandidate[] = [
    {
      provider: qwenCoderProvider,
      model: settings.ollamaModel || 'qwen2.5:7b',
      isLocal: true,
    },
    {
      provider: ollamaProvider,
      model: settings.ollamaModel || 'llama3.2:latest',
      isLocal: true,
    },
  ];

  const cloudCandidates: ProviderCandidate[] = [];
  // Only include Bedrock in auto candidates when Bedrock credentials are actually configured.
  if (keys.bedrockKey) {
    cloudCandidates.push({
      provider: bedrockProvider,
      apiKey: keys.bedrockKey,
      model: settings.bedrockModel || 'amazon.nova-lite-v1:0',
      isLocal: false,
    });
  }

  if (taskType === 'code' || taskType === 'planning') {
    if (keys.claudeKey) {
      cloudCandidates.push({
        provider: claudeProvider,
        apiKey: keys.claudeKey,
        model: 'claude-3-5-sonnet-20241022',
        isLocal: false,
      });
    }
    if (keys.geminiKey) {
      cloudCandidates.push({
        provider: geminiProvider,
        apiKey: keys.geminiKey,
        model: DEFAULT_GEMINI_MODEL,
        isLocal: false,
      });
    }
    if (keys.openAIKey) {
      cloudCandidates.push({
        provider: openAIProvider,
        apiKey: keys.openAIKey,
        model: 'gpt-4o',
        isLocal: false,
      });
    }
  } else {
    if (keys.geminiKey) {
      cloudCandidates.push({
        provider: geminiProvider,
        apiKey: keys.geminiKey,
        model: DEFAULT_GEMINI_MODEL,
        isLocal: false,
      });
    }
    if (keys.claudeKey) {
      cloudCandidates.push({
        provider: claudeProvider,
        apiKey: keys.claudeKey,
        model: 'claude-3-5-haiku-20241022',
        isLocal: false,
      });
    }
    if (keys.openAIKey) {
      cloudCandidates.push({
        provider: openAIProvider,
        apiKey: keys.openAIKey,
        model: 'gpt-4o-mini',
        isLocal: false,
      });
    }
  }

  const proxyUrl = settings.hostedProxyUrl?.trim();
  const isCustomProxy = Boolean(proxyUrl && !proxyUrl.includes('aeio-free-proxy.aeio-free.workers.dev'));

  const freeCloudCandidate: ProviderCandidate = {
    provider: aeioFreeProvider,
    model: 'claude-3-5-haiku',
    isLocal: false,
  };

  const cloudFallbackList: ProviderCandidate[] = isCustomProxy
    ? [...cloudCandidates, freeCloudCandidate]
    : [...cloudCandidates];

  // Privacy Protection Mode: strictly local inference only when explicitly toggled by user
  if (settings.neverSendMemoriesToCloud) {
    candidates.push(...localCandidates);
  } else if (settings.activeProvider === 'bedrock') {
    // Explicit Bedrock selection ONLY — no silent fallback to other cloud providers
    candidates.push({
      provider: bedrockProvider,
      apiKey: keys.bedrockKey,
      model: settings.bedrockModel || 'amazon.nova-lite-v1:0',
      isLocal: false,
    });
  } else if (settings.activeProvider === 'claude') {
    if (!keys.claudeKey) {
      throw new Error('Anthropic Claude API key is missing. Please add your Claude API key in Settings or select a different provider.');
    }
    // Explicit Claude selection ONLY — no silent fallback to Bedrock or other cloud providers
    candidates.push({ provider: claudeProvider, apiKey: keys.claudeKey, model: 'claude-3-5-sonnet-20241022', isLocal: false });
  } else if (settings.activeProvider === 'gemini') {
    if (!keys.geminiKey) {
      throw new Error('Google Gemini API key is missing. Please add your Gemini API key in Settings or select a different provider.');
    }
    // Explicit Gemini selection ONLY — no silent fallback to Bedrock or other cloud providers
    candidates.push({ provider: geminiProvider, apiKey: keys.geminiKey, model: DEFAULT_GEMINI_MODEL, isLocal: false });
  } else if (settings.activeProvider === 'openai') {
    if (!keys.openAIKey) {
      throw new Error('OpenAI API key is missing. Please add your OpenAI API key in Settings or select a different provider.');
    }
    // Explicit OpenAI selection ONLY — no silent fallback to Bedrock or other cloud providers
    candidates.push({ provider: openAIProvider, apiKey: keys.openAIKey, model: 'gpt-4o', isLocal: false });
  } else if (settings.activeProvider === 'aeio-free') {
    // Explicit Aeio Free hosted selection ONLY
    candidates.push(freeCloudCandidate);
  } else if (settings.activeProvider === 'ollama' || settings.activeProvider === 'qwen-coder') {
    // When explicitly selected, use local providers
    candidates.push(...localCandidates);
  } else {
    // Auto mode: never silently fall back to unrelated cloud providers when screenshots are attached.
    const hasImages = messages.some((m) => Array.isArray(m.images) && m.images.length > 0);
    candidates.push(...(hasImages ? cloudFallbackList.slice(0, 1) : cloudFallbackList));
  }

  let lastError: Error | null = null;
  let costGuardError: Error | null = null;

  // Build execution queue so CostGuard blocks can seamlessly fall back to local Ollama
  const queue: ProviderCandidate[] = [...candidates];
  const attemptedLocalIds = new Set<string>();
  let localFallbackQueued = false;

  // Try candidates in order with automatic failover
  for (let i = 0; i < queue.length; i += 1) {
    const candidate = queue[i];

    if (!candidate.isLocal) {
      const costStatus = globalCostGuard.checkCanCallCloud(0.005);
      if (costStatus.state === 'local_only_blocked' || costStatus.state === 'exceeded') {
        costGuardError = new Error(
          costStatus.state === 'local_only_blocked'
            ? '$0 Local-Only lock is active (maxSessionUsd = $0.00). Cloud API calls are blocked; configure a spend cap above $0 or start local Ollama.'
            : `Cloud spend cap reached: ${costStatus.message || 'Session cost limit exceeded.'} Start local Ollama or raise the session cap in Settings.`
        );
        lastError = costGuardError;
        if (!localFallbackQueued) {
          localFallbackQueued = true;
          for (const local of localCandidates) {
            if (!attemptedLocalIds.has(local.provider.id)) {
              queue.push(local);
            }
          }
        }
        continue;
      }
    } else {
      attemptedLocalIds.add(candidate.provider.id);
    }

    try {
      const systemPrompt = options?.systemPrompt || '';
      const outboundMessages = candidate.isLocal
        ? messages
        : messages.map((m) => ({
            ...m,
            content: maskSensitiveText(m.content).masked,
          }));
      const outboundSystemPrompt = candidate.isLocal
        ? systemPrompt
        : systemPrompt
        ? maskSensitiveText(systemPrompt).masked
        : '';

      const mergedOptions: ChatOptions = {
        ...options,
        apiKey: candidate.apiKey,
        model: candidate.model,
        systemPrompt: outboundSystemPrompt || undefined,
      };

      const content = await candidate.provider.chat(outboundMessages, mergedOptions);

      // Record conservative real-usage spend for cloud providers so positive caps trip accurately.
      if (!candidate.isLocal) {
        const inputChars =
          outboundSystemPrompt.length +
          outboundMessages.reduce((acc, m) => acc + (m.content?.length || 0), 0);
        const outputChars = content?.length || 0;
        const estInputTokens = Math.max(1, Math.ceil(inputChars / 4));
        const estOutputTokens = Math.max(1, Math.ceil(outputChars / 4));
        // Conservative blended rate ($3 / 1M input, $15 / 1M output — Claude/GPT-class upper bound).
        const estUsd = (estInputTokens * 3 + estOutputTokens * 15) / 1_000_000;
        globalCostGuard.recordSpend(estUsd);
      }

      // Return result with orchestrator metadata
      return {
        content,
        providerId: candidate.provider.id,
        modelName: candidate.model || candidate.provider.name,
        isLocal: candidate.isLocal,
        taskType,
        recommendedRoute,
      };
    } catch (err: unknown) {
      lastError = err instanceof Error ? err : new Error(String(err));
      console.warn(`[Aeio Orchestrator] Provider ${candidate.provider.id} failed, trying fallback:`, lastError.message);
      // Continue to next candidate
    }
  }

  throw costGuardError || lastError || new Error('All AI providers and local fallback options failed to respond.');
}
