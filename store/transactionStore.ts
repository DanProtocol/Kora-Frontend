import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { SigningErrorKind } from "@/lib/walletSigningError";

// 🎯 Types ────────────────────────────────────────────────────────────

export type TxType =
  | "mint"
  | "fund"
  | "repay"
  | "claim"
  | "transfer"
  | "escrow_fund"
  | "escrow_transfer"
  | "mint_invoice"
  | "fund_invoice"
  | "repay_invoice"
  | "claim_yield"
  | "cancel_invoice"
  | "other";

export type TxStatus = "pending" | "confirmed" | "failed";

export interface TxRecord {
  /** Stellar transaction hash (64-char hex) */
  hash: string;
  /** Type of operation performed */
  type: TxType;
  /** Final status */
  status: TxStatus;
  /** ISO timestamp when the transaction was recorded */
  timestamp: string;
  /** Invoice ID this transaction relates to, if applicable */
  invoiceId?: string;
  /** Invoice number for display (e.g. "INV-2024-0891") */
  invoiceNumber?: string;
  /** Amount involved in the transaction (USDC) */
  amount?: number | string;
  /** Currency of the amount */
  currency?: string;
  /** Asset code (legacy history store) */
  assetCode?: string;
  /** Human-readable description */
  description?: string;
  /** Error message for failed tx */
  error?: string;
  /** Cancellation reason for cancelled invoice transactions */
  cancelReason?: string;
  /** Additional cancellation notes */
  cancelNotes?: string;
}

// 🧩 Types ────────────────────────────────────────────────────────────

export type EscrowStep = "idle" | "buyer_funding" | "buyer_funded" | "seller_transferring" | "seller_transferred" | "settled";

/**
 * Interrupted-signature recovery (#1121).
 *
 * Recorded only when a wallet request never got an answer (popup closed,
 * timeout, no response) — i.e. the transaction was **not** signed and **not**
 * submitted. The exact unsigned XDR is kept verbatim so the retry re-signs
 * the same transaction rather than building a second one, which is what stops
 * a re-attempt from producing two on-chain transactions.
 *
 * Persisted with the rest of the store so the recovery affordance survives a
 * page refresh.
 */
export interface SignatureRecovery {
  /** The exact unsigned XDR that failed to sign — re-signed verbatim. */
  unsignedXdr: string;
  /** Classified cause from `lib/walletSigningError` (`interrupted`, …). */
  reason: SigningErrorKind;
  /** Original provider message, surfaced as the toast description. */
  detail?: string;
  /** Epoch ms of the interruption. */
  createdAt: number;
}

export interface EscrowStepAttempt {
  step: "buyer_funding" | "seller_transferring";
  attemptNumber: number;
  timestamp: string; // ISO 8601
  success: boolean;
  errorMessage?: string;
  txHash?: string;
  positionId?: string;
  buyerAddress?: string;
  sellerAddress?: string;
  amount?: number;
}

export interface EscrowState {
  step: EscrowStep;
  errorStep?: "buyer_funding" | "seller_transferring" | null;
  errorMessage?: string | null;
  txHash?: string | null;
  /** Ledger of all escrow step attempts for retry history */
  attemptHistory: EscrowStepAttempt[];
  /** Current attempt being executed */
  currentAttempt?: EscrowStepAttempt;
  /** Total retry count for current flow */
  totalRetryCount: number;
  /** Position/buyer/seller context for retry */
  currentContext?: {
    positionId: string;
    buyerAddress: string;
    sellerAddress: string;
    amount: number;
  };
}

export interface AddTransactionInput
  extends Omit<TxRecord, "timestamp" | "status"> {
  timestamp?: string | number;
  status?: TxStatus;
}

interface TransactionStore {
  /** Ordered list of transactions — newest first */
  transactions: TxRecord[];

  /** Secondary Escrow State Machine state */
  escrowState: EscrowState;

  /** Legacy drawer/history filters (kept for compatibility) */
  filterType: string;
  filterStartDate: string | null;
  filterEndDate: string | null;

  /** Add a new transaction record */
  addTransaction: (record: AddTransactionInput) => void;

  /** Update status of an existing transaction */
  updateTransactionStatus: (hash: string, status: TxStatus, error?: string) => void;

