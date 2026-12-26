import React, { useEffect, useState } from 'react';
import {
  ShieldCheck,
  MonitorCheck,
  Mic,
  MousePointerClick,
  RefreshCw,
  Compass,
  Zap,
  Lock,
  Trash2,
  Eye,
  Undo2,
  DollarSign,
  PlayCircle,
  CheckCircle2,
  AlertCircle,
  BookOpen,
  Radar,
} from 'lucide-react';
import {
  getPermissionStatus,
  requestPermission,
  PermissionStatus,
  pruneAuditReceipts,
  getReadinessReport,
  ReadinessReport,
} from '../../lib/ipc';
import {
  globalSkydiveSession,
  SkydiveSessionState,
} from '../../lib/safety/skydiveSession';
import {
  globalPrivacyRetention,
  PrivacyPolicyConfig,
  SafetyFlagLogEntry,
  globalCostGuard,
  CostGuardStatus,
} from '../../lib/safety/privacyRetention';
import { globalAnnotationStore } from '../../lib/safety/annotations';
import { globalSkillStore, LearnedSkill, createDryRunDemoSkill } from '../../lib/agent/skillStore';
import { globalUndoStack } from '../../lib/safety/undoStack';
import { globalScreenWatcher, ActiveWatchInfo } from '../../lib/vision/screenWatcher';
import { globalDispatchTracker } from '../../lib/safety/dispatchTracker';
import { globalSkydiveRunner, SkydiveSnapshot } from '../../lib/agent/realtimeLoop';
import { SafetyPolicyMode } from '../../lib/safety/twoTierSafety';
import { SkydiveControlStrip } from './SkydiveControlStrip';

