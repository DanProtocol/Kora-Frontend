"use client";

import { Copy, Check, AlertCircle } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import * as Tooltip from "@radix-ui/react-tooltip";
import { useTranslations } from "next-intl";
import { useCopyToClipboard } from "@/hooks/useCopyToClipboard";
import { cn } from "@/lib/utils";

interface CopyButtonProps {
  text: string;
  className?: string;
}

export function CopyButton({ text, className }: CopyButtonProps) {
  const t = useTranslations("copyButton");
  const { copy, copied, error } = useCopyToClipboard();
  const hasError = Boolean(error);

  const ariaLabel = copied
    ? t("copiedAriaLabel")
    : hasError
      ? t("copyErrorAriaLabel")
      : t("copyAriaLabel");

  const tooltipLabel = copied
    ? t("copiedTooltip")
    : hasError
      ? t("copyErrorTooltip")
      : t("copyTooltip");

  const liveMessage = copied
    ? t("copiedAriaLabel")
    : hasError
      ? t("copyErrorAriaLabel")
      : "";

  return (
    <Tooltip.Provider delayDuration={200}>
      <Tooltip.Root>
        <span className="inline-flex items-center">
          <Tooltip.Trigger asChild>
            <button
              type="button"
              onClick={() => void copy(text)}
              aria-label={ariaLabel}
              className={cn(
                "inline-flex items-center justify-center rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
                hasError && "text-destructive hover:text-destructive",
                className
              )}
            >
              <AnimatePresence mode="wait" initial={false}>
                {copied ? (
                  <motion.span
                    key="check"
                    initial={{ scale: 0.5, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    exit={{ scale: 0.5, opacity: 0 }}
                    transition={{ duration: 0.15 }}
                  >
                    <Check className="h-3.5 w-3.5 text-green-500" aria-hidden="true" />
                  </motion.span>
                ) : hasError ? (
                  <motion.span
                    key="error"
                    initial={{ scale: 0.5, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    exit={{ scale: 0.5, opacity: 0 }}
                    transition={{ duration: 0.15 }}
                  >
                    <AlertCircle className="h-3.5 w-3.5 text-destructive" aria-hidden="true" />
                  </motion.span>
                ) : (
                  <motion.span
                    key="copy"
                    initial={{ scale: 0.5, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    exit={{ scale: 0.5, opacity: 0 }}
                    transition={{ duration: 0.15 }}
                  >
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  </motion.span>
                )}
              </AnimatePresence>
            </button>
          </Tooltip.Trigger>
          <span role="status" aria-live="polite" className="sr-only">
            {liveMessage}
          </span>
        </span>
        <Tooltip.Portal>
          <Tooltip.Content
            side="top"
            className="rounded-md bg-foreground px-2 py-1 text-xs text-background shadow-md"
          >
            {tooltipLabel}
            <Tooltip.Arrow className="fill-foreground" />
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}