  /** Remove a single transaction by hash */
  removeTransaction: (hash: string) => void;

  /** Wipe the entire history */
  clearHistory: () => void;

  /** Recent transactions helper (legacy history store API) */
  getRecentTransactions: (limit?: number) => TxRecord[];

  /** Lookup by hash (legacy history store API) */
  getTransactionByHash: (hash: string) => TxRecord | undefined;

  /** Filter controls (legacy history store API) */
  setFilterType: (type: string) => void;
  setFilterStartDate: (date: string | null) => void;
  setFilterEndDate: (date: string | null) => void;
  resetFilters: () => void;
  getFilteredTransactions: () => TxRecord[];

  /** Update escrow step */
  setEscrowStep: (step: EscrowStep) => void;

  /** Set escrow error step and message */
  setEscrowError: (errorStep: "buyer_funding" | "seller_transferring" | null, message: string | null) => void;

  /** Reset escrow state */
  resetEscrow: () => void;

  /** Record an escrow step attempt in the history ledger */
  recordEscrowAttempt: (attempt: EscrowStepAttempt) => void;

  /** Set the current attempt being executed */
  setCurrentAttempt: (attempt: EscrowStepAttempt | undefined) => void;

  /** Increment total retry count */
  incrementRetryCount: () => void;

  /** Set the current escrow context (position/buyer/seller/amount) */
  setEscrowContext: (context: { positionId: string; buyerAddress: string; sellerAddress: string; amount: number } | null) => void;

  /** Pending interrupted-signature attempt (#1121), or null when none. */
  signatureRecovery: SignatureRecovery | null;

  /** Record an interrupted signing attempt so it can be resumed. */
  setSignatureRecovery: (recovery: SignatureRecovery) => void;

  /** Drop the pending attempt (resumed, abandoned, or superseded). */
  clearSignatureRecovery: () => void;
}

// 💾 Defaults ──────────────────────────────────────────────────────────

export const MAX_HISTORY = 200; // cap to avoid unbounded localStorage growth

export const TX_TYPES: TxType[] = ["mint", "fund", "repay", "claim", "transfer", "escrow_fund", "escrow_transfer"];
export const TX_STATUSES: TxStatus[] = ["confirmed", "failed"];

export function isValidTxRecord(value: unknown): value is TxRecord {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.hash === "string" &&
    v.hash.length > 0 &&
    typeof v.type === "string" &&
    (TX_TYPES as string[]).includes(v.type) &&
    typeof v.status === "string" &&
    (TX_STATUSES as string[]).includes(v.status) &&
    typeof v.timestamp === "string" &&
    (v.invoiceId === undefined || typeof v.invoiceId === "string") &&
    (v.invoiceNumber === undefined || typeof v.invoiceNumber === "string") &&
    (v.amount === undefined || (typeof v.amount === "number" && Number.isFinite(v.amount))) &&
    (v.currency === undefined || typeof v.currency === "string") &&
    (v.description === undefined || typeof v.description === "string") &&
    (v.cancelReason === undefined || typeof v.cancelReason === "string") &&
    (v.cancelNotes === undefined || typeof v.cancelNotes === "string")
  );
}

function isValidSignatureRecovery(value: unknown): value is SignatureRecovery {
  if (value === null) return true;
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.unsignedXdr === "string" &&
    typeof v.reason === "string" &&
    (v.detail === undefined || typeof v.detail === "string") &&
    typeof v.createdAt === "number" &&
    Number.isFinite(v.createdAt)
  );
}