export const SkydivePanel: React.FC = () => {
  const [permissions, setPermissions] = useState<PermissionStatus | null>(null);
  const [checkingPerms, setCheckingPerms] = useState(false);
  const [readiness, setReadiness] = useState<ReadinessReport | null>(null);
  const [session, setSession] = useState<SkydiveSessionState>(() =>
    globalSkydiveSession.getState()
  );
  const [policy, setPolicy] = useState<PrivacyPolicyConfig>(() =>
    globalPrivacyRetention.getPolicy()
  );
  const [safetyLog, setSafetyLog] = useState<SafetyFlagLogEntry[]>(() =>
    globalPrivacyRetention.getSafetyLog()
  );
  const [costMaxUsd, setCostMaxUsd] = useState<number>(() =>
    globalCostGuard.getConfig().maxSessionUsd
  );
  const [costStatus, setCostStatus] = useState<CostGuardStatus>(() =>
    globalCostGuard.getStatus()
  );
  const [skills, setSkills] = useState<LearnedSkill[]>(() =>
    globalSkillStore.listSkills()
  );
  const [undoCount, setUndoCount] = useState<number>(() =>
    globalUndoStack.list().length
  );
  const [activeWatches, setActiveWatches] = useState<ActiveWatchInfo[]>(() =>
    globalScreenWatcher.getActiveWatches()
  );
  const [uncertainCount, setUncertainCount] = useState<number>(() =>
    globalDispatchTracker.getUncertainCount()
  );
  const [runnerSnap, setRunnerSnap] = useState<SkydiveSnapshot>(() =>
    globalSkydiveRunner.getSnapshot()
  );
  const [taskGoal, setTaskGoal] = useState('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const policyMode: SafetyPolicyMode = session.policyMode;

  const loadPermissions = async () => {
    setCheckingPerms(true);
    try {
      const [status, report] = await Promise.all([
        getPermissionStatus(),
        getReadinessReport().catch(() => null),
      ]);
      setPermissions(status);
      if (report) setReadiness(report);
    } catch {
      setPermissions(null);
    } finally {
      setCheckingPerms(false);
    }
  };

  useEffect(() => {
    loadPermissions();
    const unsubs: Array<() => void> = [
      globalSkydiveSession.subscribe(setSession),
      globalSkydiveRunner.subscribe(setRunnerSnap),
      globalPrivacyRetention.subscribe(() => {
        setPolicy(globalPrivacyRetention.getPolicy());
        setSafetyLog(globalPrivacyRetention.getSafetyLog());
      }),
      globalCostGuard.subscribe(() => {
        setCostStatus(globalCostGuard.getStatus());
        setCostMaxUsd(globalCostGuard.getConfig().maxSessionUsd);
      }),
      globalSkillStore.subscribe(() => {
        setSkills(globalSkillStore.listSkills());
      }),
      globalUndoStack.subscribe(() => {
        setUndoCount(globalUndoStack.list().length);
      }),
      globalScreenWatcher.subscribe((watches) => {
        setActiveWatches(watches);
      }),
      globalDispatchTracker.subscribe(() => {
        setUncertainCount(globalDispatchTracker.getUncertainCount());
      }),
    ];

    return () => {
      unsubs.forEach((unsub) => unsub());
    };
  }, []);

  const handleRequestPerm = async (kind: 'screen_recording' | 'accessibility' | 'microphone') => {
    try {
      await requestPermission(kind);
      setStatusMessage(`Opened OS permission prompt for ${kind.replace('_', ' ')}.`);
      setTimeout(() => loadPermissions(), 1200);
    } catch (err: any) {
      setStatusMessage(`Could not request permission: ${err?.message || 'Unknown error'}`);
    }
  };

  const handlePolicyToggle = (key: keyof PrivacyPolicyConfig) => {
    if (typeof policy[key] !== 'boolean') return;
    const next = { ...policy, [key]: !policy[key] };
    globalPrivacyRetention.updatePolicy(next);
    setPolicy(globalPrivacyRetention.getPolicy());
  };

  const handlePruneAudits = async () => {
    try {
      const removed = await pruneAuditReceipts(100);
      setStatusMessage(`Pruned ${removed} older audit receipt(s).`);
    } catch (err: any) {
      setStatusMessage(`Prune failed: ${err?.message || 'Desktop app required'}`);
    }
  };

  const handlePreviewGuideAnnotation = () => {
    globalAnnotationStore.showGuideStep(
      1,
      Math.round(window.innerWidth * 0.5),
      Math.round(window.innerHeight * 0.35),
      'Skydive Guide Mode — click-through annotation active',
      4500
    );
    globalAnnotationStore.showCircle(
      Math.round(window.innerWidth * 0.5),
      Math.round(window.innerHeight * 0.35),
      44,
      undefined,
      4500
    );
    setStatusMessage('Showing a 4.5s Guide Mode annotation preview.');
  };

  const handleRunDryRunDemo = () => {
    const demo = createDryRunDemoSkill();
    globalAnnotationStore.showGuideStep(
      1,
      Math.round(window.innerWidth * 0.32),
      Math.round(window.innerHeight * 0.28),
      `Dry-Run Demo: ${demo.name} (0 clicks, 0 keys, 0 cost)`,
      3500
    );
    setStatusMessage(`Dry-Run Demo "${demo.name}" previewed with ${demo.steps.length} step(s).`);
  };

  const handleUndoLast = async () => {
    const res = await globalUndoStack.undoLast();
    setStatusMessage(res.message);
  };

  const handleCostPreset = (usd: number) => {
    globalCostGuard.setMaxSessionUsd(usd);
    setCostMaxUsd(usd);
    setCostStatus(globalCostGuard.getStatus());
    setStatusMessage(
      usd === 0
        ? 'Cloud spend cap set to $0.00 (Strict Local-Only Ollama Mode).'
        : `Cloud spend cap set to $${usd.toFixed(2)} per session.`
    );
  };

  const handleRunTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const goal = taskGoal.trim();
    if (!goal) return;
    setTaskGoal('');
    setStatusMessage(`Starting Skydive task: "${goal}"`);
    try {
      const snap = await globalSkydiveRunner.run(goal);
      if (snap.status === 'completed') {
        setStatusMessage(snap.finalSummary || 'Skydive task completed.');
      } else if (snap.status === 'failed') {
        setStatusMessage(`Skydive task failed: ${snap.error || 'Unknown error'}`);
      } else if (snap.status === 'cancelled') {
        setStatusMessage('Skydive task cancelled.');
      } else if (snap.status === 'halted') {
        setStatusMessage(`Skydive task halted: ${snap.error || 'Kill switch active'}`);
      }
    } catch (err: any) {
      setStatusMessage(`Skydive task error: ${err?.message || 'Unknown error'}`);
    }
  };

  const isTaskActive =
    runnerSnap.status === 'running' ||
    runnerSnap.status === 'paused' ||
    runnerSnap.status === 'waiting_for_approval';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <div>
        <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Zap size={16} style={{ color: '#f05623' }} />
          Skydive Real-Time Control
        </h3>
        <p style={{ margin: '4px 0 0', fontSize: '12px', opacity: 0.72, lineHeight: 1.5 }}>
          Continuous screen perception, live voice & text steering (barge-in), Guide/Show annotations,
          AXUIElement grounding, physical mouse override, learned skills, and ephemeral privacy defaults.
        </p>
      </div>

      {/* Live Control Strip */}
      <SkydiveControlStrip />

      {/* Run Skydive Task Launcher */}
      <form
        onSubmit={handleRunTask}
        data-testid="skydive-run-task-form"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          padding: '10px 12px',
          borderRadius: '10px',
          border: '1px solid rgba(128,128,128,0.2)',
        }}
      >
        <input
          type="text"
          value={taskGoal}
          onChange={(e) => setTaskGoal(e.target.value)}
          placeholder="Describe a desktop task for Skydive (e.g. 'Open Calculator and compute 24*18')..."
          data-testid="skydive-task-goal-input"
          disabled={isTaskActive}
          style={{
            flex: 1,
            padding: '7px 10px',
            borderRadius: '6px',
            border: '1px solid rgba(128,128,128,0.28)',
            background: 'transparent',
            color: 'inherit',
            fontSize: '12px',
            outline: 'none',
          }}
        />
        <button
          type="submit"
          data-testid="skydive-run-task-btn"
          disabled={isTaskActive || !taskGoal.trim()}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            padding: '7px 14px',
            borderRadius: '6px',
            border: 'none',
            background: isTaskActive || !taskGoal.trim() ? 'rgba(240,86,35,0.45)' : '#f05623',
            color: '#ffffff',
            fontSize: '12px',
            fontWeight: 700,
            cursor: isTaskActive || !taskGoal.trim() ? 'not-allowed' : 'pointer',
            whiteSpace: 'nowrap',
          }}
        >
          <PlayCircle size={13} />
          {isTaskActive ? 'Running...' : 'Run Skydive Task'}
        </button>
      </form>

      {/* God-Mode Quick Controls: Policy Profile, Dry-Run, Undo, Skills, Watch */}
      <div
        style={{
          padding: '12px 14px',
          borderRadius: '10px',
          border: '1px solid rgba(128,128,128,0.2)',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px',
        }}
      >
        <div style={{ fontSize: '12px', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '6px' }}>
          <Compass size={14} /> Execution Policy & Power Tools
        </div>

        {/* DeskDive-style Policy Mode selector */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '12px', opacity: 0.85 }}>Safety Policy Mode</span>
          <div style={{ display: 'inline-flex', gap: '5px' }}>
            {(['standard', 'reduced', 'unattended'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                data-testid={`policy-mode-${mode}`}
                onClick={() => {
                  void globalSkydiveSession.setPolicyMode(mode);
                  setStatusMessage(
                    mode === 'unattended'
                      ? 'Unattended armed (auto-disarms to Standard on pause/override).'
                      : `Safety policy set to ${mode}.`
                  );
                }}
                style={{
                  padding: '3px 9px',
                  borderRadius: '6px',
                  fontSize: '11px',
                  fontWeight: 600,
                  textTransform: 'capitalize',
                  cursor: 'pointer',
                  border: `1px solid ${policyMode === mode ? '#f05623' : 'rgba(128,128,128,0.25)'}`,
                  background: policyMode === mode ? 'rgba(240,86,35,0.16)' : 'transparent',
                  color: 'inherit',
                }}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>

        <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '12px', cursor: 'pointer' }}>
          <span>Pause immediately if I move the mouse or type (Human Override)</span>
          <input
            type="checkbox"
            checked={session.userOverrideEnabled}
            onChange={(e) => globalSkydiveSession.setUserOverrideEnabled(e.target.checked)}
          />
        </label>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={handlePreviewGuideAnnotation}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '6px 12px',
              borderRadius: '6px',
              border: '1px solid rgba(56,189,248,0.45)',
              background: 'rgba(56,189,248,0.12)',
              color: '#38bdf8',
              fontSize: '12px',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            <Eye size={13} /> Preview Guide Overlay
          </button>

          <button
            type="button"
            onClick={handleRunDryRunDemo}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '6px 12px',
              borderRadius: '6px',
              border: '1px solid rgba(15,169,88,0.45)',
              background: 'rgba(15,169,88,0.12)',
              color: '#0FA958',
              fontSize: '12px',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            <PlayCircle size={13} /> See It Work (Dry Run)
          </button>

          <button
            type="button"
            onClick={handleUndoLast}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '6px 12px',
              borderRadius: '6px',
              border: '1px solid rgba(128,128,128,0.25)',
              background: 'transparent',
              color: 'inherit',
              fontSize: '12px',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            <Undo2 size={13} /> Undo Last ({undoCount})
          </button>

          <button
            type="button"
            onClick={handlePruneAudits}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '6px 12px',
              borderRadius: '6px',
              border: '1px solid rgba(128,128,128,0.25)',
              background: 'transparent',
              color: 'inherit',
              fontSize: '12px',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            <Trash2 size={13} /> Prune Audit Files
          </button>
        </div>

        <div style={{ display: 'flex', gap: '14px', fontSize: '11px', opacity: 0.72, flexWrap: 'wrap' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
            <BookOpen size={11} /> Learned skills: {skills.length}
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
            <Radar size={11} /> Active screen watches: {activeWatches.length}
          </span>
          <span>Uncertain dispatches: {uncertainCount}</span>
        </div>
      </div>

      {/* Session Cloud Cost Guard ($0 = Local-Only Mode) */}
      <div
        style={{
          padding: '12px 14px',
          borderRadius: '10px',
          border: '1px solid rgba(128,128,128,0.2)',
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: '12px', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '6px' }}>
            <DollarSign size={14} /> Cloud Cost Cap ({costStatus.localOnly ? 'Local-Only Locked' : `$${costStatus.spentUsd.toFixed(3)} / $${costMaxUsd.toFixed(2)}`})
          </span>
          <div style={{ display: 'inline-flex', gap: '5px' }}>
            {[0, 0.5, 1.0, 5.0].map((val) => (
              <button
                key={val}
                type="button"
                onClick={() => handleCostPreset(val)}
                style={{
                  padding: '2px 7px',
                  borderRadius: '5px',
                  fontSize: '11px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  border: `1px solid ${costMaxUsd === val ? '#0FA958' : 'rgba(128,128,128,0.25)'}`,
                  background: costMaxUsd === val ? 'rgba(15,169,88,0.14)' : 'transparent',
                  color: 'inherit',
                }}
              >
                {val === 0 ? '$0 (Local)' : `$${val.toFixed(2)}`}
              </button>
            ))}
          </div>
        </div>
        <div style={{ fontSize: '11px', opacity: 0.65 }}>
          Setting $0.00 blocks all metered cloud calls (matching DeskDive’s strict local-only mode).
        </div>
      </div>

      {/* Offline Readiness Self-Check & OS Permissions */}
      <div
        style={{
          padding: '12px 14px',
          borderRadius: '10px',
          border: '1px solid rgba(128,128,128,0.2)',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: '12px', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Lock size={14} /> Readiness & OS Permissions ({permissions?.platform || 'checking...'})
          </span>
          <button
            type="button"
            onClick={loadPermissions}
            disabled={checkingPerms}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              padding: '3px 8px',
              borderRadius: '5px',
              border: '1px solid rgba(128,128,128,0.25)',
              background: 'transparent',
              color: 'inherit',
              fontSize: '11px',
              cursor: 'pointer',
            }}
          >
            <RefreshCw size={11} /> Self-Check
          </button>
        </div>

        {(
          [
            { key: 'screen_recording', label: 'Screen Recording', icon: MonitorCheck },
            { key: 'accessibility', label: 'Accessibility (Input & AX Tree)', icon: MousePointerClick },
            { key: 'microphone', label: 'Microphone (Voice & Barge-In)', icon: Mic },
          ] as const
        ).map(({ key, label, icon: Icon }) => {
          const granted = permissions?.[key] ?? false;
          return (
            <div
              key={key}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                fontSize: '12px',
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '7px' }}>
                <Icon size={13} /> {label}
              </span>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: 700,
                    color: granted ? '#0FA958' : '#f59e0b',
                  }}
                >
                  {granted ? 'Granted' : 'Not granted'}
                </span>
                {!granted && (
                  <button
                    type="button"
                    onClick={() => handleRequestPerm(key)}
                    style={{
                      padding: '3px 8px',
                      borderRadius: '5px',
                      border: '1px solid rgba(240,86,35,0.5)',
                      background: 'rgba(240,86,35,0.12)',
                      color: '#f05623',
                      fontSize: '11px',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    Grant
                  </button>
                )}
              </div>
            </div>
          );
        })}

        {readiness && (
          <div style={{ fontSize: '11px', display: 'flex', alignItems: 'center', gap: '6px', color: readiness.ready ? '#0FA958' : '#f59e0b' }}>
            {readiness.ready ? <CheckCircle2 size={12} /> : <AlertCircle size={12} />}
            <span>
              {readiness.ready
                ? 'All blocking checks passed — ready for desktop control.'
                : readiness.problems[0] || 'Some checks need attention.'}
            </span>
          </div>
        )}
      </div>

      {/* Ephemeral Privacy Policy */}
      <div
        style={{
          padding: '12px 14px',
          borderRadius: '10px',
          border: '1px solid rgba(128,128,128,0.2)',
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
        }}
      >
        <div style={{ fontSize: '12px', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '6px' }}>
          <ShieldCheck size={14} style={{ color: '#0FA958' }} /> Privacy & Retention
        </div>

        {(
          [
            ['ephemeralFrames', 'Keep screen frames ephemeral (never saved to disk)'],
            ['ephemeralAudio', 'Keep microphone audio ephemeral (never saved to disk)'],
            ['retainSafetyTextLogs', 'Retain text-only log when safety checks trigger'],
            ['persistAuditScreenshots', 'Opt-in: persist local pre/post audit PNG screenshots'],
          ] as const
        ).map(([key, label]) => (
          <label
            key={key}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontSize: '12px',
              cursor: 'pointer',
            }}
          >
            <span>{label}</span>
            <input
              type="checkbox"
              checked={policy[key]}
              onChange={() => handlePolicyToggle(key)}
            />
          </label>
        ))}

        <div style={{ fontSize: '11px', opacity: 0.65 }}>
          Text-only safety flags recorded: {safetyLog.length}
          {safetyLog.length > 0 && (
            <button
              type="button"
              onClick={() => {
                globalPrivacyRetention.clearSafetyLog();
                setSafetyLog([]);
              }}
              style={{
                marginLeft: '10px',
                background: 'transparent',
                border: 'none',
                color: '#ef4444',
                cursor: 'pointer',
                fontSize: '11px',
                fontWeight: 600,
              }}
            >
              Clear log
            </button>
          )}
        </div>
      </div>

      {statusMessage && (
        <div
          style={{
            padding: '8px 10px',
            borderRadius: '6px',
            background: 'rgba(15,169,88,0.12)',
            border: '1px solid rgba(15,169,88,0.35)',
            fontSize: '12px',
          }}
        >
          {statusMessage}
        </div>
      )}
    </div>
  );
};

export default SkydivePanel;
