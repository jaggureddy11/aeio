import type { DockApp } from '@/components/ui/mac-os-dock';

export interface DockAppDetail extends DockApp {
  category: string;
  spokenExample: string;
  description: string;
  guardNote: string;
}

export const DOCK_APPS: DockAppDetail[] = [
  {
    id: 'aeio',
    name: 'Aeio',
    icon: '/aeio-dock-icon.png',
    category: 'Core Assistant',
    spokenExample: 'Open Safari and plan my Saturday',
    description:
      'Lives as a calm desktop window and a slim notch under your MacBook camera. Voice and text share one conversation.',
    guardNote: 'Local-first · Esc × 2 stops everything',
  },
  {
    id: 'finder',
    name: 'Finder',
    icon: '/icons/finder.png',
    category: 'Files',
    spokenExample: 'What is in my Downloads folder today?',
    description:
      'Navigates folders without needless popups, searches local files, and pauses with extra warning before moving items to Trash.',
    guardNote: 'Drag-to-Trash requires approval',
  },
  {
    id: 'safari',
    name: 'Safari',
    icon: '/icons/safari.png',
    category: 'Reading & Forms',
    spokenExample: 'Summarize the best spots on this page',
    description:
      'Reads articles, compares open tabs, fills everyday booking forms, and stops before submitting anything outward.',
    guardNote: 'Password fields automatically masked',
  },
  {
    id: 'mail',
    name: 'Mail',
    icon: '/icons/mail.png',
    category: 'Writing',
    spokenExample: 'Make this email warmer and clearer',
    description:
      'Highlights rough thoughts and rewrites them right inside your draft. Never presses Send without asking you first.',
    guardNote: 'Pauses before Send or Delete',
  },
  {
    id: 'notes',
    name: 'Notes',
    icon: '/icons/notes.png',
    category: 'Memory & Notes',
    spokenExample: 'Save these takeaways into a new note',
    description:
      'Pairs naturally with Aeio’s private local memory so your preferences and project notes stay on your own Mac.',
    guardNote: 'Stored locally in SQLite',
  },
  {
    id: 'music',
    name: 'Music',
    icon: '/icons/music.png',
    category: 'Media & Voice OS',
    spokenExample: 'Set volume to 50% and pause playback',
    description:
      'Control Spotify or system volume hands-free and open media apps without leaving your current window.',
    guardNote: 'Runs immediately · Reversible',
  },
  {
    id: 'calendar',
    name: 'Calendar',
    icon: '/icons/calendar.png',
    category: 'Planning',
    spokenExample: 'Check when I am free tomorrow afternoon',
    description:
      'Helps keep your schedule organized alongside Safari research and Mail drafts in one continuous conversation.',
    guardNote: 'Asks before sending invites',
  },
  {
    id: 'photos',
    name: 'Photos',
    icon: '/icons/photos.png',
    category: 'Everyday Media',
    spokenExample: 'Open Photos and switch to my recent album',
    description:
      'Opens instantly by spoken name with no allowlist setup toggles required for everyday macOS apps.',
    guardNote: 'Confirm before deleting photos',
  },
  {
    id: 'calculator',
    name: 'Calculator',
    icon: '/icons/calculator.png',
    category: 'Quick Utilities',
    spokenExample: 'Open Calculator',
    description:
      'Launches everyday macOS utilities right when you ask — spoken names resolve cleanly across installed apps.',
    guardNote: 'No setup toggle needed',
  },
  {
    id: 'terminal',
    name: 'Terminal',
    icon: '/icons/terminal.png',
    category: 'Protected',
    spokenExample: 'Open Terminal',
    description:
      'Can be opened on request, but stays strictly blocked from automated reading and typing so commands never run unsupervised.',
    guardNote: 'Hard-blocked from automated input',
  },
];
