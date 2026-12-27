import React, { useState } from 'react';
import {
  Terminal,
  AlertTriangle,
  FileText,
  Search,
  Clipboard,
  Play,
  Check,
  X,
  ChevronDown,
  ChevronUp,
  Loader2,
  ShieldAlert,
  ExternalLink,
  FilePlus,
  Folder,
  Globe,
  Brain,
  Info,
  Camera,
  FileCheck,
  Image as ImageIcon,
} from 'lucide-react';
import { ToolExecution } from '../../stores/chatStore';
import { openTarget } from '../../lib/ipc';
import { SearchResultViewModel } from '../../lib/agent/tools/searxngSearch';
import { PuppeteerArtifactViewModel } from '../../lib/agent/tools/puppeteerTool';

interface Props {
  execution: ToolExecution;
  messageId: string;
  index: number;
  onApprove: (messageId: string, index: number, alwaysAllow?: boolean) => void;
  onDeny: (messageId: string, index: number) => void;
}

export const ToolApprovalCard: React.FC<Props> = ({
  execution,
  messageId,
  index,
  onApprove,
  onDeny,
}) => {
  const hasExitError =
    execution.result?.exit_code !== undefined && execution.result.exit_code !== 0;
  const [alwaysAllow, setAlwaysAllow] = useState(false);
  const [isOutputExpanded, setIsOutputExpanded] = useState(hasExitError);

  const isSearchTool =
    execution.toolName === 'searxng_search' || execution.toolName === 'search_web';
  const searchVm =
    isSearchTool && execution.result
      ? SearchResultViewModel.fromAny(
          execution.result,
          execution.args?.query || execution.args?.search || ''
        )
      : null;

  const isPuppeteerTool =
    execution.toolName === 'puppeteer_screenshot' ||
    execution.toolName === 'puppeteer_search_and_navigate' ||
    execution.toolName === 'puppeteer_workflow' ||
    execution.toolName === 'puppeteer_action';
  const puppeteerVm =
    isPuppeteerTool && execution.result
      ? PuppeteerArtifactViewModel.fromAny(execution.result)
      : null;

  const getToolIcon = () => {
    switch (execution.toolName) {
      case 'run_shell':
        return <Terminal size={13} />;
      case 'read_file':
        return <FileText size={13} />;
      case 'write_file':
        return <FilePlus size={13} />;
      case 'search_files':
        return <Search size={13} />;
      case 'list_directory':
        return <Folder size={13} />;
      case 'fetch_url':
        return <Globe size={13} />;
      case 'search_memory':
        return <Brain size={13} />;
      case 'read_clipboard':
      case 'write_clipboard':
        return <Clipboard size={13} />;
      case 'open_target':
        return <ExternalLink size={13} />;
      case 'puppeteer_screenshot':
      case 'puppeteer_search_and_navigate':
      case 'puppeteer_workflow':
      case 'puppeteer_action':
        return <Camera size={13} />;
      default:
        return <Play size={13} />;
    }
  };

  const getToolTitle = () => {
    switch (execution.toolName) {
      case 'run_shell':
        return 'Shell Command';
      case 'read_file':
        return 'Read Local File';
      case 'write_file':
        return 'Write Local File';
      case 'search_files':
        return 'Search Files';
      case 'list_directory':
        return 'List Directory';
      case 'fetch_url':
        return 'Fetch Web URL';
      case 'search_memory':
        return 'Search Memory Store';
      case 'read_clipboard':
        return 'Read Clipboard';
      case 'write_clipboard':
        return 'Write to Clipboard';
      case 'open_target':
        return 'Launch Application / File / URL';
      case 'puppeteer_search_and_navigate':
        return 'Browser Search & Navigate';
      case 'puppeteer_screenshot':
        return 'Browser Screenshot';
      case 'puppeteer_workflow':
        return 'Browser Workflow';
      case 'puppeteer_action':
        return 'Puppeteer Browser Automation';
      default:
        return execution.toolName;
    }
  };

  const isDestructive = execution.isDestructive;

  return (
    <div
      className={`tool-execution-card ${
        isDestructive ? 'destructive-tool-card' : ''
      } status-${execution.status}`}
    >
      {/* Header */}
      <div className="tool-card-header">
        <div className="tool-card-title">
          <span className={`tool-badge ${isDestructive ? 'hazard-badge' : ''}`}>
            {isDestructive ? <ShieldAlert size={12} /> : getToolIcon()}
            <span>{getToolTitle()}</span>
          </span>
          {isDestructive && (
            <span className="destructive-tag">
              <AlertTriangle size={11} />
              <span>{execution.riskTier ? `${execution.riskTier.toUpperCase()} RISK` : 'Destructive Action'}</span>
            </span>
          )}
          {execution.destructiveProbability !== undefined && (
            <span className={`risk-probability-badge tier-${execution.riskTier || 'medium'}`}>
              {Math.round(execution.destructiveProbability * 100)}% Risk
            </span>
          )}
        </div>

        {execution.status === 'pending_approval' && (
          <button
            type="button"
            className="tool-deny-btn-mini"
            onClick={() => onDeny(messageId, index)}
            title="Deny execution (Esc)"
            aria-label="Deny tool execution"
          >
            <X size={12} aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Prominent Destructive Warning Banner (Hard Constraint) */}
      {isDestructive && execution.status === 'pending_approval' && (
        <div className="destructive-warning-banner">
          <AlertTriangle size={15} className="hazard-icon" />
          <div className="warning-text">
            <strong>POTENTIALLY DESTRUCTIVE ACTION</strong>
            <p>
              {execution.safetyRationale ||
                'This command contains patterns (such as rm, del, or filesystem modification) that may permanently overwrite or erase data on your device. Explicit operator authorization is required.'}
            </p>
          </div>
        </div>
      )}


      {/* Command or Target Display */}
      <div className="tool-details-block">
        {execution.toolName === 'run_shell' && (
          <div className="code-command-snippet">
            <code>{execution.args.command}</code>
            {execution.args.cwd && (
              <span className="cwd-hint">in {execution.args.cwd}</span>
            )}
          </div>
        )}

        {execution.toolName === 'read_file' && (
          <div className="code-command-snippet">
            <span className="arg-label">File:</span>
            <code>{execution.args.path}</code>
          </div>
        )}

        {execution.toolName === 'write_file' && (
          <div className="code-command-snippet">
            <span className="arg-label">File:</span>
            <code>{execution.args.path}</code>
            {execution.args.content && (
              <div className="clipboard-preview" style={{ maxHeight: '100px', overflowY: 'auto', marginTop: 4 }}>
                {execution.args.content}
              </div>
            )}
          </div>
        )}

        {execution.toolName === 'list_directory' && (
          <div className="code-command-snippet">
            <span className="arg-label">Directory:</span>
            <code>{execution.args.dir || './'}</code>
          </div>
        )}

        {execution.toolName === 'fetch_url' && (
          <div className="code-command-snippet">
            <span className="arg-label">URL:</span>
            <code>{execution.args.url}</code>
          </div>
        )}

        {execution.toolName === 'search_memory' && (
          <div className="code-command-snippet">
            <span className="arg-label">Query:</span>
            <code>{execution.args.query}</code>
          </div>
        )}

        {execution.toolName === 'search_files' && (
          <div className="code-command-snippet">
            <span className="arg-label">Directory:</span>
            <code>{execution.args.dir || './'}</code>
            <span className="arg-label" style={{ marginLeft: 8 }}>Query:</span>
            <code>{execution.args.query}</code>
          </div>
        )}

        {execution.toolName === 'write_clipboard' && (
          <div className="code-command-snippet">
            <span className="arg-label">Copy content:</span>
            <div className="clipboard-preview">{execution.args.text}</div>
          </div>
        )}

        {execution.toolName === 'open_target' && (
          <div className="code-command-snippet">
            <span className="arg-label">Target:</span>
            <code>{execution.args.target || execution.args.path || execution.args.url}</code>
          </div>
        )}

        {execution.toolName === 'open_app' && (
          <div className="code-command-snippet">
            <span className="arg-label">Application:</span>
            <code>{execution.args.name || execution.args.app || execution.args.appName || execution.args.target || execution.args.payload || 'Unknown app'}</code>
          </div>
        )}

        {execution.toolName === 'search_web' && (
          <div className="code-command-snippet">
            <span className="arg-label">Search ({execution.args.platform || 'web'}):</span>
            <code>{execution.args.query || execution.args.search}</code>
          </div>
        )}

        {execution.toolName === 'media_control' && (
          <div className="code-command-snippet">
            <span className="arg-label">Media Action:</span>
            <code>{execution.args.action || 'playpause'}</code>
          </div>
        )}

        {execution.toolName === 'play_spotify' && (
          <div className="code-command-snippet">
            <span className="arg-label">Spotify Query:</span>
            <code>{execution.args.query || execution.args.song || execution.args.track || 'Play'}</code>
          </div>
        )}

        {execution.toolName === 'read_clipboard' && (
          <div className="code-command-snippet">
            <span>Read text content from active system clipboard</span>
          </div>
        )}

        {(execution.toolName === 'puppeteer_screenshot' ||
          execution.toolName === 'puppeteer_search_and_navigate' ||
          execution.toolName === 'puppeteer_workflow' ||
          execution.toolName === 'puppeteer_action') && (
          <div className="code-command-snippet">
            <span className="arg-label">Browser Automation:</span>
            <code>
              {execution.args.query
                ? `Query: "${execution.args.query}" -> ${execution.args.outputPath || 'screenshot.png'}`
                : execution.args.url
                ? `${execution.args.url} (${execution.args.action || 'view'})`
                : JSON.stringify(execution.args)}
            </code>
          </div>
        )}

        {![
          'run_shell',
          'read_file',
          'write_file',
          'list_directory',
          'fetch_url',
          'search_memory',
          'search_files',
          'write_clipboard',
          'open_target',
          'open_app',
          'search_web',
          'media_control',
          'play_spotify',
          'read_clipboard',
          'puppeteer_screenshot',
          'puppeteer_search_and_navigate',
          'puppeteer_workflow',
          'puppeteer_action',
        ].includes(execution.toolName) && (
          <div className="code-command-snippet">
            <code>{JSON.stringify(execution.args)}</code>
          </div>
        )}
      </div>

      {/* Action / State Section */}
      {execution.status === 'pending_approval' && (
        <div className="tool-action-bar">
          {!isDestructive && (
            <label className="always-allow-checkbox">
              <input
                type="checkbox"
                checked={alwaysAllow}
                onChange={(e) => setAlwaysAllow(e.target.checked)}
              />
              <span>Always allow this command for this session</span>
            </label>
          )}

          <div className="tool-btn-group">
            <button
              type="button"
              className="tool-btn-deny"
              onClick={() => onDeny(messageId, index)}
              aria-label={`Deny execution of ${execution.toolName}`}
            >
              <X size={12} aria-hidden="true" />
              <span>Deny</span>
            </button>
            <button
              type="button"
              className={`tool-btn-approve ${isDestructive ? 'hazard-approve' : ''}`}
              onClick={() => onApprove(messageId, index, alwaysAllow)}
              aria-label={
                isDestructive
                  ? `Authorize destructive action and execute ${execution.toolName}`
                  : `Approve and execute ${execution.toolName}`
              }
            >
              <Check size={12} aria-hidden="true" />
              <span>{isDestructive ? 'Authorize & Execute' : 'Approve & Run'}</span>
            </button>
          </div>
        </div>
      )}

      {execution.status === 'running' && (
        <div className="tool-running-bar">
          <Loader2 size={13} className="spin-icon" />
          <span>Executing command on host system...</span>
        </div>
      )}

      {execution.status === 'denied' && (
        <div className="tool-status-pill denied">
          <X size={12} />
          <span>Execution denied by user</span>
        </div>
      )}

      {execution.status === 'completed' && (
        <div className="tool-completed-section">
          {/* Essential Data View: Web Search Results */}
          {isSearchTool && searchVm && (
            <div className="essential-data-container">
              {searchVm.hasResults ? (
                <div className="essential-search-card">
                  <div className="essential-search-header">
                    <span className="essential-header-badge">
                      <Globe size={11} className="essential-icon" />
                      <span>{searchVm.summary}</span>
                    </span>
                  </div>
                  <div className="essential-sources-list">
                    {searchVm.essentialSources.map((source, sIdx) => (
                      <a
                        key={sIdx}
                        href={source.url}
                        className="essential-source-item"
                        onClick={(e) => {
                          e.preventDefault();
                          openTarget(source.url).catch(() => window.open(source.url, '_blank'));
                        }}
                        title={source.url}
                      >
                        <div className="essential-source-top">
                          <span className="essential-source-domain">{source.domain}</span>
                          <ExternalLink size={10} className="essential-ext-icon" />
                        </div>
                        <div className="essential-source-title">{source.title}</div>
                        {source.snippet && (
                          <div className="essential-source-snippet">{source.snippet}</div>
                        )}
                      </a>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="essential-search-empty">
                  <Info size={12} className="empty-info-icon" />
                  <span>No reliable information was found.</span>
                </div>
              )}
            </div>
          )}

          {/* Essential Data View: Puppeteer Browser Automation Artifacts */}
          {isPuppeteerTool && puppeteerVm && (
            <div className="essential-data-container puppeteer-artifact-container">
              <div className="essential-artifact-card">
                <div className="artifact-card-header">
                  <div className="artifact-title-row">
                    {puppeteerVm.screenshotPath ? (
                      <ImageIcon size={13} className="artifact-icon" />
                    ) : (
                      <Camera size={13} className="artifact-icon" />
                    )}
                    <span className="artifact-title">{puppeteerVm.displayTitle}</span>
                  </div>
                  {puppeteerVm.isHeadless && (
                    <span className="artifact-headless-badge">Headless</span>
                  )}
                </div>

                <p className="artifact-summary-text">{puppeteerVm.summary}</p>

                {puppeteerVm.hasArtifact && (
                  <div className="artifact-media-preview">
                    {puppeteerVm.screenshotPath && (
                      <div className="artifact-file-pill">
                        <span className="file-pill-label">Screenshot:</span>
                        <code className="file-pill-path">{puppeteerVm.screenshotPath}</code>
                        <button
                          type="button"
                          className="artifact-open-btn"
                          onClick={() => {
                            if (puppeteerVm.screenshotPath) {
                              openTarget(puppeteerVm.screenshotPath).catch(() => {});
                            }
                          }}
                        >
                          <ExternalLink size={11} />
                          <span>Open Image</span>
                        </button>
                      </div>
                    )}
                    {puppeteerVm.pdfPath && (
                      <div className="artifact-file-pill">
                        <span className="file-pill-label">PDF Document:</span>
                        <code className="file-pill-path">{puppeteerVm.pdfPath}</code>
                        <button
                          type="button"
                          className="artifact-open-btn"
                          onClick={() => {
                            if (puppeteerVm.pdfPath) {
                              openTarget(puppeteerVm.pdfPath).catch(() => {});
                            }
                          }}
                        >
                          <FileCheck size={11} />
                          <span>Open PDF</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="receipt-header">
            {execution.result?.exit_code !== undefined && execution.result.exit_code !== 0 ? (
              <span className="error-tag exit-error">
                <AlertTriangle size={11} />
                <span>Command returned exit code {execution.result.exit_code}</span>
              </span>
            ) : (
              <span className="success-tag">
                <Check size={11} />
                <span>
                  {isSearchTool && searchVm?.hasResults
                    ? 'Search completed'
                    : execution.toolName === 'read_file'
                    ? 'File read completed'
                    : execution.toolName === 'write_file'
                    ? 'File written successfully'
                    : 'Executed successfully'}
                  {execution.result?.exit_code !== undefined &&
                    ` (exit ${execution.result.exit_code})`}
                </span>
              </span>
            )}
            <button
              type="button"
              className="output-toggle-btn"
              onClick={() => setIsOutputExpanded(!isOutputExpanded)}
              aria-expanded={isOutputExpanded}
              aria-label={
                isOutputExpanded
                  ? isSearchTool ? 'Hide raw context payload' : 'Hide command output console'
                  : isSearchTool ? 'View raw context payload' : 'View command output console'
              }
            >
              <span>
                {isOutputExpanded
                  ? isSearchTool ? 'Hide raw payload' : 'Hide output'
                  : isSearchTool ? 'View raw payload' : 'View output'}
              </span>
              {isOutputExpanded ? <ChevronUp size={11} aria-hidden="true" /> : <ChevronDown size={11} aria-hidden="true" />}
            </button>
          </div>

          {isOutputExpanded && (
            <div className="output-console-drawer">
              {execution.result?.stdout && (
                <div className="console-block stdout">
                  <span className="console-tag">stdout:</span>
                  <pre>{execution.result.stdout}</pre>
                </div>
              )}
              {execution.result?.stderr && (
                <div className="console-block stderr">
                  <span className="console-tag">stderr:</span>
                  <pre>{execution.result.stderr}</pre>
                </div>
              )}
              {typeof execution.result === 'string' && (
                <div className="console-block">
                  <pre>{execution.result}</pre>
                </div>
              )}
              {Array.isArray(execution.result) && (
                <div className="console-block file-list">
                  <span className="console-tag">
                    Found {execution.result.length} matches:
                  </span>
                  <ul>
                    {execution.result.map((m, i) => (
                      <li key={i}>
                        <code>{m.path}</code> ({m.is_dir ? 'folder' : `${m.size_bytes}B`})
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {execution.status === 'error' && (
        <div className="tool-error-section">
          <div className="tool-status-pill error">
            <AlertTriangle size={12} />
            <span>Execution failed: {execution.error || 'System call error'}</span>
          </div>
          <p className="tool-error-hint">
            The requested tool operation could not be performed on your device. Check path spelling, disk permissions, or network connectivity.
          </p>
        </div>
      )}
    </div>
  );
};
