/**
 * Component tests for ErrorBoundary and ErrorFallback (#824, #1391).
 *
 * Covers localized defaults, error kinds, compact and full variants, custom
 * fallbacks, onError reporting, and reset recovery.
 */

import React, { useState } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { ErrorBoundary, ErrorFallback } from "../error-boundary";
import enMessages from "@/messages/en.json";
import esMessages from "@/messages/es.json";
import arMessages from "@/messages/ar.json";
import ptBRMessages from "@/messages/pt-BR.json";

const TITLE = enMessages.error.title;
const DESCRIPTION = enMessages.error.description;
const TRY_AGAIN = enMessages.error.tryAgain;
const RETRY = enMessages.common.retry;

function renderWithIntl(
  ui: React.ReactElement,
  locale = "en",
  messages: typeof enMessages = enMessages,
) {
  return render(
    <NextIntlClientProvider locale={locale} messages={messages}>
      {ui}
    </NextIntlClientProvider>,
  );
}

function Thrower({ message }: { message: string }): React.ReactElement {
  throw new Error(message);
}

describe("ErrorFallback", () => {
  describe("error kinds", () => {
    it.each(["Failed to fetch", "Network request failed", "Request timeout", "fetch aborted"])(
      "renders the localized fallback for network error %j",
      (message) => {
        renderWithIntl(<ErrorFallback error={new Error(message)} reset={vi.fn()} />);

        expect(screen.getByText(TITLE)).toBeInTheDocument();
        expect(screen.getByText(DESCRIPTION)).toBeInTheDocument();
      }
    );

    it.each(["Soroban RPC error", "contract panicked", "Simulation failed", "Stellar tx rejected", "bad XDR"])(
      "renders the localized fallback for contract error %j",
      (message) => {
        renderWithIntl(<ErrorFallback error={new Error(message)} reset={vi.fn()} />);

        expect(screen.getByText(TITLE)).toBeInTheDocument();
        expect(screen.getByText(DESCRIPTION)).toBeInTheDocument();
      }
    );

    it("falls back to the generic kind for unrecognised errors", () => {
      renderWithIntl(
        <ErrorFallback error={new Error("Cannot read properties of null")} reset={vi.fn()} />,
      );

      expect(screen.getByText(TITLE)).toBeInTheDocument();
      expect(screen.getByText(DESCRIPTION)).toBeInTheDocument();
    });

    it("handles errors matching both network and contract keywords", () => {
      renderWithIntl(<ErrorFallback error={new Error("contract call timeout")} reset={vi.fn()} />);

      expect(screen.getByText(TITLE)).toBeInTheDocument();
    });
  });

  describe("localization", () => {
    it.each([
      ["es", esMessages],
      ["ar", arMessages],
      ["pt-BR", ptBRMessages],
    ])("renders %s copy from the existing error namespace", (locale, messages) => {
      renderWithIntl(
        <ErrorFallback error={new Error("boom")} reset={vi.fn()} />,
        locale,
        messages as typeof enMessages,
      );

      expect(screen.getByText(messages.error.title)).toBeInTheDocument();
      expect(screen.getByText(messages.error.description)).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: messages.error.tryAgain }),
      ).toBeInTheDocument();
    });

    it("localizes the compact Retry action", () => {
      renderWithIntl(
        <ErrorFallback error={new Error("Failed to fetch")} reset={vi.fn()} compact />,
        "es",
        esMessages as typeof enMessages,
      );

      expect(screen.getByText(esMessages.error.title)).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: esMessages.common.retry }),
      ).toBeInTheDocument();
    });
  });

  describe("reset", () => {
    it("calls reset from the Try Again button", async () => {
      const reset = vi.fn();
      const user = userEvent.setup();
      renderWithIntl(<ErrorFallback error={new Error("boom")} reset={reset} />);

      await user.click(screen.getByRole("button", { name: TRY_AGAIN }));
      expect(reset).toHaveBeenCalledTimes(1);
    });

    it("calls reset from the compact Retry button", async () => {
      const reset = vi.fn();
      const user = userEvent.setup();
      renderWithIntl(<ErrorFallback error={new Error("Failed to fetch")} reset={reset} compact />);

      expect(screen.getByText(TITLE)).toBeInTheDocument();
      expect(screen.queryByText(DESCRIPTION)).not.toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: RETRY }));
      expect(reset).toHaveBeenCalledTimes(1);
    });
  });

  describe("raw error message", () => {
    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it("shows the raw message in development", () => {
      vi.stubEnv("NODE_ENV", "development");
      renderWithIntl(<ErrorFallback error={new Error("secret stack detail")} reset={vi.fn()} />);

      expect(screen.getByText("secret stack detail")).toBeInTheDocument();
    });

    it("hides the raw message outside development", () => {
      vi.stubEnv("NODE_ENV", "production");
      renderWithIntl(<ErrorFallback error={new Error("secret stack detail")} reset={vi.fn()} />);

      expect(screen.queryByText("secret stack detail")).not.toBeInTheDocument();
    });
  });
});