export function migrateTransactionState(persisted: unknown, version: number): Pick<TransactionStore, "transactions" | "escrowState" | "signatureRecovery"> {
  const base = {
    transactions: [] as TxRecord[],
    escrowState: { ...DEFAULT_ESCROW_STATE },
    signatureRecovery: null as SignatureRecovery | null,
  };
  if (version > 1) return base;
  if (!persisted || typeof persisted !== "object") return base;
  const s = persisted as Record<string, unknown>;

  const transactions = Array.isArray(s.transactions)
    ? (s.transactions.filter(isValidTxRecord) as TxRecord[]).slice(0, MAX_HISTORY)
    : [];

  const escrowStateRaw = s.escrowState && typeof s.escrowState === "object"
    ? (s.escrowState as Record<string, unknown>)
    : null;
  const escrowState = escrowStateRaw
    ? {
        ...DEFAULT_ESCROW_STATE,
        ...(escrowStateRaw as Partial<EscrowState>),
        attemptHistory: Array.isArray(escrowStateRaw.attemptHistory)
          ? (escrowStateRaw.attemptHistory.filter((a) => a && typeof a === "object") as EscrowStepAttempt[])
          : [],
        totalRetryCount:
          typeof escrowStateRaw.totalRetryCount === "number" && Number.isFinite(escrowStateRaw.totalRetryCount)
            ? escrowStateRaw.totalRetryCount
            : 0,
      }
    : { ...DEFAULT_ESCROW_STATE };

  const signatureRecovery = isValidSignatureRecovery(s.signatureRecovery)
    ? (s.signatureRecovery as SignatureRecovery | null)
    : null;

  return { transactions, escrowState, signatureRecovery };
}

const DEFAULT_ESCROW_STATE: EscrowState = {
  step: "idle",
  errorStep: null,
  errorMessage: null,
  txHash: null,
  attemptHistory: [] as EscrowStepAttempt[],
  currentAttempt: undefined,
  totalRetryCount: 0,
  currentContext: undefined as { positionId: string; buyerAddress: string; sellerAddress: string; amount: number } | undefined,
};

const KNOWN_TX_TYPES = new Set<TxType>([
  "mint",
  "fund",
  "repay",
  "claim",
  "transfer",
  "escrow_fund",
  "escrow_transfer",
  "mint_invoice",
  "fund_invoice",
  "repay_invoice",
  "claim_yield",
  "cancel_invoice",
  "other",
]);

function normalizeTimestamp(value: unknown): string {
  if (typeof value === "number" && Number.isFinite(value)) {
    return new Date(value).toISOString();
  }
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) return new Date(parsed).toISOString();
  }
  return new Date().toISOString();
}

function normalizeStatus(value: unknown): TxStatus {
  return value === "failed" ? "failed" : value === "pending" ? "pending" : "confirmed";
}

function normalizeTxType(value: unknown): TxType {
  return typeof value === "string" && KNOWN_TX_TYPES.has(value as TxType)
    ? (value as TxType)
    : "other";
}

function normalizeAmount(value: unknown): number | string | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") return value;
  return undefined;
}

function normalizeRecord(raw: unknown): TxRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const tx = raw as Record<string, unknown>;
  if (typeof tx.hash !== "string" || tx.hash.trim() === "") return null;
  return {
    hash: tx.hash,
    type: normalizeTxType(tx.type),
    status: normalizeStatus(tx.status),
    timestamp: normalizeTimestamp(tx.timestamp),
    invoiceId: typeof tx.invoiceId === "string" ? tx.invoiceId : undefined,
    invoiceNumber: typeof tx.invoiceNumber === "string" ? tx.invoiceNumber : undefined,
    amount: normalizeAmount(tx.amount),
    currency: typeof tx.currency === "string" ? tx.currency : undefined,
    assetCode: typeof tx.assetCode === "string" ? tx.assetCode : undefined,
    description: typeof tx.description === "string" ? tx.description : undefined,
    error: typeof tx.error === "string" ? tx.error : undefined,
    cancelReason: typeof tx.cancelReason === "string" ? tx.cancelReason : undefined,
    cancelNotes: typeof tx.cancelNotes === "string" ? tx.cancelNotes : undefined,
  };
}

function mergeByHash(records: TxRecord[]): TxRecord[] {
  const seen = new Set<string>();
  const merged: TxRecord[] = [];
  for (const record of records) {
    if (seen.has(record.hash)) continue;
    seen.add(record.hash);
    merged.push(record);
  }
  return merged
    .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))
    .slice(0, MAX_HISTORY);
}

