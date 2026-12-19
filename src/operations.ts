import type { StorageLike } from './types.ts';

export const operationFields = {
  refreshMinutes: { label: 'Refresh Interval', unit: 'minutes', min: 1, max: 120 },
  credits: { label: 'RPC Credit Budget', unit: 'credits / second', min: 50, max: 5000 },
  logChunkSize: { label: 'Log Chunk Size', unit: 'blocks', min: 1, max: 10000 },
  concurrency: { label: 'RPC Concurrency', unit: 'requests', min: 1, max: 8 },
  bootstrapChunks: { label: 'Bootstrap Chunks / Refresh', unit: 'v4 windows', min: 5, max: 200 },
} as const;
export type OperationField = keyof typeof operationFields;
export type Operations = Record<OperationField, number> & { notifyRange: boolean };
export const operationDefaults: Operations = { refreshMinutes: 10, credits: 400, logChunkSize: 10000, concurrency: 3, bootstrapChunks: 120, notifyRange: false };
export const operationsKey = 'poolser:operations:v1';
export const operationKeys = Object.keys(operationFields) as OperationField[];
export const operationDraft = (settings: Operations) => Object.fromEntries(operationKeys.map(k => [k, String(settings[k])])) as Record<OperationField, string>;
export function parseOperations(draft: Record<OperationField, string>, notifyRange: boolean): { settings: Operations; error?: string } {
  const settings = { ...operationDefaults, notifyRange };
  for (const k of operationKeys) {
    const field = operationFields[k], value = Number(draft[k]);
    if (!draft[k].trim() || !Number.isInteger(value) || value < field.min || value > field.max)
      return { settings, error: `${field.label}: enter a whole number from ${field.min} to ${field.max}.` };
    settings[k] = value;
  }
  return { settings };
}
export function readOperations(storage: StorageLike | null): { settings: Operations; warning?: string } {
  try {
    if (!storage) throw new Error();
    const raw = storage.getItem(operationsKey);
    if (raw === null) return { settings: { ...operationDefaults } };
    const data = JSON.parse(raw);
    if (!data || data.schema !== 1 || typeof data.notifyRange !== 'boolean' || operationKeys.some(k => typeof data[k] !== 'number')) throw new Error();
    const parsed = parseOperations(operationDraft(data), data.notifyRange);
    if (parsed.error) throw new Error();
    return parsed;
  } catch { return { settings: { ...operationDefaults }, warning: 'Refresh settings could not be read. Defaults are shown; review and Save before automatic refresh.' }; }
}
export function saveOperations(storage: StorageLike | null, settings: Operations): string | null {
  if (typeof settings.notifyRange !== 'boolean' || parseOperations(operationDraft(settings), settings.notifyRange).error) return 'Refresh settings are invalid. Review the allowed ranges.';
  try {
    if (!storage) throw new Error();
    // Select fields explicitly; credentials and wallet configuration never belong here.
    storage.setItem(operationsKey, JSON.stringify({ schema: 1, ...Object.fromEntries(operationKeys.map(k => [k, settings[k]])), notifyRange: settings.notifyRange }));
    return null;
  } catch { return 'Refresh settings could not be saved. Changes last only in this tab.'; }
}
