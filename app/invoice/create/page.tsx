"use client";

import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import Link from "next/link";
import { useSearchParams, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { type FileRejection, useDropzone } from "react-dropzone";
import { motion, AnimatePresence } from "framer-motion";
import { useQueryClient } from "@tanstack/react-query";
import {
  FileText,
  CheckCircle2,
  ArrowRight,
  ArrowLeft,
  AlertCircle,
  WifiOff,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { queryKeys } from "@/lib/queryKeys";
import { Button } from "@/components/ui/button";
import { Input, Textarea, NumberInput, DatePicker, FileInput, Select } from "@/components/ui";
import { GlassCard } from "@/components/ui/card";
import { useWallet } from "@/hooks/useWallet";
import { useVerifiedAction } from "@/hooks/useVerifiedAction";
import { useWalletStore } from "@/store";
import { useTransaction } from "@/hooks/useTransaction";
import { useTxSimulation } from "@/hooks/useTxSimulation";
import { TxSimulationPreview } from "@/components/invoice/TxSimulationPreview";
import { useUIStore, useInvoiceStore } from "@/store";
import { prepareCreateInvoice, fetchInvoiceById, extractMintedTokenId } from "@/services/invoiceService";
import { waitForTransaction } from "@/lib/stellar/client";
import {
  buildLocalizedInvoiceSchemas,
  INVOICE_DETAILS_STEP_FIELDS,
  FINANCING_TERMS_STEP_FIELDS,
  type CreateInvoiceSchema,
} from "@/lib/validations/invoice";
import { isValidPdfMagicBytes, PdfValidationAbortedError } from "@/lib/pdfValidation";
import { PdfValidationProgress } from "@/components/invoice/PdfValidationProgress";
import { createLocalizedErrorMap } from "@/lib/validations/locales";
import { useLocale } from "@/i18n/LocaleProvider";
import { cn, isValidStellarAddress } from "@/lib/utils";
import { safeStellarTxUrl } from "@/lib/security";
import { ErrorBoundary } from "@/components/ui/error-boundary";
import { usePinataHealth } from "@/hooks/usePinataHealth";
import { MAX_INVOICE_PDF_BYTES } from "@/lib/validations/upload";
import ShareInvoiceButton from "@/components/invoice/ShareInvoiceButton";
import { useFeatureFlag } from "@/lib/featureFlags";
import { useWalletKycStatus } from "@/store/walletStore";
import { KybGateScreen } from "@/components/invoice/KybGateScreen";

const TODAY = new Date().toISOString().split("T")[0];

/** sessionStorage key for wizard step persistence (Issue #XXX). */
const WIZARD_STEP_KEY = "kora-invoice-create-step";

export default function CreateInvoicePage() {
  const t = useTranslations("createInvoice");
  const tMarketplace = useTranslations("marketplace");
  const tCommon = useTranslations("common");
  const searchParams = useSearchParams();
  const router = useRouter();

  const STEPS = [t("steps.details"), t("steps.terms"), t("steps.review")];

  const JURISDICTION_OPTIONS = [
    { value: "KE", label: tMarketplace("jurisdictionLabels.KE") },
    { value: "NG", label: tMarketplace("jurisdictionLabels.NG") },
    { value: "GH", label: tMarketplace("jurisdictionLabels.GH") },
    { value: "ZA", label: tMarketplace("jurisdictionLabels.ZA") },
    { value: "US", label: tMarketplace("jurisdictionLabels.US") },
    { value: "EU", label: tMarketplace("jurisdictionLabels.EU") },
    { value: "UK", label: tMarketplace("jurisdictionLabels.UK") },
    { value: "OTHER", label: tMarketplace("jurisdictionLabels.OTHER") },
  ];

  const CATEGORY_OPTIONS = [
    { value: "technology", label: tMarketplace("categoryLabels.technology") },
    { value: "agriculture", label: tMarketplace("categoryLabels.agriculture") },
    { value: "healthcare", label: tMarketplace("categoryLabels.healthcare") },
    { value: "construction", label: tMarketplace("categoryLabels.construction") },
    { value: "energy", label: tMarketplace("categoryLabels.energy") },
    { value: "logistics", label: tMarketplace("categoryLabels.logistics") },
    { value: "manufacturing", label: tMarketplace("categoryLabels.manufacturing") },
    { value: "retail", label: tMarketplace("categoryLabels.retail") },
    { value: "finance", label: tMarketplace("categoryLabels.finance") },
    { value: "other", label: tMarketplace("categoryLabels.other") },
  ];

  const PRIVACY_OPTIONS = [
    { value: "full", label: t("privacy.full") },
    { value: "partial", label: t("privacy.partial") },
    { value: "anonymized", label: t("privacy.anonymized") },
  ];

  const [step, setStep] = useState(0);
  // ── Step persistence (Issue #XXX): restore from ?step= query param or
  // sessionStorage on mount. Actual validation happens after isDraftResolved.
  const [stepRestoredFromStorage, setStepRestoredFromStorage] = useState(false);

  const [file, setFile] = useState<File | null>(null);
  const [submitted, setSubmitted] = useState(false);
  // ── KYB gate state (Issue #489) ───────────────────────────────────────────
  const [showKybGate, setShowKybGate] = useState(false);
  const kybGateEnabled = useFeatureFlag("kyb-mint-gate");
  const kycStatus = useWalletKycStatus();
  // ─────────────────────────────────────────────────────────────────────────
  const { isConnected, address } = useWallet();
  const { setWalletModalOpen } = useUIStore();
  const { createDraft, setCreateDraft, clearCreateDraft, restoreInvoiceDraft } =
    useInvoiceStore();
  const { execute, status: txStatus, error: txError, reset: resetTxState } = useTransaction();
  const { simulationDialogProps, onSimulationPreview } = useTxSimulation();

  // ── i18n: rebuild Zod schemas whenever the active locale changes ──────────
  const locale = useLocale();
  const {
    invoiceDetailsStepSchema,
    financingTermsSchema,
    createInvoiceSchema,
  } = useMemo(() => buildLocalizedInvoiceSchemas(locale), [locale]);
  const localizedErrorMap = useMemo(() => createLocalizedErrorMap(locale), [locale]);

  const [fileError, setFileError] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadStage, setUploadStage] = useState<"ipfs" | "chain" | "done">("ipfs");
  const [isUploading, setIsUploading] = useState(false);
  // AbortController for PDF validation upload — lets the user cancel mid-flight (Issue #1206).
  const uploadAbortRef = useRef<AbortController | null>(null);
  const [isValidatingPdf, setIsValidatingPdf] = useState(false);
  const [validationProgress, setValidationProgress] = useState(0);
  const validationAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      validationAbortRef.current?.abort();
      validationAbortRef.current = null;
    };
  }, []);
  const queryClient = useQueryClient();
  const [mintedInfo, setMintedInfo] = useState<{
    tokenId?: string;
    txHash: string;
    metadataCid: string;
  } | null>(null);
  const [isIndexed, setIsIndexed] = useState<boolean | null>(null);

  useEffect(() => {
    if (!mintedInfo?.tokenId) return;
    let active = true;
    async function checkIndex() {
      try {
        const inv = await fetchInvoiceById(mintedInfo!.tokenId!);
        if (active) {
          setIsIndexed(Boolean(inv));
        }
      } catch {
        if (active) {
          setIsIndexed(false);
        }
      }
    }
    checkIndex();
    return () => {
      active = false;
    };
  }, [mintedInfo?.tokenId]);

  // Pinata health — checked when the user reaches the Upload step.
  // Auto-retries with exponential backoff so the wizard self-heals on recovery.
  const {
    isChecking: pinataChecking,
    status: pinataStatus,
    recheck: recheckPinata,
    retryCount: pinataRetryCount,
  } = usePinataHealth();

  const {
    register,
    handleSubmit,
    watch,
    trigger,
    reset,
    setValue,
    formState: { errors },
  } = useForm<CreateInvoiceSchema>({
    resolver: zodResolver(createInvoiceSchema, { errorMap: localizedErrorMap }),
    mode: "onBlur",
    reValidateMode: "onChange",
    defaultValues: {
      currency: "USDC",
      issueDate: TODAY,
      jurisdiction: "KE",
      category: "technology",
      debtorPrivacy: "full",
      ...createDraft,
    },
  });

  // ── Draft recovery (Issue #655) ───────────────────────────────────────────
  // Check once on mount whether a non-empty draft exists. If so, show a banner.
  // We block the watch autosave listener until the user resolves the banner so
  // that form default values never silently overwrite the persisted draft.
  const [isDraftResolved, setIsDraftResolved] = useState(false);
  const [showDraftBanner, setShowDraftBanner] = useState(false);
  const [draftStoreReady, setDraftStoreReady] = useState(false);

  useEffect(() => {
    restoreInvoiceDraft?.();
    setDraftStoreReady(true);
    // Restore once on mount; the store method is stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isDraftNonEmpty = useMemo(() => {
    if (!createDraft) return false;
    const SENTINEL_KEYS: (keyof typeof createDraft)[] = [
      "invoiceNumber",
      "debtorName",
      "debtorAddress",
      "amount",
      "dueDate",
      "discountRate",
      "minInvestment",
      "listingExpiryDate",
    ];
    return SENTINEL_KEYS.some((k) => {
      const v = createDraft[k];
      return v !== undefined && v !== null && v !== "" && v !== 0;
    });
  }, [createDraft]);

  useEffect(() => {
    if (!draftStoreReady) return;
    if (isDraftNonEmpty) {
      setShowDraftBanner(true);
    } else {
      setIsDraftResolved(true);
    }
  }, [draftStoreReady, isDraftNonEmpty]);
  // ─────────────────────────────────────────────────────────────────────────

  useEffect(() => {
    if (!isDraftResolved) return;
    const subscription = watch((values) => {
      setCreateDraft(values as Partial<CreateInvoiceSchema>);
    });
    return () => subscription.unsubscribe();
  }, [watch, setCreateDraft, isDraftResolved]);

  // ── Step persistence: restore persisted step once draft is resolved ───────
  // Priority: ?step= query param > sessionStorage > default (0).
  // We validate the restored step against form completeness so the user can't
  // skip ahead to a step their partial form doesn't satisfy.
  useEffect(() => {
    if (!isDraftResolved || stepRestoredFromStorage) return;

    const formSnapshot = watch();
    const { invoiceDetailsStepSchema: dts, financingTermsSchema: fts } = {
      invoiceDetailsStepSchema,
      financingTermsSchema,
    };

    const step0OK = dts.safeParse(formSnapshot).success;
    const step1OK = fts.safeParse(formSnapshot).success;

    // Max step the form data can actually support
    const maxAllowedStep = step1OK ? 2 : step0OK ? 1 : 0;

    // 1. ?step= query param takes precedence (support-link sharing)
    const qpStep = searchParams.get("step");
    if (qpStep !== null) {
      const parsed = parseInt(qpStep, 10);
      if (!isNaN(parsed) && parsed >= 0 && parsed <= 2) {
        setStep(Math.min(parsed, maxAllowedStep));
        setStepRestoredFromStorage(true);
        return;
      }
    }

    // 2. sessionStorage fallback
    try {
      const stored = sessionStorage.getItem(WIZARD_STEP_KEY);
      if (stored !== null) {
        const parsed = parseInt(stored, 10);
        if (!isNaN(parsed) && parsed >= 0 && parsed <= 2) {
          setStep(Math.min(parsed, maxAllowedStep));
        }
      }
    } catch {
      // sessionStorage unavailable (private mode, etc.) — silently ignore
    }

    setStepRestoredFromStorage(true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDraftResolved]);

  // ── Step persistence: write step to sessionStorage on change ─────────────
  useEffect(() => {
    if (!stepRestoredFromStorage) return;
    try {
      sessionStorage.setItem(WIZARD_STEP_KEY, String(step));
    } catch {
      // ignore
    }
    // Sync ?step= query param for shareable support links
    const params = new URLSearchParams(searchParams.toString());
    if (step === 0) {
      params.delete("step");
    } else {
      params.set("step", String(step));
    }
    const newSearch = params.toString();
    const currentSearch = searchParams.toString();
    if (newSearch !== currentSearch) {
      router.replace(`?${newSearch}`, { scroll: false });
    }
  }, [step, stepRestoredFromStorage, searchParams, router]);
  // ─────────────────────────────────────────────────────────────────────────

  const formValues = watch();
  const step0Valid = useMemo(
    () => invoiceDetailsStepSchema.safeParse(formValues).success,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [formValues, invoiceDetailsStepSchema]
  );
  const step1Valid = useMemo(
    () => financingTermsSchema.safeParse(formValues).success,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [formValues, financingTermsSchema]
  );

  const dueDate = watch("dueDate");
  const maxExpiryDate = useMemo(() => {
    if (!dueDate) return undefined;
    const d = new Date(dueDate);
    d.setDate(d.getDate() - 1);
    return d.toISOString().split("T")[0];
  }, [dueDate]);

  const amountVal = Number(watch("amount")) || 0;
  const discountRateVal = Number(watch("discountRate")) || 0;
  const minInvestmentVal = Number(watch("minInvestment")) || 0;
  const listingExpiryVal = watch("listingExpiryDate") || "";
  const dueDateVal = watch("dueDate") || "";

  const financingAmount = useMemo(() => {
    if (!amountVal) return 0;
    return amountVal * (1 - discountRateVal / 100);
  }, [amountVal, discountRateVal]);

  const investorYield = useMemo(() => {
    if (!amountVal) return 0;
    return amountVal - financingAmount;
  }, [amountVal, financingAmount]);

  const daysToMaturity = useMemo(() => {
    if (!listingExpiryVal || !dueDateVal) return 0;
    const expiry = new Date(listingExpiryVal);
    const due = new Date(dueDateVal);
    expiry.setHours(0, 0, 0, 0);
    due.setHours(0, 0, 0, 0);
    const diff = due.getTime() - expiry.getTime();
    return diff > 0 ? Math.ceil(diff / (1000 * 60 * 60 * 24)) : 0;
  }, [listingExpiryVal, dueDateVal]);

  const effectiveAPR = useMemo(() => {
    if (daysToMaturity <= 0 || discountRateVal <= 0) return 0;
    const d = discountRateVal / 100;
    if (d >= 1) return 0;
    return (d / (1 - d)) * (365 / daysToMaturity) * 100;
  }, [discountRateVal, daysToMaturity]);

  const onDrop = useCallback(async (acceptedFiles: File[], fileRejections: FileRejection[]) => {
    setFileError(null);
    if (acceptedFiles[0]) {
      const isValid = await isValidPdfMagicBytes(acceptedFiles[0]);
      if (!isValid) {
        setFileError(t("upload.errors.invalidMagicBytes"));
        setFile(null);
        return;
      }
      setFile(acceptedFiles[0]);
    }
    if (fileRejections[0]) {
      const error = fileRejections[0].errors[0];
      if (error.code === "file-too-large") {
        setFileError(t("upload.errors.tooLarge"));
      } else if (error.code === "file-invalid-type") {
        setFileError(t("upload.errors.invalidType"));
      } else {
        setFileError(error.message);
      }
      setFile(null);
    }
  }, [t]);

  const { getRootProps, getInputProps, isDragActive, isDragAccept, isDragReject } = useDropzone({
    onDrop,
    accept: { "application/pdf": [".pdf"] },
    maxFiles: 1,
    maxSize: MAX_INVOICE_PDF_BYTES,
  });

  const cancelPdfValidation = useCallback(() => {
    validationAbortRef.current?.abort();
    validationAbortRef.current = null;
    setIsValidatingPdf(false);
    setValidationProgress(0);
  }, []);

  const nextStep = async () => {
    const fieldsPerStep: (keyof CreateInvoiceSchema)[][] = [
      [...INVOICE_DETAILS_STEP_FIELDS],
      [...FINANCING_TERMS_STEP_FIELDS],
      [],
    ];
    const valid = await trigger(fieldsPerStep[step]);
    if (!valid) return;

    // ── KYB Gate: intercept step 1 → step 2 (Issue #489) ─────────────────
    // When the feature flag is on and the user is not yet KYB-verified,
    // show the gate screen instead of advancing to the Upload & Review step.
    if (kybGateEnabled && step === 1 && kycStatus !== "verified") {
      setShowKybGate(true);
      return;
    }
    // ─────────────────────────────────────────────────────────────────────

    setStep((s) => Math.min(s + 1, STEPS.length - 1));
  };

  const goBack = () => {
    setStep((s) => {
      const prev = Math.max(s - 1, 0);
      if (prev === 0) {
        reset({
          currency: "USDC",
          issueDate: TODAY,
          jurisdiction: "KE",
          category: "technology",
          ...createDraft,
        });
      }
      return prev;
    });
  };

  const { executeProtectedAction } = useVerifiedAction();

  // ── Draft recovery handlers (Issue #655) ────────────────────────────
  const handleResumeDraft = () => {
    const draftValues = {
      currency: "USDC" as const,
      issueDate: TODAY,
      jurisdiction: "KE" as const,
      category: "technology" as const,
      debtorPrivacy: "full" as const,
      ...createDraft,
    };
    reset(draftValues);

    // Determine which step the user was on by running Zod schemas:
    // - If financing terms are valid, jump to step 2 (Upload & Review)
    // - If invoice details are valid, jump to step 1 (Financing Terms)
    // - Otherwise stay on step 0 (Invoice Details)
    const { financingTermsSchema: fts, invoiceDetailsStepSchema: dts } =
      { financingTermsSchema, invoiceDetailsStepSchema };
    if (fts.safeParse(draftValues).success) {
      setStep(2);
    } else if (dts.safeParse(draftValues).success) {
      setStep(1);
    } else {
      setStep(0);
    }

    setShowDraftBanner(false);
    setIsDraftResolved(true);
  };

  const handleDiscardDraft = () => {
    clearCreateDraft();
    try { sessionStorage.removeItem(WIZARD_STEP_KEY); } catch { /* ignore */ }
    setShowDraftBanner(false);
    setIsDraftResolved(true);
  };
  // ─────────────────────────────────────────────────────────────────────────

  const onSubmit = async (data: CreateInvoiceSchema) => {
    if (!isConnected) {
      setWalletModalOpen(true);
      return;
    }
    if (!file) {
      setFileError(t("upload.errors.required"));
      return;
    }

    const controller = new AbortController();
    validationAbortRef.current?.abort();
    validationAbortRef.current = controller;
    setIsValidatingPdf(true);
    setValidationProgress(0);

    let isValidPdf = false;
    try {
      isValidPdf = await isValidPdfMagicBytes(file, {
        signal: controller.signal,
        onProgress: (percent) => {
          if (!controller.signal.aborted) {
            setValidationProgress(percent);
          }
        },
      });
    } catch (error) {
      if (error instanceof PdfValidationAbortedError || controller.signal.aborted) {
        if (validationAbortRef.current === controller) {
          validationAbortRef.current = null;
          setIsValidatingPdf(false);
          setValidationProgress(0);
        }
        return;
      }
      isValidPdf = false;
    }

    if (validationAbortRef.current === controller) {
      validationAbortRef.current = null;
      setIsValidatingPdf(false);
      setValidationProgress(0);
    }
    if (controller.signal.aborted) return;

    if (!isValidPdf) {
      setFileError(t("upload.errors.invalidMagicBytes"));
      return;
    }

    setFileError(null);
    setIsUploading(true);
    setUploadProgress(0);
    setUploadStage("ipfs");

    // Create a fresh AbortController for this upload session (Issue #1206).
    const abortController = new AbortController();
    uploadAbortRef.current = abortController;

    let tempMetadataCid = "";
    let preSubmitTokenId: string | undefined = undefined;

    await execute(
      async () => {
        const result = await prepareCreateInvoice(
          { ...data, document: file, description: "" },
          address!,
          (progress) => {
            setUploadProgress(progress);
            // progress 0–75 = IPFS stages (doc upload + metadata pin)
            // progress 76–100 = on-chain stages (XDR build + submit)
            if (progress < 76) {
              setUploadStage("ipfs");
            } else {
              setUploadStage("chain");
            }
          }
        );

        tempMetadataCid = result.metadataCid;
        preSubmitTokenId = result.simulatedTokenId ?? result.tokenId;
        setIsUploading(false);
        return result.unsignedXdr;
      },
      {
        successMessage: "Invoice minted on Soroban!",
        onSimulationPreview,
        onSuccess: async (hash, txResult) => {
          setUploadStage("done");

          // Parse token ID from submitted transaction via stellar client helpers
          let parsedTokenId: string | null = extractMintedTokenId(txResult);

          if (!parsedTokenId && hash && !hash.startsWith("mock_") && !txResult?.mock) {
            try {
              const confirmedTx = await waitForTransaction(hash, 5, 1000);
              parsedTokenId = extractMintedTokenId(confirmedTx);
            } catch {
              // Best-effort confirmation check
            }
          }

          // Use pre-submit simulation token ID as fallback (especially in mock mode)
          const finalTokenId = parsedTokenId ?? preSubmitTokenId ?? undefined;

          setMintedInfo({
            tokenId: finalTokenId,
            txHash: hash,
            metadataCid: tempMetadataCid,
          });
          // Invalidate marketplace infinite-scroll cache so the new invoice
          // appears immediately when the user navigates to /marketplace.
          queryClient.invalidateQueries({ queryKey: ["invoices", "infinite"] });
          queryClient.invalidateQueries({ queryKey: queryKeys.invoices.all });
          clearCreateDraft();
          // Clear persisted step on successful mint
          try { sessionStorage.removeItem(WIZARD_STEP_KEY); } catch { /* ignore */ }
          setSubmitted(true);
        },
      }
    );

    if (txError) {
      // Check if error message indicates a virus scan rejection
      if (txError.includes("File rejected by security scan") || txError.includes("Virus scan failed")) {
        setFileError(txError);
      } else {
        setFileError(txError);
      }
      setIsUploading(false);
    }
    // Clear the abort controller reference once the upload finishes.
    uploadAbortRef.current = null;
  };

  /** Cancel an in-progress PDF validation upload (Issue #1206). */
  const handleCancelUpload = () => {
    uploadAbortRef.current?.abort();
    uploadAbortRef.current = null;
    setIsUploading(false);
    setUploadProgress(0);
    setUploadStage("ipfs");
    setFileError(t("upload.errors.cancelled"));
  };

  if (submitted && mintedInfo) {
    return (
      <div className="dark flex min-h-screen items-center justify-center bg-zinc-950 px-4 py-10 text-zinc-100">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ type: "spring", stiffness: 100, damping: 15 }}
          className="relative w-full max-w-lg overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950/40 p-8 text-center backdrop-blur-md"
        >
          <div className="absolute -right-24 -top-24 h-48 w-48 rounded-full bg-emerald-500/10 blur-3xl" />
          <div className="absolute -bottom-24 -left-24 h-48 w-48 rounded-full bg-kora-500/5 blur-3xl" />

          <motion.div
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            transition={{ delay: 0.2, type: "spring", stiffness: 120 }}
            className="mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-400"
          >
            <CheckCircle2 className="h-10 w-10" />
          </motion.div>

          <h2 className="text-3xl font-extrabold tracking-tight text-zinc-100">{t("success.title")}</h2>
          <p className="mt-3 text-sm text-zinc-400">
            {t("success.subtitle")}
          </p>

          <div className="mt-8 space-y-4 rounded-xl border border-zinc-800/85 bg-zinc-900/40 p-5 text-left text-sm backdrop-blur-sm">
            {mintedInfo.tokenId ? (
              <div className="flex justify-between items-center border-b border-zinc-800/60 pb-3">
                <span className="text-xs text-zinc-400 font-semibold uppercase tracking-wider">{t("success.tokenId")}</span>
                <div className="flex items-center gap-2">
                  <span className="font-mono font-bold text-zinc-200 text-base bg-zinc-800/60 px-2 py-0.5 rounded border border-zinc-700/50">
                    {t("success.tokenIdFormatted", { id: mintedInfo.tokenId })}
                  </span>
                  {isIndexed === false && (
                    <span
                      className="inline-flex items-center gap-1 rounded bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-400 border border-amber-500/20"
                      title={t("success.indexerLag")}
                    >
                      {t("success.syncingBadge")}
                    </span>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex justify-between items-center border-b border-zinc-800/60 pb-3">
                <span className="text-xs text-zinc-400 font-semibold uppercase tracking-wider">{t("success.tokenId")}</span>
                <span className="text-xs text-amber-400/90 bg-amber-500/10 border border-amber-500/20 px-2 py-0.5 rounded font-medium">
                  {t("success.tokenPending")}
                </span>
              </div>
            )}

            <div className="flex justify-between items-start pt-1">
              <div className="space-y-1 w-full">
                <span className="text-xs text-zinc-400 font-semibold uppercase tracking-wider block">{t("success.txHash")}</span>
                <span className="font-mono text-xs text-zinc-400 break-all select-all pr-4 block">
                  {mintedInfo.txHash}
                </span>
              </div>
            </div>

            <div className="border-t border-zinc-800/60 pt-3 flex justify-between items-center">
              <span className="text-xs text-zinc-400 font-semibold uppercase tracking-wider">{t("success.ipfsCid")}</span>
              <span className="font-mono text-xs text-kora-400 break-all bg-kora-500/5 border border-kora-500/10 px-2 py-0.5 rounded select-all max-w-[200px] truncate">
                {mintedInfo.metadataCid}
              </span>
            </div>
          </div>

          {mintedInfo.tokenId && (
            <div className="mt-8 rounded-xl border border-kora-500/20 bg-kora-500/5 p-5 text-left">
              <p className="text-sm font-semibold text-zinc-100" data-testid="post-mint-share-cta">
                Share your invoice
              </p>
              <p className="mt-1 text-xs text-zinc-400">
                Send a deep link with the on-chain token ID so funders open the correct listing.
              </p>
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <ShareInvoiceButton
                  id={mintedInfo.tokenId}
                  tokenId={mintedInfo.tokenId}
                  invoiceTitle={`Invoice #${mintedInfo.tokenId}`}
                  summary="Newly minted invoice on Kora — ready for funding."
                  variant="default"
                  size="default"
                />
              </div>
            </div>
          )}

          <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:justify-center">
            <a
              href={safeStellarTxUrl(mintedInfo.txHash)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-medium border border-zinc-800 hover:border-zinc-700 bg-zinc-900/60 hover:bg-zinc-900 text-zinc-300 rounded-lg transition-colors cursor-pointer"
            >
              {t("success.verifyStellar")}
              <ArrowRight className="h-3.5 w-3.5" />
            </a>

            <Link href={mintedInfo.tokenId ? `/marketplace/${mintedInfo.tokenId}` : "/marketplace"}>
              <Button className="w-full sm:w-auto bg-gradient-to-r from-kora-500 to-kora-600 hover:from-kora-600 hover:to-kora-700 text-white shadow-lg shadow-kora-500/15">
                {t("success.viewMarketplace")}
              </Button>
            </Link>
          </div>
        </motion.div>
      </div>
    );
  }

  return (
    <>
      <ErrorBoundary>
        <div className="dark min-h-screen bg-zinc-950 text-zinc-100">
        <div className="mx-auto max-w-2xl px-4 py-10 sm:px-6">
          <div className="mb-8">
            <h1 className="text-2xl font-bold text-zinc-100">{t("title")}</h1>
            <p className="mt-1 text-sm text-zinc-400">
              {t("subtitle")}
            </p>
          </div>

          {/* ── Draft recovery banner (Issue #655) ─────────────────────── */}
          <AnimatePresence>
            {showDraftBanner && (
              <motion.div
                key="draft-recovery-banner"
                initial={{ opacity: 0, y: -12, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -8, scale: 0.98 }}
                transition={{ duration: 0.2, ease: "easeOut" }}
                role="alert"
                data-testid="draft-recovery-banner"
                className="mb-6 flex flex-col gap-3 rounded-xl border border-kora-500/30 bg-kora-500/8 px-4 py-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-start gap-3">
                  <RotateCcw
                    className="mt-0.5 h-4 w-4 shrink-0 text-kora-400"
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-zinc-100">
                      {t("draftRecovery.title")}
                    </p>
                    <p className="mt-0.5 text-xs text-zinc-400">
                      {t("draftRecovery.description")}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 gap-2 pl-7 sm:pl-0">
                  <button
                    id="draft-recovery-discard"
                    type="button"
                    onClick={handleDiscardDraft}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-transparent px-3 py-1.5 text-xs font-medium text-zinc-400 transition-colors hover:border-zinc-600 hover:text-zinc-200"
                    aria-label={t("draftRecovery.discard")}
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                    {t("draftRecovery.discard")}
                  </button>
                  <button
                    id="draft-recovery-resume"
                    type="button"
                    onClick={handleResumeDraft}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-kora-500 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-kora-600"
                    aria-label={t("draftRecovery.resume")}
                  >
                    <RotateCcw className="h-3 w-3" aria-hidden="true" />
                    {t("draftRecovery.resume")}
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Step indicator */}
          <div className="mb-8 flex items-center gap-2">
            {STEPS.map((label, i) => (
              <div key={label} className="flex items-center gap-2">
                  <div
                    className={cn(
                      "flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold transition-colors",
                      i < step
                        ? "bg-kora-500 text-white"
                        : i === step
                          ? "border-kora-500 text-kora-400 border-2"
                          : "border border-zinc-700 text-zinc-400"
                    )}
                  >
                    {i < step ? <CheckCircle2 className="h-4 w-4" /> : i + 1}
                  </div>
                  <span
                    className={cn(
                      "hidden text-xs sm:block",
                      i === step ? "text-zinc-300" : "text-zinc-400"
                    )}
                  >
                    {label}
                  </span>
                  {i < STEPS.length - 1 && <div className="h-px w-8 bg-zinc-800" />}
                </div>
              ))}
            </div>

        <form onSubmit={handleSubmit(onSubmit)}>
        <AnimatePresence mode="wait">
          {/* ── KYB Gate Screen (Issue #489) ────────────────────────────── */}
          {showKybGate && (
            <KybGateScreen
              onVerified={() => {
                setShowKybGate(false);
                setStep(2);
              }}
              onBack={() => setShowKybGate(false)}
            />
          )}

          {/* ── Step 0: Invoice Details ─────────────────────────────────── */}
          {!showKybGate && step === 0 && (
            <motion.div
              key="step0"
              data-visual-anchor="invoice-details"
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -20 }}
              className="space-y-4"
            >
              <GlassCard className="space-y-4 p-6">
                <input type="hidden" {...register("currency")} value="USDC" />
                <input type="hidden" {...register("issueDate")} />
                <Input
                  label={t("fields.invoiceNumber")}
                  placeholder={t("fields.invoiceNumberPlaceholder")}
                  aria-required="true"
                  error={errors.invoiceNumber?.message}
                  {...register("invoiceNumber")}
                />
                <Input
                  label={t("fields.debtorName")}
                  placeholder={t("fields.debtorNamePlaceholder")}
                  aria-required="true"
                  error={errors.debtorName?.message}
                  {...register("debtorName")}
                />
                <div>
                  <Input
                    label={t("fields.debtorAddress")}
                    placeholder={t("fields.debtorAddressPlaceholder")}
                    aria-required="true"
                    error={errors.debtorAddress?.message}
                    list="address-book-list"
                    {...register("debtorAddress")}
                  />
                  <datalist id="address-book-list">
                    {useWalletStore.getState().addressBook.map((e) => (
                      <option key={e.id} value={e.address}>{e.label || e.address}</option>
                    ))}
                  </datalist>
                  <div className="mt-2 flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const val = (document.querySelector('input[name="debtorAddress"]') as HTMLInputElement)?.value;
                        if (!val) return alert(t("fields.addressBook.noAddress"));
                        if (!isValidStellarAddress(val)) return alert(t("fields.addressBook.invalidAddress"));
                        useWalletStore.getState().addAddressBookEntry(val, "");
                        alert(t("fields.addressBook.saved"));
                      }}
                      className="rounded-lg px-3 py-1 text-sm"
                    >
                      {t("fields.addToAddressBook")}
                    </button>
                  </div>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <NumberInput
                    label={t("fields.invoiceAmount")}
                    placeholder="50000"
                    hint={t("fields.invoiceAmountHint")}
                    aria-required="true"
                    error={errors.amount?.message}
                    success={!!watch("amount") && !errors.amount}
                    {...register("amount")}
                  />
                  <DatePicker
                    label={t("fields.dueDate")}
                    aria-required="true"
                    error={errors.dueDate?.message}
                    success={!!watch("dueDate") && !errors.dueDate}
                    min={TODAY}
                    {...register("dueDate")}
                  />
                </div>
                <Textarea
                  label={t("fields.description")}
                  placeholder={t("fields.descriptionPlaceholder")}
                  maxLength={200}
                  showCharacterCount={true}
                  error={errors.description?.message}
                  success={!!watch("description") && !errors.description}
                  {...register("description")}
                />
                <div className="grid gap-4 sm:grid-cols-2">
                  <Select
                    label={t("fields.jurisdiction")}
                    options={JURISDICTION_OPTIONS}
                    aria-required="true"
                    error={errors.jurisdiction?.message}
                    {...register("jurisdiction")}
                  />
                  <Select
                    label={t("fields.category")}
                    options={CATEGORY_OPTIONS}
                    aria-required="true"
                    error={errors.category?.message}
                    {...register("category")}
                  />
                </div>

                <Select
                  label={t("fields.debtorPrivacy")}
                  options={PRIVACY_OPTIONS}
                  aria-required="true"
                  error={errors.debtorPrivacy?.message}
                  {...register("debtorPrivacy")}
                />

                <div className="rounded-2xl border border-zinc-800/70 bg-zinc-950/70 p-5 shadow-inner shadow-zinc-950/20">
                  <div className="flex items-center justify-between border-b border-zinc-800/60 pb-3">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
                        {t("preview.title")}
                      </p>
                      <p className="text-xs text-zinc-400">{t("preview.subtitle")}</p>
                    </div>
                    <span className="rounded-full border border-zinc-800 bg-zinc-900 px-2 py-1 text-[11px] uppercase tracking-[0.16em] text-zinc-400">
                      {t("preview.step")}
                    </span>
                  </div>

                  <div className="grid gap-3 pt-4 sm:grid-cols-2">
                    <div className="rounded-lg border border-zinc-800/60 bg-zinc-900/50 p-4">
                      <p className="text-[11px] uppercase tracking-[0.18em] text-zinc-400">{t("preview.invoice")}</p>
                      <p className="mt-2 text-base font-semibold text-zinc-100">
                        {watch("invoiceNumber") || t("preview.invoicePlaceholder")}
                      </p>
                      <p className="text-sm text-zinc-400 mt-1">
                        {watch("description") || t("preview.descriptionPlaceholder")}
                      </p>
                    </div>
                    <div className="rounded-lg border border-zinc-800/60 bg-zinc-900/50 p-4">
                      <p className="text-[11px] uppercase tracking-[0.18em] text-zinc-400">{t("preview.debtor")}</p>
                      <p className="mt-2 text-base font-semibold text-zinc-100">
                        {watch("debtorName") || t("preview.debtorPlaceholder")}
                      </p>
                      <p className="text-sm text-zinc-400 mt-1">
                        {watch("debtorAddress") || t("preview.debtorAddressPlaceholder")}
                      </p>
                    </div>
                  </div>

                  <div className="mt-4 grid gap-3 sm:grid-cols-3">
                    <div className="rounded-lg border border-zinc-800/60 bg-zinc-900/50 p-4">
                      <span className="text-[11px] uppercase tracking-[0.18em] text-zinc-400">{t("preview.amount")}</span>
                      <p className="mt-2 text-lg font-semibold text-zinc-100">
                        ${amountVal.toLocaleString()} {watch("currency")}
                      </p>
                    </div>
                    <div className="rounded-lg border border-zinc-800/60 bg-zinc-900/50 p-4">
                      <span className="text-[11px] uppercase tracking-[0.18em] text-zinc-400">{t("preview.dueDate")}</span>
                      <p className="mt-2 text-lg font-semibold text-zinc-100">
                        {watch("dueDate") || t("preview.selectDueDate")}
                      </p>
                    </div>
                    <div className="rounded-lg border border-zinc-800/60 bg-zinc-900/50 p-4">
                      <span className="text-[11px] uppercase tracking-[0.18em] text-zinc-400">{t("preview.jurisdiction")}</span>
                      <p className="mt-2 text-lg font-semibold text-zinc-100">
                        {JURISDICTION_OPTIONS.find((option) => option.value === watch("jurisdiction"))?.label || t("preview.select")}
                      </p>
                    </div>
                  </div>
                </div>
              </GlassCard>
            </motion.div>
          )}

          {/* ── Step 1: Financing Terms ─────────────────────────────────── */}
          {!showKybGate && step === 1 && (
            <motion.div
              key="step1"
              data-visual-anchor="financing-terms"
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -20 }}
              className="space-y-4"
            >
              <GlassCard className="space-y-5 p-6">
                {/* Discount Rate Dual-Input Component */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <label className="text-sm font-semibold text-zinc-200" id="discount-rate-label">
                      {t("fields.discountRate")}
                    </label>
                    <div className="w-24">
                      <Input
                        id="discount-rate-input"
                        aria-labelledby="discount-rate-label"
                        aria-required="true"
                        type="number"
                        step="0.1"
                        min="0.5"
                        max="20"
                        error={errors.discountRate?.message}
                        {...register("discountRate", { valueAsNumber: true })}
                        onChange={(e) => {
                          const val = parseFloat(e.target.value);
                          setValue("discountRate", isNaN(val) ? 0.5 : val, {
                            shouldValidate: true,
                          });
                        }}
                        className="pr-7 text-right font-medium"
                        rightIcon={<span className="text-xs font-medium text-zinc-400">%</span>}
                      />
                    </div>
                  </div>
                  <div className="flex items-center gap-4 rounded-lg border border-zinc-800/40 bg-zinc-900/40 px-3 py-2">
                    <span className="font-mono text-xs text-zinc-400">0.5%</span>
                    <input
                      id="discount-rate-range"
                      type="range"
                      aria-labelledby="discount-rate-label"
                      min="0.5"
                      max="20"
                      step="0.1"
                      value={watch("discountRate") || 0.5}
                      onChange={(e) => {
                        const val = parseFloat(e.target.value);
                        setValue("discountRate", val, { shouldValidate: true });
                      }}
                      className={cn(
                        "accent-kora-500 h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-zinc-800 transition-all",
                        "[&::-webkit-slider-runnable-track]:h-1.5 [&::-webkit-slider-runnable-track]:rounded-lg [&::-webkit-slider-runnable-track]:bg-zinc-800/80",
                        "[&::-webkit-slider-thumb]:bg-kora-500 [&::-webkit-slider-thumb]:mt-[-5px] [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:transition-all [&::-webkit-slider-thumb]:hover:scale-125"
                      )}
                    />
                    <span className="font-mono text-xs text-zinc-400">20%</span>
                  </div>
                  <p className="text-xs leading-normal text-zinc-400">
                    {t("discountRateDesc")}
                  </p>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <NumberInput
                    label={t("fields.minInvestment")}
                    placeholder="1000"
                    hint={t("fields.minInvestmentHint")}
                    aria-required="true"
                    error={errors.minInvestment?.message}
                    success={!!watch("minInvestment") && !errors.minInvestment}
                    {...register("minInvestment")}
                  />

                  <DatePicker
                    label={t("fields.listingExpiry")}
                    min={TODAY}
                    max={maxExpiryDate}
                    placeholder="Select expiry date..."
                    hint={t("fields.listingExpiryHint")}
                    aria-required="true"
                    error={errors.listingExpiryDate?.message}
                    success={!!watch("listingExpiryDate") && !errors.listingExpiryDate}
                    {...register("listingExpiryDate")}
                  />
                </div>

                {/* Live Preview Panel */}
                <div className="relative mt-6 space-y-4 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950/40 p-5 backdrop-blur-md">
                  <div className="bg-kora-500/10 pointer-events-none absolute right-0 top-0 h-24 w-24 rounded-full blur-2xl" />

                  <div className="flex items-center justify-between border-b border-zinc-800/60 pb-3">
                    <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-widest text-zinc-400">
                      <span className="bg-kora-500 h-1.5 w-1.5 animate-pulse rounded-full" />
                      {t("financingPreview.title")}
                    </h3>
                    {daysToMaturity > 0 && (
                      <span className="rounded-full border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-[11px] font-medium text-zinc-400">
                        {t("financingPreview.daysToMaturity", { count: daysToMaturity })}
                      </span>
                    )}
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="rounded-lg border border-zinc-800/40 bg-zinc-900/60 p-3.5 transition-colors hover:border-zinc-800">
                      <span className="mb-1 block text-xs text-zinc-400">
                        {t("financingPreview.youReceive")}
                      </span>
                      <span className="text-lg font-bold text-zinc-100">
                        $
                        {financingAmount.toLocaleString(undefined, {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}{" "}
                        <span className="text-xs font-normal text-zinc-400">
                          {watch("currency")}
                        </span>
                      </span>
                    </div>

                    <div className="rounded-lg border border-zinc-800/40 bg-zinc-900/60 p-3.5 transition-colors hover:border-zinc-800">
                      <span className="mb-1 block text-xs text-zinc-400">
                        {t("financingPreview.investorPayout")}
                      </span>
                      <span className="text-lg font-bold text-zinc-100">
                        $
                        {amountVal.toLocaleString(undefined, {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}{" "}
                        <span className="text-xs font-normal text-zinc-400">
                          {watch("currency")}
                        </span>
                      </span>
                    </div>
                  </div>

                  {/* Visual Split Bar */}
                  {amountVal > 0 && (
                    <div className="space-y-1.5">
                      <div className="flex justify-between px-0.5 text-[11px] text-zinc-400">
                        <span>
                          {t("financingPreview.capitalSeek", { percent: ((financingAmount / amountVal) * 100).toFixed(0) })}
                        </span>
                        <span>{t("financingPreview.yieldCost", { percent: ((investorYield / amountVal) * 100).toFixed(0) })}</span>
                      </div>
                      <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-zinc-900">
                        <div
                          className="bg-kora-500 h-full transition-all duration-300 ease-out"
                          style={{ width: `${(financingAmount / amountVal) * 100}%` }}
                        />
                        <div
                          className="h-full bg-emerald-500 transition-all duration-300 ease-out"
                          style={{ width: `${(investorYield / amountVal) * 100}%` }}
                        />
                      </div>
                    </div>
                  )}

                  <div className="grid gap-4 pt-1 sm:grid-cols-2">
                    <div className="flex flex-col justify-between rounded-lg border border-zinc-800/40 bg-zinc-900/60 p-3.5 transition-colors hover:border-zinc-800">
                      <div>
                        <span className="mb-1 block text-xs text-zinc-400">
                          {t("financingPreview.netFinanceCost")}
                        </span>
                        <span className="text-base font-semibold text-emerald-400">
                          +$
                          {investorYield.toLocaleString(undefined, {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}{" "}
                          <span className="text-xs font-normal text-zinc-400">
                            ({discountRateVal}%)
                          </span>
                        </span>
                      </div>
                    </div>

                    <div className="bg-kora-500/5 border-kora-500/20 hover:border-kora-500/30 group relative flex flex-col justify-between overflow-hidden rounded-lg border p-3.5 transition-colors">
                      <div className="bg-kora-500/10 pointer-events-none absolute right-0 top-0 h-16 w-16 rounded-full blur-xl transition-transform duration-500 group-hover:scale-150" />
                      <div>
                        <span className="text-kora-300 mb-1 block text-xs">{t("financingPreview.effectiveApr")}</span>
                        <span className="text-kora-400 bg-clip-text text-xl font-extrabold">
                          {effectiveAPR > 0 ? `${effectiveAPR.toFixed(2)}%` : t("notAvailable")}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </GlassCard>
            </motion.div>
          )}

          {/* ── Step 2: Upload & Review ─────────────────────────────────── */}
          {!showKybGate && step === 2 && (
            <motion.div
              key="step2"
              data-visual-anchor="upload-review"
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -20 }}
              className="space-y-4"
            >
              {/* Pinata unavailability banner — surfaces degraded/unavailable
                  gateway state via usePinataHealth before the user drops a file. */}
              {!pinataChecking && pinataStatus === "unhealthy" && (
                <motion.div
                  initial={{ opacity: 0, y: -8 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-300"
                  role="alert"
                  data-testid="pinata-unavailable-banner"
                >
                  <WifiOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold">{t("upload.ipfsUnavailable.title")}</p>
                    <p className="mt-0.5 text-xs text-amber-400/80">
                      {t("upload.ipfsUnavailable.description")}
                    </p>
                    {pinataRetryCount > 0 && (
                      <p className="mt-1 text-[11px] text-amber-400/70" aria-live="polite">
                        {t("upload.ipfsUnavailable.retrying", { count: pinataRetryCount })}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={recheckPinata}
                    className="shrink-0 rounded-lg p-1 text-amber-400 transition-colors hover:bg-amber-500/20"
                    aria-label={t("upload.ipfsUnavailable.retryAriaLabel")}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                  </button>
                </motion.div>
              )}

              {pinataChecking && (
                <div className="flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900/60 px-4 py-3 text-xs text-zinc-400" aria-live="polite">
                  <span className="h-1.5 w-1.5 animate-ping rounded-full bg-zinc-400" aria-hidden="true" />
                  {t("upload.ipfsUnavailable.checking")}
                </div>
              )}

              <GlassCard className="space-y-4 p-6">
                <div>
                  <p className="mb-2 text-sm font-medium text-zinc-300">{t("upload.document")}</p>

                  {isUploading ? (
                    <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-8 text-center space-y-4">
                      <div className="flex items-center justify-between text-xs text-zinc-400 px-1">
                        <span className="flex items-center gap-1.5 font-medium text-kora-400">
                          <span className="h-1.5 w-1.5 animate-ping rounded-full bg-kora-500" />
                          {uploadStage === "ipfs"
                            ? t("upload.progress.uploading")
                            : t("upload.progress.building")}
                        </span>
                        <span className="font-mono font-semibold text-zinc-300">{uploadProgress}%</span>
                      </div>
                      {/* Stage indicators */}
                      <div className="flex items-center gap-3 text-xs">
                        <div className={cn(
                          "flex items-center gap-1.5 rounded-md border px-2 py-1 transition-colors",
                          uploadStage === "ipfs"
                            ? "border-kora-500/40 bg-kora-500/10 text-kora-400"
                            : "border-emerald-500/30 bg-emerald-500/5 text-emerald-400"
                        )}>
                          {uploadStage !== "ipfs" && <CheckCircle2 className="h-3 w-3" />}
                          IPFS Pin
                        </div>
                        <div className="h-px w-4 bg-zinc-700" />
                        <div className={cn(
                          "flex items-center gap-1.5 rounded-md border px-2 py-1 transition-colors",
                          uploadStage === "chain"
                            ? "border-kora-500/40 bg-kora-500/10 text-kora-400"
                            : uploadStage === "done"
                              ? "border-emerald-500/30 bg-emerald-500/5 text-emerald-400"
                              : "border-zinc-700 bg-zinc-900 text-zinc-400"
                        )}>
                          {uploadStage === "done" && <CheckCircle2 className="h-3 w-3" />}
                          On-chain Mint
                        </div>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-950">
                        <motion.div
                          className="bg-gradient-to-r from-kora-500 to-emerald-400 h-full rounded-full"
                          initial={{ width: "0%" }}
                          animate={{ width: `${uploadProgress}%` }}
                          transition={{ duration: 0.2 }}
                        />
                      </div>
                      <p className="text-xs text-zinc-400 leading-normal">
                        {uploadStage === "ipfs"
                          ? t("upload.progress.pinDescription")
                          : t("upload.progress.chainDescription")}
                      </p>
                      {/* Cancel upload button — only available during IPFS phase (Issue #1206) */}
                      {uploadStage === "ipfs" && (
                        <button
                          type="button"
                          onClick={handleCancelUpload}
                          className="mt-1 inline-flex items-center gap-1.5 self-center rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-400 transition-colors hover:border-zinc-600 hover:text-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                          aria-label={t("upload.progress.cancelAriaLabel")}
                        >
                          <X className="h-3 w-3" aria-hidden="true" />
                          {t("upload.progress.cancel")}
                        </button>
                      )}
                    </div>
                  ) : isValidatingPdf ? (
                    <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-8">
                      <PdfValidationProgress
                        progress={validationProgress}
                        onCancel={cancelPdfValidation}
                      />
                    </div>
                  ) : (
                    <FileInput
                      label={t("upload.document")}
                      value={file}
                      onChange={(e) => {
                        setFile(e.target.files?.[0] ?? null);
                        setFileError(null);
                      }}
                      aria-required="true"
                      error={fileError || undefined}
                      disabled={isUploading || isValidatingPdf || pinataStatus === "unhealthy"}
                    />
                  )}
                </div>

                <div className="space-y-3 rounded-lg border border-zinc-800/60 bg-zinc-900/40 p-5 text-sm">
                  <p className="mb-1 text-xs font-semibold uppercase tracking-widest text-zinc-400">
                    Summary
                  </p>

                  <div className="border-zinc-850 grid grid-cols-2 gap-x-4 gap-y-2.5 border-b pb-3 text-zinc-400">
                    <div>
                      <span className="block text-xs text-zinc-400">{t("fields.invoiceNumber")}</span>
                      <span className="font-medium text-zinc-200">{watch("invoiceNumber")}</span>
                    </div>
                    <div>
                      <span className="block text-xs text-zinc-400">{t("fields.debtorName")}</span>
                      <span className="font-medium text-zinc-200">{watch("debtorName")}</span>
                    </div>
                  </div>

                  <div className="border-zinc-850 grid grid-cols-2 gap-x-4 gap-y-2.5 border-b pb-3 text-zinc-400">
                    <div>
                      <span className="block text-xs text-zinc-400">{t("fields.invoiceAmount")}</span>
                      <span className="font-semibold text-zinc-200">
                        ${amountVal.toLocaleString()} {watch("currency")}
                      </span>
                    </div>
                    <div>
                      <span className="block text-xs text-zinc-400">{t("review.financingCapital")}</span>
                      <span className="text-kora-400 font-semibold">
                        ${financingAmount.toLocaleString()} {watch("currency")}
                      </span>
                    </div>
                  </div>

                  <div className="border-zinc-850 grid grid-cols-2 gap-x-4 gap-y-2.5 border-b pb-3 text-zinc-400">
                    <div>
                      <span className="block text-xs text-zinc-400">{t("fields.discountRate")}</span>
                      <span className="font-semibold text-emerald-400">{discountRateVal}%</span>
                    </div>
                    <div>
                      <span className="block text-xs text-zinc-400">{t("fields.minInvestment")}</span>
                      <span className="font-medium text-zinc-200">
                        ${minInvestmentVal.toLocaleString()} {watch("currency")}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-zinc-400">
                    <div>
                      <span className="block text-xs text-zinc-400">{t("fields.listingExpiry")}</span>
                      <span className="font-medium text-zinc-200">
                        {watch("listingExpiryDate") || t("notAvailable")}
                      </span>
                    </div>
                    <div>
                      <span className="block text-xs text-zinc-400">{t("financingPreview.effectiveApr")}</span>
                      <span className="text-kora-400 font-semibold">
                        {effectiveAPR > 0 ? `${effectiveAPR.toFixed(2)}%` : t("notAvailable")}
                      </span>
                    </div>
                  </div>
                </div>
              </GlassCard>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Navigation */}
        <div className="mt-6 flex justify-between">
          <Button type="button" variant="outline" onClick={goBack} disabled={step === 0}>
            <ArrowLeft className="h-4 w-4" /> {t("navigation.back")}
          </Button>

          {step < STEPS.length - 1 ? (
            <Button
              type="button"
              onClick={nextStep}
              disabled={
                (step === 0 && !step0Valid) ||
                (step === 1 && !step1Valid)
              }
            >
              {t("navigation.next")} <ArrowRight className="h-4 w-4" />
            </Button>
          ) : (
            <Button
              type="submit"
              disabled={!file || !isConnected || isUploading || isValidatingPdf || pinataStatus === "unhealthy" || pinataChecking || txStatus === "signing" || txStatus === "submitting" || txStatus === "polling"}
              onClick={!isConnected ? () => setWalletModalOpen(true) : undefined}
              title={pinataStatus === "unhealthy" ? "IPFS storage is temporarily unavailable" : undefined}
            >
              {!isConnected ? tCommon("connectWallet") : t("review.mintButton")}
            </Button>
          )}
        </div>
      </form>

      {/* Transaction Interaction Overlays */}
      {(txStatus === "signing" || txStatus === "submitting" || txStatus === "polling") && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/80 backdrop-blur-md">
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900/90 p-8 text-center shadow-2xl backdrop-blur-xl"
          >
            <div className="relative mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-full bg-kora-500/10 text-kora-400">
              <span className="absolute inset-0 animate-ping rounded-full bg-kora-500/5" />
              <FileText className="h-10 w-10 animate-bounce" />
            </div>
            <h3 className="text-xl font-bold text-zinc-100">
              {txStatus === "signing" ? "Signature Required" : "Submitting Transaction"}
            </h3>
            <p className="mt-3 text-sm leading-relaxed text-zinc-400">
              {txStatus === "signing"
                ? t("transaction.signingDescription")
                : "Broadcasting your transaction to the Stellar network. Waiting for ledger consensus..."}
            </p>
          </motion.div>
        </div>
      )}

      {txStatus === "failed" && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/80 backdrop-blur-md px-4">
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900/90 p-8 text-center shadow-2xl backdrop-blur-xl"
          >
            <div className="mx-auto mb-5 flex h-20 w-20 items-center justify-center rounded-full bg-destructive/10 text-destructive">
              <AlertCircle className="h-10 w-10" />
            </div>
            <h3 className="text-xl font-bold text-zinc-100">{t("transaction.failedTitle")}</h3>
            <p className="mt-3 text-sm leading-relaxed text-zinc-400">
              {txError || "Something went wrong while minting your invoice. Please try again."}
            </p>
            <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:justify-center">
              <Button
                variant="outline"
                onClick={() => {
                  resetTxState();
                }}
              >
                {tCommon("dismiss")}
              </Button>
              <Button
                onClick={() => {
                  resetTxState();
                  handleSubmit(onSubmit)();
                }}
              >
                {t("transaction.retry")}
              </Button>
            </div>
          </motion.div>
        </div>
      )}
    </div>
        </div>
      </ErrorBoundary>

      {/* Transaction simulation preview dialog — rendered outside the form */}
      <TxSimulationPreview {...simulationDialogProps} />
    </>
  );
}
