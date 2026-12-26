import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Mic,
  MicOff,
  Volume2,
  Sparkles,
  X,
  CheckCircle2,
  Minimize2,
  Maximize2,
  Bot,
  PenTool,
  Send,
  FileEdit,
  AlertTriangle,
  Radio,
} from 'lucide-react';
import {
  globalVoiceEngine,
  VoiceState,
  matchAndExecuteFastAction,
  speakJARVISFeedback,
} from '../../lib/voice/voiceEngine';
import { executeDictation, DictationTone } from '../../lib/voice/dictationEngine';
import { executeInPlaceRewrite } from '../../lib/voice/editSelectionEngine';
import { globalAutonomousRunner } from '../../lib/agent/autonomousAgent';
import { globalUndoStack } from '../../lib/safety/undoStack';
import { globalSkillStore } from '../../lib/agent/skillStore';
import { executeAgentTool } from '../../lib/agent/toolRegistry';
import { globalBargeInController } from '../../lib/voice/bargeInController';
import {
  globalRealtimeDuplexSession,
  type RealtimeSessionState,
} from '../../lib/voice/realtimeSession';
import { useChatStore } from '../../stores/chatStore';
import { useVoiceStore } from '../../stores/voiceStore';

export type VoiceHUDMode = 'agent' | 'dictation' | 'rewrite';

export interface PendingActionApproval {
  title: string;
  description: string;
  targetApp?: string;
  previewContent: string;
  onApprove: () => Promise<void> | void;
  onCancel: () => void;
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
}