function readLegacyTransactions(): TxRecord[] {
  if (typeof window === "undefined") return [];
  const str = window.localStorage.getItem(LEGACY_HISTORY_KEY);
  if (!str) return [];
  try {
    const data = JSON.parse(str);
    const state = data?.state ?? data;
    const rawTransactions = Array.isArray(state?.transactions) ? state.transactions : [];
    return rawTransactions
      .map(normalizeRecord)
      .filter((tx: TxRecord | null): tx is TxRecord => tx !== null);
  } catch {
    return [];
  }
}

function clearLegacyTransactions(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(LEGACY_HISTORY_KEY);
  } catch {
    // ignore storage errors
  }
}

function readPersistedState(name: string): any {
  if (typeof window === "undefined") return null;
  const str = window.localStorage.getItem(name);
  if (!str) return null;
  try {
    return JSON.parse(str);
  } catch {
    return null;
  }
}

// Backward-compatible aliases for the removed duplicate history store.
export type TransactionRecord = TxRecord;
export type HistoryTxType = TxType;
export type HistoryTxStatus = TxStatus;

// 🏪 Store ────────────────────────────────────────────────────────────

export const useTransactionStore = create<TransactionStore>()(
  persist(
    (set, get) => ({
      transactions: [],
      escrowState: { ...DEFAULT_ESCROW_STATE },
      filterType: "all",
      filterStartDate: null,
      filterEndDate: null,

      addTransaction: (record) =>
        set((s) => {
          const entry: TxRecord = {
            hash: record.hash,
            type: normalizeTxType(record.type),
            status: normalizeStatus(record.status ?? "confirmed"),
            timestamp: normalizeTimestamp(record.timestamp),
            invoiceId: record.invoiceId,
            invoiceNumber: record.invoiceNumber,
            amount: normalizeAmount(record.amount),
            currency: record.currency,
            assetCode: record.assetCode,
            description: record.description,
            error: record.error,
            cancelReason: record.cancelReason,
            cancelNotes: record.cancelNotes,
          };
          // Deduplicate by hash — replace if already exists (e.g. status update)
          const filtered = s.transactions.filter((t) => t.hash !== entry.hash);
          return {
            transactions: mergeByHash([entry, ...filtered]),
          };
        }),

      updateTransactionStatus: (hash, status, error) =>
        set((s) => ({
          transactions: s.transactions.map((tx) =>
            tx.hash === hash ? { ...tx, status, error: error ?? tx.error } : tx
          ),
        })),

      removeTransaction: (hash) =>
        set((s) => ({
          transactions: s.transactions.filter((t) => t.hash !== hash),
        })),

      clearHistory: () => set({ transactions: [] }),

      getRecentTransactions: (limit = 10) => get().transactions.slice(0, limit),

      getTransactionByHash: (hash) => get().transactions.find((tx) => tx.hash === hash),

      setFilterType: (type) => set({ filterType: type }),
      setFilterStartDate: (date) => set({ filterStartDate: date }),
      setFilterEndDate: (date) => set({ filterEndDate: date }),
      resetFilters: () => set({ filterType: "all", filterStartDate: null, filterEndDate: null }),

      getFilteredTransactions: () => {
        const { transactions, filterType, filterStartDate, filterEndDate } = get();
        return transactions.filter((tx) => {
          // 1. Filter by type
          if (filterType !== "all") {
            const txType = tx.type;
            let match = false;
            if (filterType === "mint" && (txType === "mint_invoice" || txType === "mint")) match = true;
            else if (filterType === "fund" && (txType === "fund_invoice" || txType === "fund")) match = true;
            else if (filterType === "repay" && (txType === "repay_invoice" || txType === "repay")) match = true;
            else if (filterType === "claim" && (txType === "claim_yield" || txType === "claim")) match = true;
            else if (filterType === "transfer" && txType === "transfer") match = true;
            else if (filterType === "other" && txType === "other") match = true;
            if (!match) return false;
          }

          // 2. Filter by date range
          if (filterStartDate) {
            const startMs = new Date(filterStartDate).getTime();
            const txMs = Date.parse(tx.timestamp);
            if (!isNaN(startMs) && !isNaN(txMs) && txMs < startMs) return false;
          }
          if (filterEndDate) {
            const endMs = new Date(filterEndDate).getTime() + 86400000 - 1;
            const txMs = Date.parse(tx.timestamp);
            if (!isNaN(endMs) && !isNaN(txMs) && txMs > endMs) return false;
          }

          return true;
        });
      },

      setEscrowStep: (step) =>
        set((s) => ({
          escrowState: {
            ...s.escrowState,
            step,
            // Clear error when transitioning out of error states or starting over
            ...(step === "buyer_funding" || step === "seller_transferring"
              ? { errorStep: null, errorMessage: null }
              : {}),
          },
        })),

      setEscrowError: (errorStep, message) =>
        set((s) => ({
          escrowState: {
            ...s.escrowState,
            errorStep,
            errorMessage: message,
          },
        })),

      resetEscrow: () =>
        set((s) => ({
          escrowState: {
            ...DEFAULT_ESCROW_STATE,
            attemptHistory: s.escrowState.attemptHistory,
            totalRetryCount: s.escrowState.totalRetryCount,
            currentContext: s.escrowState.currentContext,
          },
        })),

      recordEscrowAttempt: (attempt) =>
        set((s) => ({
          escrowState: {
            ...s.escrowState,
            attemptHistory: [...s.escrowState.attemptHistory, attempt],
            totalRetryCount: s.escrowState.totalRetryCount + 1,
            currentAttempt: undefined,
          },
        })),

      setCurrentAttempt: (attempt) =>
        set((s) => ({
          escrowState: {
            ...s.escrowState,
            currentAttempt: attempt,
          },
        })),

      incrementRetryCount: () =>
        set((s) => ({
          escrowState: {
            ...s.escrowState,
            totalRetryCount: s.escrowState.totalRetryCount + 1,
          },
        })),

      setEscrowContext: (context) =>
        set((s) => ({
          escrowState: {
            ...s.escrowState,
            currentContext: context ?? undefined,
          },
        })),

      signatureRecovery: null,

      setSignatureRecovery: (recovery) => set({ signatureRecovery: recovery }),

      clearSignatureRecovery: () => set({ signatureRecovery: null }),
    }),
    {
      name: "kora-tx-history",
      version: 1,
      migrate: (persisted, version) => migrateTransactionState(persisted, version),
      // Persist the transactions array and escrowState
      partialize: (state) => ({
        transactions: state.transactions,
        escrowState: state.escrowState,
        // #1121 — a refresh mid-signature must not lose the pending attempt.
        signatureRecovery: state.signatureRecovery ?? null,
        filterType: state.filterType,
        filterStartDate: state.filterStartDate,
        filterEndDate: state.filterEndDate,
      }),
      storage: {
        getItem: (name: string) => {
          const data = readPersistedState(name);
          const state = data?.state ?? data ?? {};
          const persistedTransactions = Array.isArray(state?.transactions)
            ? state.transactions.map(normalizeRecord).filter((tx: TxRecord | null): tx is TxRecord => tx !== null)
            : [];

          // One-time migration from the legacy transaction history store.
          const legacyTransactions = readLegacyTransactions();
          const mergedTransactions = mergeByHash([...persistedTransactions, ...legacyTransactions]);
          if (legacyTransactions.length > 0) {
            clearLegacyTransactions();
          }

          return {
            state: {
              ...state,
              transactions: mergedTransactions,
              filterType: typeof state?.filterType === "string" ? state.filterType : "all",
              filterStartDate: typeof state?.filterStartDate === "string" ? state.filterStartDate : null,
              filterEndDate: typeof state?.filterEndDate === "string" ? state.filterEndDate : null,
              escrowState:
                state?.escrowState && typeof state.escrowState === "object"
                  ? { ...DEFAULT_ESCROW_STATE, ...state.escrowState }
                  : { ...DEFAULT_ESCROW_STATE },
              signatureRecovery: state?.signatureRecovery ?? null,
            },
            version: data?.version,
          };
        },
        setItem: (name: string, value: any) => {
          if (typeof window === "undefined") return;
          window.localStorage.setItem(name, JSON.stringify(value));
        },
        removeItem: (name: string) => {
          if (typeof window === "undefined") return;
          window.localStorage.removeItem(name);
        },
      },
    }
  )
);

// Backward-compatible alias (canonical store is useTransactionStore).
export const useTransactionHistoryStore = useTransactionStore;
