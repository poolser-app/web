import type { Address, Hex } from 'viem';

export type Token = { address: Address; symbol: string; decimals: number | null; price: number | null };
export type Growth = { liquidity: string; inside0: string; inside1: string; last0: string; last1: string };
export type FeeDay = { raw0: string; raw1: string; partial: boolean; source: 'chain' | 'observed' };
export type PositionHistory = {
  status: 'unknown' | 'syncing' | 'complete' | 'untracked' | 'disabled';
  claimed: [string, string] | null;
  openedAt: number | null;
  days: Record<string, FeeDay>;
  timeZone: string;
  notice?: string;
};
export type Position = {
  id: string;
  chainId: number;
  version: 3 | 4;
  token0: Token;
  token1: Token;
  fee: number | null;
  pool: Hex | null;
  lower: number;
  upper: number;
  tick: number | null;
  liquidity: string;
  amount0: number | null;
  amount1: number | null;
  fees0: number | null;
  fees1: number | null;
  valueUSD: number | null;
  feesUSD: number | null;
  errors: string[];
  growth?: Growth;
  history?: PositionHistory;
};
export type Snapshot = {
  wallet: Address;
  block: string;
  updatedAt: number;
  positions: Position[];
  complete: boolean;
  warnings: string[];
  demo?: boolean;
  chains?: ChainState[];
};
export type ChainState = { chainId: number; block: string | null; updatedAt: number | null; status: 'loading' | 'ready' | 'partial' | 'stale' | 'unavailable'; positions: Position[]; complete: boolean; warnings: string[] };
export type Progress = { phase: string; chainId?: number; deployment?: bigint; scanned?: bigint; head?: bigint; candidates?: number };
export type ScanCache = { schema: 1; nextBlock: string; candidates: string[]; chunkSize: number };
export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
