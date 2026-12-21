"use client";

import {
  createContext,
  useContext,
  useState,
  useCallback,
  ReactNode,
  useEffect,
} from "react";
import { useWallet } from "@/hooks/useWallet";
import { VerificationModal } from "./VerificationModal";
import { VERIFICATION_EXPIRY_MS } from "@/store/walletStore";
import { setCsrfWalletAddress } from "@/lib/csrfClient";
import { getCsrfToken } from "@/lib/csrfClient";
import { NONCE_TTL_MS } from "@/app/api/auth/challenge/store";

interface VerificationContextType {
  requireVerification: (actionType: string) => Promise<void>;
  isVerified: boolean;
  isLoading: boolean;
}

const VerificationContext = createContext<VerificationContextType | null>(null);

/**
 * Detects whether an error message indicates a replay or skew condition
 * that should trigger a fresh challenge request rather than a retry.
 */
function isReplayOrSkewError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes("already used") ||
    lower.includes("nonce not found") ||
    lower.includes("challenge expired") ||
    lower.includes("skew")
  );
}

export function VerificationProvider({ children }: { children: ReactNode }) {
  const wallet = useWallet();
  const [isOpen, setIsOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionType, setActionType] = useState<string>("");
  const [challengeMessage, setChallengeMessage] = useState<string | undefined>(
    undefined
  );
  const [challengeExpiresAt, setChallengeExpiresAt] = useState<number | undefined>(
    undefined
  );
  const [verificationPromise, setVerificationPromise] = useState<{
    resolve: () => void;
    reject: (reason: Error) => void;
  } | null>(null);

  useEffect(() => {
    setCsrfWalletAddress(wallet.address ?? null);
  }, [wallet.address]);

  const fetchFreshChallenge = useCallback(async (): Promise<string | null> => {
    try {
      const csrfToken = await getCsrfToken();
      const res = await fetch("/api/auth/challenge", {
        method: "POST",
        headers: { "x-kora-csrf": csrfToken },
      });
      if (!res.ok) throw new Error("Failed to request challenge");
      const data: { challenge: string; timestamp: number; nonce: string } = await res.json();
      setChallengeMessage(data.challenge);
      // Derive expiry from the server-issued timestamp so the countdown
      // reflects the actual nonce TTL rather than a client-side estimate (#1215).
      setChallengeExpiresAt(data.timestamp + NONCE_TTL_MS);
      return data.challenge;
    } catch {
      setChallengeMessage(undefined);
      setChallengeExpiresAt(undefined);
      return null;
    }
  }, []);

  const requireVerification = useCallback(
    async (type: string): Promise<void> => {
      if (wallet.checkVerification()) {
        return;
      }

      setActionType(type);
      setError(null);

      const prefetchedChallenge = await fetchFreshChallenge();

      return new Promise((resolve, reject) => {
        setVerificationPromise({ resolve, reject });
        setIsOpen(true);
      });
    },
    [wallet, fetchFreshChallenge]
  );

  const handleVerify = useCallback(async () => {
    setIsLoading(true);
    setError(null);

    try {
      await wallet.verifyOwnership();
      setIsOpen(false);
      setChallengeMessage(undefined);
      setChallengeExpiresAt(undefined);
      verificationPromise?.resolve();
      setVerificationPromise(null);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : "Verification failed. Please try again.";

      if (isReplayOrSkewError(message)) {
        setError(null);
        setChallengeMessage(undefined);
        const freshChallenge = await fetchFreshChallenge();
        if (!freshChallenge) {
          setError("Failed to refresh challenge. Please try again.");
        }
      } else {
        setError(message);
      }
    } finally {
      setIsLoading(false);
    }
  }, [wallet, verificationPromise, fetchFreshChallenge]);

  const handleCancel = useCallback(() => {
    setIsOpen(false);
    setChallengeMessage(undefined);
    setChallengeExpiresAt(undefined);
    verificationPromise?.reject(new Error("Verification cancelled"));
    setVerificationPromise(null);
  }, [verificationPromise]);

  useEffect(() => {
    if (!wallet.isConnected && isOpen) {
      handleCancel();
    }
  }, [wallet.isConnected, isOpen, handleCancel]);

  return (
    <VerificationContext.Provider
      value={{
        requireVerification,
        isVerified: wallet.isVerified,
        isLoading,
      }}
    >
      {children}
      <VerificationModal
        isOpen={isOpen}
        isLoading={isLoading}
        error={error ?? undefined}
        actionType={actionType}
        challengeMessage={challengeMessage}
        challengeExpiresAt={challengeExpiresAt}
        sessionExpiresAt={
          wallet.isVerified && wallet.verifiedAt
            ? wallet.verifiedAt + VERIFICATION_EXPIRY_MS
            : undefined
        }
        onVerify={handleVerify}
        onCancel={handleCancel}
      />
    </VerificationContext.Provider>
  );
}

export function useVerification() {
  const context = useContext(VerificationContext);
  if (!context) {
    throw new Error(
      "useVerification must be used within VerificationProvider"
    );
  }
  return context;
}