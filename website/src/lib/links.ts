export const LINKS = {
  repo: 'https://github.com/jaggureddy11/aeio',
  release: 'https://github.com/jaggureddy11/aeio/releases/tag/v0.1.0',
  dmg: 'https://github.com/jaggureddy11/aeio/releases/download/v0.1.0/aeio_0.1.0_x64.dmg',
  shaFile: 'https://github.com/jaggureddy11/aeio/releases/download/v0.1.0/SHA256SUMS.txt',
  issues: 'https://github.com/jaggureddy11/aeio/issues',
  readme: 'https://github.com/jaggureddy11/aeio/blob/main/README.md',
  capabilities: 'https://github.com/jaggureddy11/aeio/blob/main/capabilities.md',
  releaseCheck: 'https://github.com/jaggureddy11/aeio/blob/main/RELEASE_CHECK.md',
  decisions: 'https://github.com/jaggureddy11/aeio/blob/main/decisions.md',
} as const;

export const RELEASE_META = {
  version: 'v0.1.0',
  fileName: 'aeio_0.1.0_x64.dmg',
  sizeLabel: '87 MB',
  sha256: 'dffec6beb9ffec7890cfd10ebb4c1fd68d1016a46e500475c600e832db539613',
} as const;

export function emitGlobalHalt() {
  window.dispatchEvent(new CustomEvent('aeio:halt'));
}

export function emitGlobalResume() {
  window.dispatchEvent(new CustomEvent('aeio:resume'));
}