export const VoiceHUD: React.FC<Props> = ({ isOpen, onClose }) => {
  const [mode, setMode] = useState<VoiceHUDMode>('agent');
  const [voiceState, setVoiceState] = useState<VoiceState>('idle');
  const [transcript, setTranscript] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [activeStepText, setActiveStepText] = useState<string | null>(null);
  const [isDocked, setIsDocked] = useState(false);
  const [dictationTone, setDictationTone] = useState<DictationTone>('standard');
  const [pendingApproval, setPendingApproval] = useState<PendingActionApproval | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [customCommand, setCustomCommand] = useState('');
  const [duplexState, setDuplexState] = useState<RealtimeSessionState>(() =>
    globalRealtimeDuplexSession.getState()
  );

  const sendMessage = useChatStore((state) => state.sendMessage);
  const { wakeWordEnabled, toggleWakeWord } = useVoiceStore();
  const currentModeRef = useRef<VoiceHUDMode>(mode);
  currentModeRef.current = mode;
  const isDuplexActive = duplexState.status === 'live' || duplexState.status === 'connecting';
  const isDuplexActiveRef = useRef<boolean>(isDuplexActive);
  isDuplexActiveRef.current = isDuplexActive;

  useEffect(() => {
    const unsub = globalRealtimeDuplexSession.subscribe(setDuplexState);
    return () => {
      unsub();
      globalRealtimeDuplexSession.stop();
    };
  }, []);

  const handleClose = useCallback(() => {
    globalRealtimeDuplexSession.stop();
    onClose();
  }, [onClose]);

  const handleToggleDuplex = useCallback(async () => {
    const current = globalRealtimeDuplexSession.getState();
    if (current.status === 'live' || current.status === 'connecting') {
      globalRealtimeDuplexSession.stop();
      if (isOpen) {
        globalVoiceEngine.startListening();
      }
      return;
    }

    globalVoiceEngine.stopListening();
    setFeedback(null);
    await globalRealtimeDuplexSession.start();
  }, [isOpen]);

  const processCommand = useCallback(
    async (text: string, source: 'voice' | 'text' = 'voice') => {
      const trimmed = text.trim();
      if (!trimmed) return;

      // Notify barge-in coordinator if speech or text interrupts active TTS or running tasks
      if (source === 'text') {
        globalBargeInController.onUserTextSubmitted(trimmed);
      } else if (
        globalBargeInController.isAssistantSpeaking() ||
        globalBargeInController.isTaskActive()
      ) {
        globalBargeInController.triggerBargeIn('voice_speech', { text: trimmed });
      } else {
        globalBargeInController.appendTurn({
          source: 'voice',
          role: 'user',
          text: trimmed,
        });
      }

      setVoiceState('processing');
      const activeMode = currentModeRef.current;

      try {
        // MODE 1: VoiceOS System-Wide Dictation
        if (activeMode === 'dictation') {
          setFeedback('Polishing spoken transcript...');
          const dictationResult = await executeDictation(trimmed, {
            polishWithAI: true,
            tone: dictationTone,
            autoInject: true,
          });

          if (dictationResult.success) {
            setFeedback(`Injected into active window: "${dictationResult.polishedText}"`);
            setVoiceState('speaking');
            speakJARVISFeedback('Text injected.', () => {
              setVoiceState('idle');
              setTimeout(() => {
                if (isOpen) {
                  setFeedback(null);
                  setTranscript('');
                  globalVoiceEngine.startListening();
                }
              }, 1200);
            });
          } else {
            setFeedback(dictationResult.error || 'Dictation injection failed.');
            setVoiceState('idle');
          }
          return;
        }

        // MODE 2: VoiceOS In-Place Selection Rewrite
        if (activeMode === 'rewrite') {
          setFeedback(`Capturing selection and applying "${trimmed}"...`);
          const rewriteResult = await executeInPlaceRewrite(trimmed);

          if (rewriteResult.success) {
            setFeedback(`Selection updated in active app!`);
            setVoiceState('speaking');
            speakJARVISFeedback('Selection updated.', () => {
              setVoiceState('idle');
              setTimeout(() => {
                if (isOpen) {
                  setFeedback(null);
                  setTranscript('');
                  globalVoiceEngine.startListening();
                }
              }, 1200);
            });
          } else {
            setFeedback(rewriteResult.error || 'Selection rewrite failed.');
            setVoiceState('idle');
          }
          return;
        }

        // MODE 3: JARVIS Autonomous Agent Mode
        // 0a. Zero-AI-cost undo interception ("undo that" / "undo last")
        const normalizedCmd = trimmed.toLowerCase().replace(/[.!?]+$/, '');
        if (
          normalizedCmd === 'undo that' ||
          normalizedCmd === 'undo last' ||
          normalizedCmd === 'undo last action'
        ) {
          const undoRes = await globalUndoStack.undoLast();
          setFeedback(undoRes.message);
          setVoiceState('speaking');
          speakJARVISFeedback(undoRes.message, () => {
            setVoiceState('idle');
          });
          return;
        }

        // 0b. Zero-token learned-skill replay matching
        const matchedSkill = globalSkillStore.matchTrigger(trimmed);
        if (matchedSkill) {
          setFeedback(
            `Replaying skill "${matchedSkill.name}" (${matchedSkill.steps.length} step${matchedSkill.steps.length === 1 ? '' : 's'}, 0 tokens)...`
          );
          setActiveStepText(`Skill: ${matchedSkill.name}`);
          const replayRes = await globalSkillStore.replaySkill(matchedSkill.id, async (step) => {
            setActiveStepText(`Skill [${matchedSkill.name}]: ${step.label || step.tool}`);
            return await executeAgentTool(step.tool, step.args);
          });
          setActiveStepText(null);
          const replayMsg = replayRes.error
            ? `Skill "${matchedSkill.name}" stopped at "${replayRes.failedStep?.label || replayRes.failedStep?.tool}": ${replayRes.error}`
            : `Replayed skill "${matchedSkill.name}" (${replayRes.completedSteps}/${matchedSkill.steps.length} steps, 0 tokens).`;
          setFeedback(replayMsg);
          setVoiceState('speaking');
          speakJARVISFeedback(replayMsg, () => {
            setVoiceState('idle');
          });
          return;
        }

        // 1. Attempt sub-millisecond fast-path intent match (<1ms)
        const fastResult = await matchAndExecuteFastAction(trimmed);

        if (fastResult && fastResult.handledDeterministically) {
          setFeedback(fastResult.feedbackText);
          setVoiceState('speaking');

          if (fastResult.actionType === 'inspect_screen' && fastResult.details) {
            const res = fastResult.details;
            useChatStore.getState().addMessage({
              role: 'user',
              content: text,
              activeWindowContext: res.activeWindow || undefined,
              screenSnapshot: res.screenData
                ? {
                    base64: res.screenData.base64,
                    width: res.screenData.width,
                    height: res.screenData.height,
                    filePath: res.screenData.filePath,
                  }
                : undefined,
            });
            useChatStore.getState().addMessage({
              role: 'assistant',
              content: res.analysis || fastResult.feedbackText,
              activeWindowContext: res.activeWindow || undefined,
            });
          }

          speakJARVISFeedback(fastResult.feedbackText, async () => {
            if (fastResult.followUp) {
              setFeedback('JARVIS: Continuing with follow-up task...');
              setActiveStepText('Formulating plan for follow-up...');
              speakJARVISFeedback('Proceeding with the follow-up step.', () => {});

              const followUpTask = await globalAutonomousRunner.runTask(fastResult.followUp, {
                onStepStart: (stepNum, thought, tool) => {
                  setActiveStepText(`Step ${stepNum}: [${tool}] ${thought}`);
                },
                onStepComplete: (step) => {
                  setActiveStepText(`Completed step ${step.stepNumber} (${step.toolName})`);
                },
                onFinished: (report) => {
                  setFeedback(report);
                  setActiveStepText(null);
                  setVoiceState('speaking');
                },
                onError: (err) => {
                  setFeedback(`Error: ${err}`);
                  setActiveStepText(null);
                  setVoiceState('idle');
                },
              });

              if (followUpTask.status === 'completed' && followUpTask.finalReport) {
                setFeedback(followUpTask.finalReport);
              }
            } else {
              setVoiceState('idle');
              setTimeout(() => {
                if (isOpen) {
                  setFeedback(null);
                  setTranscript('');
                  globalVoiceEngine.startListening();
                }
              }, 1200);
            }
          });
        } else {
          // 2. Autonomous Multi-Step ReAct Loop
          setFeedback('JARVIS: Planning & executing task...');
          setActiveStepText('Formulating plan...');
          speakJARVISFeedback('On it, sir. Working on your task.', () => {});

          // Execute task seamlessly via chat store with hands-free tool auto-approval
          await sendMessage(text, { autoApproveSafeTools: true });

          // Retrieve latest assistant response for voice report
          const msgs = useChatStore.getState().messages;
          const lastAssistant = [...msgs].reverse().find((m) => m.role === 'assistant');
          const report = lastAssistant?.content || 'Task completed successfully, sir.';

          setFeedback(report);
          setActiveStepText(null);
          setVoiceState('speaking');
          speakJARVISFeedback(report, () => {
            setVoiceState('idle');
          });
        }
      } catch (err: any) {
        setFeedback(`Error: ${err?.message || 'Execution failed'}`);
        setVoiceState('idle');
      }
    },
    [dictationTone, isOpen, sendMessage]
  );

  // Keep global barge-in controller synced with live speaking / task states
  useEffect(() => {
    globalBargeInController.setAssistantSpeaking(voiceState === 'speaking');
    globalBargeInController.setTaskActive(voiceState === 'processing');
  }, [voiceState]);

  useEffect(() => {
    if (!isOpen) {
      globalRealtimeDuplexSession.stop();
      globalVoiceEngine.stopListening();
      globalAutonomousRunner.cancel();
      globalBargeInController.setAssistantSpeaking(false);
      globalBargeInController.setTaskActive(false);
      setTranscript('');
      setFeedback(null);
      setActiveStepText(null);
      setPendingApproval(null);
      return;
    }

    const unsubState = globalVoiceEngine.onStateChange((state) => {
      setVoiceState(state);
    });

    const unsubStatus = globalVoiceEngine.onStatus((status) => {
      setStatusNotice(status);
    });

    const unsubTranscript = globalVoiceEngine.onTranscript(async (text, isFinal) => {
      if (isDuplexActiveRef.current) return;
      setTranscript(text);

      if (!isFinal && text.trim().length > 0 && globalBargeInController.isAssistantSpeaking()) {
        globalBargeInController.triggerBargeIn('voice_speech', { text });
      }

      if (isFinal && text.trim().length > 0) {
        await processCommand(text, 'voice');
      }
    });

    // Automatically execute pending hands-free voice command if triggered by wake-word
    const pendingCmd = useVoiceStore.getState().consumePendingCommand();
    if (pendingCmd && pendingCmd.trim().length > 0) {
      setTranscript(pendingCmd);
      processCommand(pendingCmd);
    } else if (!isDuplexActiveRef.current) {
      globalVoiceEngine.startListening();
    }

    return () => {
      unsubState();
      unsubStatus();
      unsubTranscript();
      globalVoiceEngine.stopListening();
    };
  }, [isOpen, processCommand]);

  if (!isOpen) return null;

  const isListening = voiceState === 'listening';
  const duplexButtonTitle =
    duplexState.status === 'live'
      ? 'Live Duplex connected (click to stop)'
      : duplexState.status === 'connecting'
      ? 'Connecting Live Duplex...'
      : duplexState.error
      ? duplexState.error
      : 'Start Live Duplex real-time voice';
  const displayedTranscript =
    duplexState.status === 'live' && duplexState.lastTranscript
      ? duplexState.lastTranscript
      : transcript;

  // Floating Mini Notch (Ambient Top Pill Mode)
  if (isDocked) {
    return (
      <aside
        className="voice-hud-mini-notch"
        role="region"
        aria-label="JARVIS Ambient Voice Notch"
        onClick={() => setIsDocked(false)}
      >
        <div className="mini-notch-indicator">
          <span
            className={`voice-hud-dot ${isListening || duplexState.status === 'live' ? 'pulsing' : ''}`}
            style={duplexState.status === 'live' ? { background: '#22c55e' } : undefined}
          />
          <span className="mini-notch-title">
            {duplexState.status === 'live'
              ? 'Live Duplex'
              : mode === 'dictation'
              ? 'VoiceOS Dictation'
              : mode === 'rewrite'
              ? 'VoiceOS Rewriter'
              : 'JARVIS Agent'}
          </span>
        </div>

        <div className="mini-notch-center">
          {activeStepText ? (
            <span className="mini-notch-status">{activeStepText}</span>
          ) : displayedTranscript ? (
            <span className="mini-notch-status">"{displayedTranscript}"</span>
          ) : (
            <div className="mini-notch-waveform">
              <span className="bar bar-1" />
              <span className="bar bar-2" />
              <span className="bar bar-3" />
              <span className="bar bar-4" />
              <span className="bar bar-5" />
            </div>
          )}
        </div>

        <div className="mini-notch-actions" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="mini-notch-btn"
            onClick={() => setIsDocked(false)}
            title="Expand to Full HUD"
            aria-label="Expand to Full HUD"
          >
            <Maximize2 size={13} />
          </button>
          <button
            type="button"
            className="mini-notch-btn"
            onClick={handleClose}
            title="Close"
            aria-label="Close"
          >
            <X size={13} />
          </button>
        </div>
      </aside>
    );
  }

  // Expanded Liquid Glass HUD Modal
  return (
    <div className="voice-hud-backdrop" onClick={handleClose}>
      <div
        className={`voice-hud-card ${voiceState}`}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Voice Automation HUD"
      >
        {/* Top Header */}
        <div className="voice-hud-header">
          <div className="voice-hud-badge">
            <span
              className={`voice-hud-dot ${isListening || duplexState.status === 'live' ? 'pulsing' : ''}`}
              style={duplexState.status === 'live' ? { background: '#22c55e' } : undefined}
            />
            <span>JARVIS VoiceOS Automation</span>
          </div>

          <div className="voice-hud-header-actions">
            <button
              type="button"
              className={`voice-hud-action-btn ${isDuplexActive ? 'active' : ''}`}
              onClick={handleToggleDuplex}
              title={duplexButtonTitle}
              aria-label="Toggle Live Duplex"
              aria-pressed={duplexState.status === 'live'}
              style={
                duplexState.status === 'live'
                  ? {
                      background: 'rgba(34, 197, 94, 0.16)',
                      color: '#4ade80',
                      border: '1px solid rgba(34, 197, 94, 0.35)',
                      padding: '4px 8px',
                    }
                  : duplexState.status === 'error'
                  ? {
                      background: 'rgba(239, 68, 68, 0.14)',
                      color: '#f87171',
                      border: '1px solid rgba(239, 68, 68, 0.32)',
                      padding: '4px 8px',
                    }
                  : {
                      border: '1px solid rgba(255, 255, 255, 0.1)',
                      padding: '4px 8px',
                    }
              }
            >
              <span
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: '50%',
                  display: 'inline-block',
                  background:
                    duplexState.status === 'live'
                      ? '#22c55e'
                      : duplexState.status === 'connecting'
                      ? '#f59e0b'
                      : duplexState.status === 'error'
                      ? '#ef4444'
                      : '#717680',
                  marginRight: 5,
                }}
              />
              <span className="wake-word-label" style={{ marginLeft: 0 }}>
                {duplexState.status === 'connecting' ? 'Connecting...' : 'Live Duplex'}
              </span>
            </button>
            <button
              type="button"
              className={`voice-hud-action-btn ${wakeWordEnabled ? 'active' : ''}`}
              onClick={toggleWakeWord}
              title={wakeWordEnabled ? 'Wake-Word Active ("Hey Aeio" enabled)' : 'Turn On Wake-Word ("Hey Aeio")'}
              aria-label="Toggle Wake Word"
            >
              <Radio size={14} className={wakeWordEnabled ? 'pulsing' : ''} />
              <span className="wake-word-label">{wakeWordEnabled ? 'Hey Aeio' : 'Wake-Word'}</span>
            </button>
            <button
              type="button"
              className="voice-hud-action-btn"
              onClick={() => setIsDocked(true)}
              title="Dock to Floating Ambient Notch"
              aria-label="Dock to Floating Notch"
            >
              <Minimize2 size={14} />
            </button>
            <button
              type="button"
              className="voice-hud-close"
              onClick={handleClose}
              aria-label="Close voice HUD"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Live Duplex Status / Error Banner */}
        {duplexState.status === 'live' && (
          <div
            role="status"
            style={{
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              padding: '6px 10px',
              marginBottom: 10,
              borderRadius: 10,
              background: 'rgba(34, 197, 94, 0.08)',
              border: '1px solid rgba(34, 197, 94, 0.28)',
              fontSize: 11,
              color: '#86efac',
            }}
          >
            <span>
              Live Duplex ·{' '}
              {duplexState.provider === 'gemini_live' ? 'Gemini Live' : 'OpenAI Realtime'}
              {duplexState.isMuted ? ' (Muted)' : ''}
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className="voice-hud-action-btn"
                onClick={() => globalRealtimeDuplexSession.setMuted(!duplexState.isMuted)}
                title={duplexState.isMuted ? 'Unmute microphone' : 'Mute microphone'}
                aria-label={duplexState.isMuted ? 'Unmute microphone' : 'Mute microphone'}
                style={{ color: duplexState.isMuted ? '#f87171' : '#86efac', padding: '2px 6px' }}
              >
                {duplexState.isMuted ? <MicOff size={12} /> : <Mic size={12} />}
              </button>
              <button
                type="button"
                className="voice-hud-action-btn"
                onClick={() => globalRealtimeDuplexSession.interrupt()}
                title="Interrupt assistant speech"
                style={{ color: '#e5e7eb', fontSize: 10, padding: '2px 6px' }}
              >
                Interrupt
              </button>
            </div>
          </div>
        )}
        {duplexState.error && (
          <div
            role="alert"
            style={{
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              gap: 7,
              padding: '7px 10px',
              marginBottom: 10,
              borderRadius: 10,
              background: 'rgba(239, 68, 68, 0.1)',
              border: '1px solid rgba(239, 68, 68, 0.3)',
              fontSize: 11,
              color: '#fca5a5',
              textAlign: 'left',
            }}
          >
            <AlertTriangle size={13} style={{ flexShrink: 0, color: '#f87171' }} />
            <span>{duplexState.error}</span>
          </div>
        )}

        {/* Mode Selector Pill Bar */}
        <div className="voice-hud-mode-bar" role="tablist" aria-label="Operating Mode">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'agent'}
            className={`voice-mode-tab ${mode === 'agent' ? 'active' : ''}`}
            onClick={() => {
              setMode('agent');
              setFeedback(null);
            }}
          >
            <Bot size={13} />
            <span>JARVIS Agent</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'dictation'}
            className={`voice-mode-tab ${mode === 'dictation' ? 'active' : ''}`}
            onClick={() => {
              setMode('dictation');
              setFeedback(null);
            }}
          >
            <PenTool size={13} />
            <span>System Dictation</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'rewrite'}
            className={`voice-mode-tab ${mode === 'rewrite' ? 'active' : ''}`}
            onClick={() => {
              setMode('rewrite');
              setFeedback(null);
            }}
          >
            <FileEdit size={13} />
            <span>Edit Selection</span>
          </button>
        </div>

        {/* Tone Selector for Dictation Mode */}
        {mode === 'dictation' && (
          <div className="voice-hud-tone-bar">
            {(['standard', 'formal', 'casual', 'bullet_points'] as DictationTone[]).map((t) => (
              <button
                key={t}
                type="button"
                className={`voice-tone-pill ${dictationTone === t ? 'active' : ''}`}
                onClick={() => setDictationTone(t)}
              >
                {t.replace('_', ' ')}
              </button>
            ))}
          </div>
        )}

        {/* Dynamic Waveform Orb */}
        <div className="voice-hud-orb-container">
          <button
            type="button"
            className={`voice-hud-orb ${duplexState.status === 'live' && !duplexState.isMuted ? 'listening' : voiceState}`}
            onClick={() => {
              if (duplexState.status === 'live') {
                globalRealtimeDuplexSession.setMuted(!duplexState.isMuted);
                return;
              }
              if (isListening) {
                globalVoiceEngine.stopListening();
              } else {
                setFeedback(null);
                globalVoiceEngine.startListening();
              }
            }}
            title={
              duplexState.status === 'live'
                ? duplexState.isMuted
                  ? 'Click to unmute Live Duplex'
                  : 'Click to mute Live Duplex'
                : isListening
                ? 'Click to pause listening'
                : 'Click to start listening'
            }
          >
            {duplexState.status === 'live' && !duplexState.isMuted ? (
              <div className="voice-waveform">
                <span className="bar bar-1" />
                <span className="bar bar-2" />
                <span className="bar bar-3" />
                <span className="bar bar-4" />
                <span className="bar bar-5" />
              </div>
            ) : isListening ? (
              <div className="voice-waveform">
                <span className="bar bar-1" />
                <span className="bar bar-2" />
                <span className="bar bar-3" />
                <span className="bar bar-4" />
                <span className="bar bar-5" />
              </div>
            ) : voiceState === 'speaking' ? (
              <Volume2 size={26} className="orb-icon speaking-pulse" />
            ) : voiceState === 'processing' ? (
              <Sparkles size={26} className="orb-icon spin" />
            ) : (
              <MicOff size={26} className="orb-icon muted" />
            )}
          </button>
        </div>

        {/* "Before It Sends" Action Approval Card */}
        {pendingApproval && (
          <div className="voice-approval-card" role="alert">
            <div className="voice-approval-header">
              <AlertTriangle size={15} className="voice-approval-warning-icon" />
              <span className="voice-approval-title">{pendingApproval.title}</span>
            </div>
            <p className="voice-approval-desc">{pendingApproval.description}</p>
            <div className="voice-approval-preview">
              <code>{pendingApproval.previewContent}</code>
            </div>
            <div className="voice-approval-actions">
              <button
                type="button"
                className="voice-approval-btn cancel"
                onClick={pendingApproval.onCancel}
              >
                Discard
              </button>
              <button
                type="button"
                className="voice-approval-btn approve"
                onClick={() => pendingApproval.onApprove()}
              >
                <Send size={12} />
                Approve & Execute
              </button>
            </div>
          </div>
        )}

        {/* Live Transcript / Status */}
        <div className="voice-hud-body">
          {feedback ? (
            <div className="voice-hud-feedback">
              <CheckCircle2 size={16} className="feedback-check" />
              <span>{feedback}</span>
            </div>
          ) : activeStepText ? (
            <div className="voice-hud-active-step">
              <span className="step-pulsing-dot" />
              <span>{activeStepText}</span>
            </div>
          ) : displayedTranscript ? (
            <p className="voice-hud-transcript">"{displayedTranscript}"</p>
          ) : (
            <div>
              <p className="voice-hud-placeholder">
                {mode === 'dictation'
                  ? isListening
                    ? 'Speak naturally... speech will be polished and typed into your focused app.'
                    : 'Dictation paused. Click the mic or type below.'
                  : mode === 'rewrite'
                  ? isListening
                    ? 'Speak an instruction for your selected text (e.g. "make it concise", "translate to Spanish")'
                    : 'Highlight text in any app, then click mic or type instruction.'
                  : isListening
                  ? 'Speak a command... "Play AC/DC on Spotify", "Volume 100%", "Lock screen"'
                  : 'Microphone ready. Click mic or type command below.'}
              </p>
              {statusNotice && (
                <div className="voice-hud-status-msg">{statusNotice}</div>
              )}
            </div>
          )}
        </div>

        {/* Quick Suggestion Chips (Clickable) */}
        <div className="voice-hud-chips">
          {mode === 'agent' ? (
            <>
              <button
                type="button"
                className="voice-chip"
                onClick={() => {
                  setTranscript('Play AC/DC on Spotify');
                  processCommand('Play AC/DC on Spotify');
                }}
              >
                "Play AC/DC on Spotify"
              </button>
              <button
                type="button"
                className="voice-chip"
                onClick={() => {
                  setTranscript('Set volume to 50%');
                  processCommand('Set volume to 50%');
                }}
              >
                "Set volume to 50%"
              </button>
              <button
                type="button"
                className="voice-chip"
                onClick={() => {
                  setTranscript('Search YouTube for ChatGPT');
                  processCommand('Search YouTube for ChatGPT');
                }}
              >
                "Search YouTube for ChatGPT"
              </button>
              <button
                type="button"
                className="voice-chip"
                onClick={() => {
                  setTranscript('Lock screen');
                  processCommand('Lock screen');
                }}
              >
                "Lock screen"
              </button>
            </>
          ) : mode === 'dictation' ? (
            <>
              <button
                type="button"
                className="voice-chip"
                onClick={() => {
                  setTranscript("Hey team let's sync tomorrow at 3pm to review our project progress.");
                  processCommand("Hey team let's sync tomorrow at 3pm to review our project progress.");
                }}
              >
                "Hey team let's sync tomorrow at 3pm..."
              </button>
              <button
                type="button"
                className="voice-chip"
                onClick={() => {
                  setTranscript("Here is the summary of today's release with verified benchmarks.");
                  processCommand("Here is the summary of today's release with verified benchmarks.");
                }}
              >
                "Here is the summary of today's release..."
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="voice-chip"
                onClick={() => {
                  setTranscript('Make it concise and professional');
                  processCommand('Make it concise and professional');
                }}
              >
                "Make it concise and professional"
              </button>
              <button
                type="button"
                className="voice-chip"
                onClick={() => {
                  setTranscript('Translate this to Spanish');
                  processCommand('Translate this to Spanish');
                }}
              >
                "Translate this to Spanish"
              </button>
              <button
                type="button"
                className="voice-chip"
                onClick={() => {
                  setTranscript('Turn into bullet points');
                  processCommand('Turn into bullet points');
                }}
              >
                "Turn into bullet points"
              </button>
            </>
          )}
        </div>

        {/* Interactive Command Input Bar */}
        <form
          className="voice-hud-input-bar"
          onSubmit={(e) => {
            e.preventDefault();
            if (customCommand.trim()) {
              const cmd = customCommand.trim();
              setCustomCommand('');
              setTranscript(cmd);
              if (duplexState.status === 'live') {
                globalRealtimeDuplexSession.sendText(cmd);
              } else {
                processCommand(cmd, 'text');
              }
            }
          }}
        >
          <input
            type="text"
            className="voice-hud-input"
            placeholder={
              mode === 'dictation'
                ? 'Type text to polish & inject...'
                : mode === 'rewrite'
                ? 'Type rewrite instruction...'
                : 'Or type voice command and press Enter...'
            }
            value={customCommand}
            onChange={(e) => setCustomCommand(e.target.value)}
          />
          <button
            type="submit"
            className="voice-hud-send-btn"
            disabled={!customCommand.trim()}
            title="Execute Command"
          >
            <Send size={13} />
          </button>
        </form>
      </div>
    </div>
  );
};
