import React, { useState, useRef, useEffect } from 'react';
import { MoreHorizontal, Check, Sun, Moon, Laptop, Plus, Trash2, Brain, Settings, Monitor, Globe } from 'lucide-react';
import { AeLogo } from '../common/AeLogo';
import { useSettingsStore, ThemeMode } from '../../stores/settingsStore';
import { isTauri } from '../../lib/ipc';
import { DEFAULT_GEMINI_MODEL } from '../../lib/providers/gemini';

interface Props {
  title?: string;
  hasMessages: boolean;
  onNewChat: () => void;
  onClearChat: () => void;
  onOpenSettings?: () => void;
  onOpenMemory?: () => void;
  onActionClick?: () => void;
}

export const ClaudeTopBar: React.FC<Props> = ({
  title = 'What can I help you with today?',
  hasMessages,
  onNewChat,
  onClearChat,
  onOpenSettings,
  onOpenMemory,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const { theme, setTheme, activeProvider, ollamaModel } = useSettingsStore();

  const providerLabel =
    activeProvider === 'qwen-coder'
      ? 'Qwen 2.5 Coder'
      : activeProvider === 'claude'
      ? 'Claude 3.5 Sonnet'
      : activeProvider === 'gemini'
      ? `Gemini (${DEFAULT_GEMINI_MODEL})`
      : activeProvider === 'openai'
      ? 'GPT-4o'
      : activeProvider === 'bedrock'
      ? 'AWS Bedrock'
      : activeProvider === 'aeio-free'
      ? 'Claude 3.5 Haiku'
      : activeProvider === 'ollama'
      ? ollamaModel || 'Local Ollama'
      : 'Active Engine';

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };

    if (menuOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [menuOpen]);

  const handleSelectTheme = (mode: ThemeMode) => {
    setTheme(mode);
    setMenuOpen(false);
  };

  return (
    <header className="claude-top-bar" data-tauri-drag-region>
      {/* Left: Brand mark & Title prompt */}
      <div className="top-bar-left">
        <div className="top-bar-brand">
          <AeLogo height={16} />
          <span className="top-bar-title">{title}</span>
        </div>
      </div>

      {/* Middle: Native draggable region */}
      <div className="top-bar-center" data-tauri-drag-region />

      {/* Right: Model Status & Options Menu */}
      <div className="top-bar-right">
        <div
          className={`top-bar-runtime-chip ${isTauri() ? 'desktop' : 'web'}`}
          title={
            isTauri()
              ? 'Native Desktop Application: Local OS automation, cursor controls, and local app access enabled'
              : 'Web Browser Mode: Cloud LLM & Web Research active (Native OS control requires Desktop App)'
          }
        >
          {isTauri() ? <Monitor size={12} className="runtime-icon" /> : <Globe size={12} className="runtime-icon" />}
          <span>{isTauri() ? 'Desktop App' : 'Web Mode'}</span>
        </div>

        {onOpenSettings && (
          <button
            type="button"
            className="top-bar-model-chip"
            onClick={onOpenSettings}
            title="Configure model engine and keys in settings"
          >
            <span className="top-bar-status-dot" />
            <span className="top-bar-model-name">{providerLabel}</span>
          </button>
        )}

        {/* Overflow Options Menu */}
        <div className="top-bar-menu-wrapper" ref={menuRef}>
          <button
            type="button"
            className={`top-bar-icon-btn ${menuOpen ? 'active' : ''}`}
            onClick={() => setMenuOpen(!menuOpen)}
            title="Options and settings"
            aria-expanded={menuOpen}
            aria-label="Options menu"
          >
            <MoreHorizontal size={15} />
          </button>

          {menuOpen && (
            <div className="top-bar-dropdown" role="menu">
              <button
                type="button"
                className="dropdown-item"
                onClick={() => {
                  onNewChat();
                  setMenuOpen(false);
                }}
              >
                <Plus size={14} className="dropdown-item-icon" />
                <span className="dropdown-item-label">New Chat</span>
                <kbd className="dropdown-shortcut">⌘K</kbd>
              </button>
              {onOpenMemory && (
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    onOpenMemory();
                    setMenuOpen(false);
                  }}
                >
                  <Brain size={14} className="dropdown-item-icon" />
                  <span className="dropdown-item-label">Memory Vault</span>
                  <kbd className="dropdown-shortcut">⌘2</kbd>
                </button>
              )}

              {onOpenSettings && (
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    onOpenSettings();
                    setMenuOpen(false);
                  }}
                >
                  <Settings size={14} className="dropdown-item-icon" />
                  <span className="dropdown-item-label">Settings</span>
                  <kbd className="dropdown-shortcut">⌘3</kbd>
                </button>
              )}

              {hasMessages && (
                <>
                  <div className="dropdown-divider" />
                  <button
                    type="button"
                    className="dropdown-item danger"
                    onClick={() => {
                      onClearChat();
                      setMenuOpen(false);
                    }}
                  >
                    <Trash2 size={14} className="dropdown-item-icon" />
                    <span className="dropdown-item-label">Clear Conversation</span>
                  </button>
                </>
              )}

              <div className="dropdown-divider" />

              <div className="dropdown-section-title">Theme</div>

              <button
                type="button"
                className={`dropdown-item ${theme === 'system' ? 'selected' : ''}`}
                onClick={() => handleSelectTheme('system')}
              >
                <Laptop size={14} className="dropdown-item-icon" />
                <span className="dropdown-item-label">System Default</span>
                {theme === 'system' && <Check size={13} className="dropdown-check-icon" />}
              </button>

              <button
                type="button"
                className={`dropdown-item ${theme === 'light' ? 'selected' : ''}`}
                onClick={() => handleSelectTheme('light')}
              >
                <Sun size={14} className="dropdown-item-icon" />
                <span className="dropdown-item-label">Light Theme</span>
                {theme === 'light' && <Check size={13} className="dropdown-check-icon" />}
              </button>

              <button
                type="button"
                className={`dropdown-item ${theme === 'dark' ? 'selected' : ''}`}
                onClick={() => handleSelectTheme('dark')}
              >
                <Moon size={14} className="dropdown-item-icon" />
                <span className="dropdown-item-label">Dark Theme</span>
                {theme === 'dark' && <Check size={13} className="dropdown-check-icon" />}
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
