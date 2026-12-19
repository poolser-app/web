export const diagnosticMessages = {
  started: 'Refresh started.', complete: 'Refresh and history work finished.', partial: 'Refresh finished with partial, stale or unavailable data. Review the network notices.',
  failed: 'Refresh failed. Check connection and provider access.', paused: 'Refresh paused by user. Refresh resumes saved progress.',
  hidden: 'Page hidden. Requests stopped; resume refresh when visible.', offline: 'Browser offline. Requests stopped; refresh on reconnect.',
  changed: 'Refresh requested. Previous work cancelled before replacement.', disabled: 'Automatic refresh inactive: demo, setup or provider configuration needs review.',
  rpc_access: 'RPC access unavailable. Check project key, enabled networks, browser origin and archive access.',
  rpc_range: 'RPC range or response limit reached. Smaller batches/windows may be retried within the shared budget.',
  rpc_transient: 'RPC connection, timeout or rate-limit failure. Bounded retries use the shared credit allowance.',
  rpc_invalid: 'RPC returned an invalid or unavailable result.', rpc_revert: 'Contract read reverted. Unreadable values remain unavailable.',
  history: 'Balances loaded. Continuing bounded fee history at the same block.', notifications: 'Browser could not display a range notification. Check browser support and permission.',
} as const;
export type DiagnosticCode = keyof typeof diagnosticMessages;
export type Diagnostic = { time: number; code: DiagnosticCode };
export const diagnosticLimit = 100;
// Only fixed codes cross the log boundary. Never accept errors, URLs, settings or portfolio data.
export function appendDiagnostic(entries: Diagnostic[], code: DiagnosticCode, time = Date.now()): Diagnostic[] {
  if (!Object.hasOwn(diagnosticMessages, code)) return entries;
  return [...entries, { time, code }].slice(-diagnosticLimit);
}
export function diagnosticText(entries: Diagnostic[]): string {
  return entries.filter(e => Number.isFinite(e.time) && Object.hasOwn(diagnosticMessages, e.code))
    .map(e => `${new Date(e.time).toISOString()} ${diagnosticMessages[e.code]}`).join('\n');
}