describe("ErrorBoundary", () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
  });

  it("renders children when nothing throws", () => {
    renderWithIntl(
      <ErrorBoundary>
        <p>Healthy content</p>
      </ErrorBoundary>,
    );

    expect(screen.getByText("Healthy content")).toBeInTheDocument();
  });

  it.each([
    "Failed to fetch",
    "Soroban simulation failed",
    "undefined is not a function",
  ])("renders the localized default fallback for %j", (message) => {
    renderWithIntl(
      <ErrorBoundary>
        <Thrower message={message} />
      </ErrorBoundary>,
    );

    expect(screen.getByText(TITLE)).toBeInTheDocument();
    expect(screen.getByText(DESCRIPTION)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: TRY_AGAIN })).toBeInTheDocument();
  });

  it("renders the compact fallback when compact is set", () => {
    renderWithIntl(
      <ErrorBoundary compact>
        <Thrower message="Soroban error" />
      </ErrorBoundary>,
    );

    expect(screen.getByText(TITLE)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: RETRY })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: TRY_AGAIN })).not.toBeInTheDocument();
  });

  it("renders localized fallback copy for a non-English locale", () => {
    renderWithIntl(
      <ErrorBoundary>
        <Thrower message="boom" />
      </ErrorBoundary>,
      "ar",
      arMessages as typeof enMessages,
    );

    expect(screen.getByText(arMessages.error.title)).toBeInTheDocument();
    expect(screen.getByText(arMessages.error.description)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: arMessages.error.tryAgain })).toBeInTheDocument();
  });

  it("logs and reports the error through onError", () => {
    const onError = vi.fn();
    renderWithIntl(
      <ErrorBoundary onError={onError}>
        <Thrower message="reported failure" />
      </ErrorBoundary>,
    );

    expect(onError).toHaveBeenCalledTimes(1);
    const [error, info] = onError.mock.calls[0];
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe("reported failure");
    expect(info).toHaveProperty("componentStack");
    expect(consoleErrorSpy).toHaveBeenCalledWith("[ErrorBoundary]", error, info.componentStack);
  });

  it("uses a custom fallback with the error and reset without needing translations", () => {
    const fallback = vi.fn((error: Error) => <p>Custom: {error.message}</p>);
    render(
      <ErrorBoundary fallback={fallback}>
        <Thrower message="custom failure" />
      </ErrorBoundary>,
    );

    expect(screen.getByText("Custom: custom failure")).toBeInTheDocument();
    expect(screen.queryByText(TITLE)).not.toBeInTheDocument();
    expect(fallback).toHaveBeenCalledWith(expect.any(Error), expect.any(Function));
  });

  function Recoverable() {
    const [shouldThrow, setShouldThrow] = useState(true);
    return (
      <>
        <button type="button" onClick={() => setShouldThrow(false)}>
          Fix
        </button>
        <ErrorBoundary
          fallback={(error, reset) => (
            <button type="button" onClick={reset}>
              Reset {error.message}
            </button>
          )}
        >
          {shouldThrow ? <Thrower message="flaky" /> : <p>Recovered</p>}
        </ErrorBoundary>
      </>
    );
  }

  it("re-renders children after reset once the cause is fixed", async () => {
    const user = userEvent.setup();
    render(<Recoverable />);

    await user.click(screen.getByRole("button", { name: "Fix" }));
    await user.click(screen.getByRole("button", { name: "Reset flaky" }));

    expect(screen.getByText("Recovered")).toBeInTheDocument();
  });

  it("shows the fallback again if children still throw after reset", async () => {
    const user = userEvent.setup();
    renderWithIntl(
      <ErrorBoundary>
        <Thrower message="Failed to fetch" />
      </ErrorBoundary>,
    );

    await user.click(screen.getByRole("button", { name: TRY_AGAIN }));

    expect(screen.getByText(TITLE)).toBeInTheDocument();
  });
});
