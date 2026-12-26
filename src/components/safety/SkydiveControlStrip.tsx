import React, { useEffect, useState } from 'react';
import {
  Play,
  Pause,
  Square,
  Zap,
  MousePointerClick,
  Compass,
  Send,
  ShieldCheck,
  AlertTriangle,
  Trash2,
} from 'lucide-react';
import {
  globalSkydiveSession,
  SkydiveSessionState,
} from '../../lib/safety/skydiveSession';
import {
  globalPrivacyRetention,
  PrivacyPolicyConfig,
  SafetyFlagLogEntry,
} from '../../lib/safety/privacyRetention';
import { globalSkydiveRunner, SkydiveSnapshot } from '../../lib/agent/realtimeLoop';
import { globalAnnotationStore } from '../../lib/safety/annotations';

interface Props {
  compact?: boolean;
  onSteer?: (instruction: string) => void;
}

export const SkydiveControlStrip: React.FC<Props> = ({ compact = false, onSteer }) => {
  const [session, setSession] = useState<SkydiveSessionState>(() =>
    globalSkydiveSession.getState()
  );
  const [runnerSnap, setRunnerSnap] = useState<SkydiveSnapshot>(() =>
    globalSkydiveRunner.getSnapshot()
  );
  const [policy, setPolicy] = useState<PrivacyPolicyConfig>(() =>
    globalPrivacyRetention.getPolicy()
  );
  const [safetyLog, setSafetyLog] = useState<SafetyFlagLogEntry[]>(() =>
    globalPrivacyRetention.getSafetyLog()
  );
  const [steerText, setSteerText] = useState('');
  const [showSafetyLog, setShowSafetyLog] = useState(false);

  useEffect(() => {
    const unsubSession = globalSkydiveSession.subscribe(setSession);
    const unsubRunner = globalSkydiveRunner.subscribe(setRunnerSnap);
    const unsubPrivacy = globalPrivacyRetention.subscribe(() => {
      setPolicy(globalPrivacyRetention.getPolicy());
      setSafetyLog(globalPrivacyRetention.getSafetyLog());
    });
    return () => {
      unsubSession();
      unsubRunner();
      unsubPrivacy();
    };
  }, []);

  const handleSteerSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = steerText.trim();
    if (!trimmed) return;
    if (onSteer) {
      onSteer(trimmed);
    } else {
      globalSkydiveRunner.steer(trimmed, true);
    }
    setSteerText('');
  };

  const handlePauseResume = () => {
    if (session.mode === 'running') {
      globalSkydiveSession.pause('Paused by user');
      globalSkydiveRunner.pause('Paused by user');
    } else if (session.mode === 'paused') {
      globalSkydiveSession.resume();
      globalSkydiveRunner.resume();
    }
  };

  const handleStop = () => {
    globalSkydiveRunner.cancel();
    globalSkydiveSession.stop();
    globalAnnotationStore.clear();
  };

  const statusColor =
    session.mode === 'running'
      ? '#0FA958'
      : session.mode === 'paused'
      ? '#f59e0b'
      : session.mode === 'halted'
      ? '#ef4444'
      : '#64748b';

  return (
    <div
      data-testid="skydive-control-strip"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: compact ? '6px' : '10px',
        padding: compact ? '8px 10px' : '12px 14px',
        borderRadius: '10px',
        background: '#0f1115',
        border: '1px solid rgba(255,255,255,0.1)',
        color: '#f8fafc',
        fontFamily: 'system-ui, -apple-system, sans-serif',
        fontSize: '12px',
      }}
    >
      {/* Top Row: Status + Mode + Speed + Controls */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
          flexWrap: 'wrap',
        }}
      >
        {/* Status */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
          <span
            style={{
              width: '8px',
              height: '8px',
              borderRadius: '50%',
              backgroundColor: statusColor,
              boxShadow: `0 0 8px ${statusColor}`,
            }}
          />
          <strong style={{ fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            Skydive: {session.mode}
          </strong>
          {session.pauseReason && session.mode === 'paused' && (
            <span style={{ fontSize: '11px', color: '#fcd34d' }}>({session.pauseReason})</span>
          )}
          {session.haltReason && session.mode === 'halted' && (
            <span style={{ fontSize: '11px', color: '#fca5a5' }}>({session.haltReason})</span>
          )}
        </div>

        {/* Mode & Speed Switches */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <button
            type="button"
            data-testid="skydive-mode-do"
            onClick={() => globalSkydiveSession.setExecutionMode('do')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              padding: '3px 8px',
              borderRadius: '6px',
              border: `1px solid ${session.executionMode === 'do' ? '#f05623' : 'rgba(255,255,255,0.14)'}`,
              background: session.executionMode === 'do' ? 'rgba(240,86,35,0.2)' : 'transparent',
              color: '#f8fafc',
              fontSize: '11px',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            <MousePointerClick size={12} /> Do
          </button>

          <button
            type="button"
            data-testid="skydive-mode-guide"
            onClick={() => globalSkydiveSession.setExecutionMode('guide')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              padding: '3px 8px',
              borderRadius: '6px',
              border: `1px solid ${session.executionMode === 'guide' ? '#38bdf8' : 'rgba(255,255,255,0.14)'}`,
              background: session.executionMode === 'guide' ? 'rgba(56,189,248,0.2)' : 'transparent',
              color: '#f8fafc',
              fontSize: '11px',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            <Compass size={12} /> Guide
          </button>

          <button
            type="button"
            data-testid="skydive-speed-toggle"
            onClick={() =>
              globalSkydiveSession.setSpeedMode(
                session.speedMode === 'fastest' ? 'default' : 'fastest'
              )
            }
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              padding: '3px 8px',
              borderRadius: '6px',
              border: `1px solid ${session.speedMode === 'fastest' ? '#a855f7' : 'rgba(255,255,255,0.14)'}`,
              background: session.speedMode === 'fastest' ? 'rgba(168,85,247,0.2)' : 'transparent',
              color: '#f8fafc',
              fontSize: '11px',
              fontWeight: 600,
              cursor: 'pointer',
            }}
            title="Switch between Default (balanced) and Fastest (high-cadence) modes"
          >
            <Zap size={12} /> {session.speedMode === 'fastest' ? 'Fastest' : 'Default'}
          </button>

          {(session.mode === 'running' || session.mode === 'paused') && (
            <>
              <button
                type="button"
                data-testid="skydive-pause-resume"
                onClick={handlePauseResume}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '3px 8px',
                  borderRadius: '6px',
                  border: '1px solid rgba(255,255,255,0.18)',
                  background: 'rgba(255,255,255,0.08)',
                  color: '#ffffff',
                  fontSize: '11px',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                {session.mode === 'running' ? <Pause size={12} /> : <Play size={12} />}
                {session.mode === 'running' ? 'Pause' : 'Resume'}
              </button>
              <button
                type="button"
                data-testid="skydive-stop"
                onClick={handleStop}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '3px 8px',
                  borderRadius: '6px',
                  border: '1px solid rgba(239,68,68,0.45)',
                  background: 'rgba(239,68,68,0.18)',
                  color: '#fca5a5',
                  fontSize: '11px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                <Square size={11} /> Stop
              </button>
            </>
          )}
        </div>
      </div>

      {/* Mid-Task Steering Input */}
      {(session.mode === 'running' || session.mode === 'paused') && (
        <form onSubmit={handleSteerSubmit} style={{ display: 'flex', gap: '6px' }}>
          <input
            type="text"
            value={steerText}
            onChange={(e) => setSteerText(e.target.value)}
            placeholder="Steer mid-task (e.g. 'No, click the Export tab instead')..."
            data-testid="skydive-steer-input"
            style={{
              flex: 1,
              background: '#090a0c',
              border: '1px solid rgba(255,255,255,0.14)',
              borderRadius: '6px',
              padding: '5px 9px',
              color: '#f8fafc',
              fontSize: '11.5px',
              outline: 'none',
            }}
          />
          <button
            type="submit"
            data-testid="skydive-steer-submit"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              padding: '5px 10px',
              borderRadius: '6px',
              border: 'none',
              background: '#f05623',
              color: '#ffffff',
              fontSize: '11px',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            <Send size={11} /> Steer
          </button>
        </form>
      )}

      {/* Privacy, Safety Stack & Live Telemetry Summary */}
      {!compact && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '8px',
            fontSize: '11px',
            color: '#94a3b8',
            paddingTop: '4px',
            borderTop: '1px solid rgba(255,255,255,0.06)',
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
            <ShieldCheck size={12} style={{ color: '#0FA958' }} />
            {policy.ephemeralFrames && policy.ephemeralAudio
              ? 'Ephemeral video & audio (not saved or trained on)'
              : 'Custom retention policy active'}
          </span>

          <span
            data-testid="skydive-telemetry-badge"
            style={{ fontSize: '10.5px', color: '#cbd5e1', fontVariantNumeric: 'tabular-nums' }}
          >
            {runnerSnap.actionsPerMinute > 0 ? `${Math.round(runnerSnap.actionsPerMinute)} act/min` : '0 act/min'}
            {runnerSnap.lastActionLatencyMs !== null ? ` • ${Math.round(runnerSnap.lastActionLatencyMs)}ms` : ''}
            {` • T1:${runnerSnap.tier1Checks} T2:${runnerSnap.tier2Escalations}`}
            {runnerSnap.injectionWarnings > 0 ? ` • Inj:${runnerSnap.injectionWarnings}` : ''}
          </span>

          <button
            type="button"
            onClick={() => setShowSafetyLog((v) => !v)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              background: 'transparent',
              border: 'none',
              color: safetyLog.length > 0 ? '#fcd34d' : '#94a3b8',
              cursor: 'pointer',
              fontSize: '11px',
              fontWeight: 600,
            }}
          >
            <AlertTriangle size={11} />
            Safety Log ({safetyLog.length})
          </button>
        </div>
      )}

      {showSafetyLog && (
        <div
          data-testid="skydive-safety-log"
          style={{
            maxHeight: '160px',
            overflowY: 'auto',
            background: '#090a0c',
            border: '1px solid rgba(255,255,255,0.08)',
            borderRadius: '6px',
            padding: '8px',
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '10px', textTransform: 'uppercase', color: '#64748b' }}>
              Text-only safety flag log
            </span>
            {safetyLog.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  globalPrivacyRetention.clearSafetyLog();
                  setSafetyLog([]);
                }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '3px',
                  background: 'transparent',
                  border: 'none',
                  color: '#f87171',
                  fontSize: '10px',
                  cursor: 'pointer',
                }}
              >
                <Trash2 size={10} /> Clear
              </button>
            )}
          </div>
          {safetyLog.length === 0 ? (
            <span style={{ fontSize: '11px', color: '#64748b' }}>No safety flags recorded.</span>
          ) : (
            safetyLog.slice(0, 20).map((entry) => (
              <div
                key={entry.id}
                style={{
                  padding: '5px 7px',
                  borderRadius: '4px',
                  background: 'rgba(255,255,255,0.03)',
                  borderLeft: `3px solid ${
                    entry.severity === 'blocked'
                      ? '#ef4444'
                      : entry.severity === 'warning'
                      ? '#f59e0b'
                      : '#38bdf8'
                  }`,
                  fontSize: '11px',
                }}
              >
                <div style={{ fontWeight: 600, color: '#e2e8f0' }}>
                  [{entry.category}] {entry.actionSummary}
                </div>
                <div style={{ color: '#94a3b8' }}>{entry.reason}</div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};

export default SkydiveControlStrip;
