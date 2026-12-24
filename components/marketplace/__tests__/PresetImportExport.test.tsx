import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";

import PresetImportExport from "@/components/marketplace/PresetImportExport";
import { downloadBlob } from "@/lib/export";
import enMessages from "@/messages/en.json";
import esMessages from "@/messages/es.json";
import arMessages from "@/messages/ar.json";
import ptBRMessages from "@/messages/pt-BR.json";
import {
  buildPresetArtifact,
  DEFAULT_FILTERS,
  MAX_PRESET_IMPORT_BYTES,
  MAX_SAVED_PRESETS,
  useInvoiceStore,
} from "@/store/invoiceStore";

vi.mock("@/lib/export", () => ({
  downloadBlob: vi.fn(),
}));

const messages = enMessages;

const preset = {
  id: "p1",
  name: "High yield",
  filters: DEFAULT_FILTERS,
  sort: { sortBy: "apr" as const, sortDir: "desc" as const },
  createdAt: "2026-01-01T00:00:00.000Z",
};

const artifact = buildPresetArtifact([preset]);

/** A file whose reported size and read are both under the test's control. */
function fakeFile(size: number, text: () => Promise<string>) {
  const file = new File(["x"], "presets.json", { type: "application/json" });
  Object.defineProperty(file, "size", { value: size });
  const read = vi.fn(text);
  file.text = read;
  file.arrayBuffer = vi.fn();
  file.stream = vi.fn();
  return { file, read };
}

function choose(file: File) {
  fireEvent.change(screen.getByTestId("preset-import-file"), { target: { files: [file] } });
}

/** Open the import panel via the toggle button. */
function openPanel() {
  fireEvent.click(screen.getByTestId("preset-import-toggle"));
}

const alertText = async () => (await screen.findByRole("alert")).textContent;
const saved = () => useInvoiceStore.getState().savedPresets;

function renderWithLocale(locale: string, localeMessages: typeof messages) {
  return render(
    <NextIntlClientProvider locale={locale} messages={localeMessages}>
      <PresetImportExport />
    </NextIntlClientProvider>,
  );
}

function pasteAndApply(value: string) {
  if (screen.getByTestId("preset-import-toggle").getAttribute("aria-expanded") !== "true") {
    openPanel();
  }
  fireEvent.change(screen.getByTestId("preset-import-paste"), { target: { value } });
  fireEvent.click(screen.getByTestId("preset-import-apply"));
}

describe("PresetImportExport import", () => {
  beforeEach(() => {
    useInvoiceStore.setState({ savedPresets: [] });
    renderWithLocale("en", messages);
  });

  it("imports a valid file", async () => {
    const { file, read } = fakeFile(artifact.length, async () => artifact);
    choose(file);
    expect((await screen.findByRole("status")).textContent).toBe("Imported 1 preset.");
    expect(read).toHaveBeenCalledTimes(1);
    expect(saved().map((p) => p.name)).toEqual(["High yield"]);
  });

  it("uses pluralized copy when importing multiple presets", async () => {
    const twoPresets = buildPresetArtifact([
      preset,
      { ...preset, id: "p2", name: "Low risk" },
    ]);
    choose(fakeFile(twoPresets.length, async () => twoPresets).file);
    expect((await screen.findByRole("status")).textContent).toBe("Imported 2 presets.");
    expect(saved()).toHaveLength(2);
  });

  it("reports imported and skipped counts for duplicates", async () => {
    pasteAndApply(artifact);
    expect((await screen.findByRole("status")).textContent).toBe("Imported 1 preset.");

    pasteAndApply(artifact);
    expect(screen.getByRole("status").textContent).toBe(
      "Imported 0 presets, skipped 1 duplicate.",
    );
  });

  it("rejects an oversize file without reading it", async () => {
    const { file, read } = fakeFile(MAX_PRESET_IMPORT_BYTES + 1, async () => artifact);
    choose(file);
    expect(await alertText()).toBe(
      "The import is larger than 64 KiB. Choose a smaller file or paste less text.",
    );
    expect(read).not.toHaveBeenCalled();
    expect(file.arrayBuffer).not.toHaveBeenCalled();
    expect(file.stream).not.toHaveBeenCalled();
    expect(saved()).toEqual([]);
  });

  it("reads a file exactly at the cap", async () => {
    const { file, read } = fakeFile(MAX_PRESET_IMPORT_BYTES, async () =>
      artifact.padEnd(MAX_PRESET_IMPORT_BYTES),
    );
    choose(file);
    await waitFor(() => expect(saved()).toHaveLength(1));
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("rejects an empty file", async () => {
    const { file, read } = fakeFile(0, async () => "");
    choose(file);
    expect(await alertText()).toBe(messages.marketplace.presets.errors.empty);
    expect(read).not.toHaveBeenCalled();
  });

  it("keeps the validation error for a file that is not JSON", async () => {
    choose(fakeFile(5, async () => "hello").file);
    expect(await alertText()).toBe("Invalid JSON — export presets again and retry.");
  });

  it("reports a file that cannot be read", async () => {
    choose(
      fakeFile(5, async () => {
        throw new DOMException("gone", "NotReadableError");
      }).file,
    );
    expect(await alertText()).toBe(messages.marketplace.presets.errors.unreadable);
  });

  it("applies the same cap to pasted text", async () => {
    openPanel();
    fireEvent.change(screen.getByTestId("preset-import-paste"), {
      target: { value: "€".repeat(MAX_PRESET_IMPORT_BYTES / 2) },
    });
    fireEvent.click(screen.getByTestId("preset-import-apply"));
    expect(await alertText()).toContain("larger than 64 KiB");
  });

  it("maps unsupported preset versions to a localized error with params", async () => {
    pasteAndApply(JSON.stringify({ version: 99, presets: [] }));
    expect(await alertText()).toBe(
      "Unsupported preset version 99 — expected version 1.",
    );
  });

  it("maps a non-list payload to a localized error", async () => {
    pasteAndApply(JSON.stringify({ version: 1, presets: "nope" }));
    expect(await alertText()).toBe("Preset file must contain a list of presets.");
  });

  it("maps an empty preset list to a localized error", async () => {
    pasteAndApply(JSON.stringify({ version: 1, presets: [] }));
    expect(await alertText()).toBe("No presets found in this file.");
  });

  it("maps too many presets to a localized error with counts", async () => {
    const tooMany = Array.from({ length: MAX_SAVED_PRESETS + 1 }, (_, i) => ({
      ...preset,
      id: `p${i}`,
      name: `Preset ${i}`,
    }));
    pasteAndApply(JSON.stringify({ version: 1, presets: tooMany }));
    expect(await alertText()).toBe(
      `Too many presets (${MAX_SAVED_PRESETS + 1}) — maximum is ${MAX_SAVED_PRESETS}.`,
    );
  });

  it("maps an invalid preset to a localized error with its index", async () => {
    pasteAndApply(JSON.stringify({ version: 1, presets: [{ id: "broken" }] }));
    expect(await alertText()).toBe(
      "Preset #1 is invalid (needs id, name, filters, sort) — import aborted, nothing changed.",
    );
  });
});

describe("PresetImportExport export", () => {
  beforeEach(() => {
    useInvoiceStore.setState({ savedPresets: [preset] });
    vi.mocked(downloadBlob).mockClear();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
    renderWithLocale("en", messages);
  });

  it("downloads presets and announces localized plural status", () => {
    fireEvent.click(screen.getByTestId("preset-export-file"));
    expect(downloadBlob).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status").textContent).toBe("Exported 1 preset to file.");
  });

  it("copies presets to the clipboard", async () => {
    fireEvent.click(screen.getByTestId("preset-export-copy"));
    expect((await screen.findByRole("status")).textContent).toBe(
      "Copied 1 preset to clipboard.",
    );
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(artifact);
  });

  it("reports when the clipboard is unavailable", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
    });
    fireEvent.click(screen.getByTestId("preset-export-copy"));
    expect(await alertText()).toBe(
      "Clipboard unavailable — use file download instead.",
    );
  });
});

describe("PresetImportExport localization", () => {
  beforeEach(() => {
    useInvoiceStore.setState({ savedPresets: [] });
  });

  it.each([
    ["es", esMessages, "Se importó 1 preajuste.", "Pegar JSON de preajustes"],
    ["ar", arMessages, "تم استيراد 1 إعداد مسبق.", "لصق JSON للإعدادات المسبقة"],
    ["pt-BR", ptBRMessages, "Importada 1 predefinição.", "Colar JSON de predefinições"],
  ])("renders %s copy for labels and status messages", async (locale, localeMessages, status, label) => {
    renderWithLocale(locale, localeMessages as typeof messages);
    openPanel();
    expect(screen.getByLabelText(label)).toBeInTheDocument();
    pasteAndApply(artifact);
    expect((await screen.findByRole("status")).textContent).toBe(status);
  });

  it("translates error reasons for a non-English locale", async () => {
    renderWithLocale("es", esMessages as typeof messages);
    pasteAndApply("not-json");
    expect(await alertText()).toBe(
      "JSON no válido — vuelve a exportar los preajustes e inténtalo de nuevo.",
    );
  });
});

// ---------------------------------------------------------------------------
// Accessibility tests (issue #1396)
// ---------------------------------------------------------------------------

describe("PresetImportExport accessibility", () => {
  beforeEach(() => {
    useInvoiceStore.setState({ savedPresets: [] });
    renderWithLocale("en", messages);
  });

  describe("toggle button ARIA", () => {
    it("has aria-expanded=false and aria-controls pointing at the panel before the panel opens", () => {
      const toggle = screen.getByTestId("preset-import-toggle");
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      expect(toggle).toHaveAttribute("aria-controls", "preset-import-panel");
    });

    it("sets aria-expanded=true when the panel is open", () => {
      const toggle = screen.getByTestId("preset-import-toggle");
      openPanel();
      expect(toggle).toHaveAttribute("aria-expanded", "true");
    });

    it("sets aria-expanded back to false when the panel is closed via the toggle", () => {
      const toggle = screen.getByTestId("preset-import-toggle");
      openPanel();
      fireEvent.click(toggle); // close
      expect(toggle).toHaveAttribute("aria-expanded", "false");
    });

    it("the panel element carries the id referenced by aria-controls", () => {
      openPanel();
      expect(document.getElementById("preset-import-panel")).toBeInTheDocument();
    });
  });

  describe("textarea label", () => {
    it("renders an sr-only label associated with the paste textarea", () => {
      openPanel();
      // getByLabelText resolves the <label htmlFor> association
      const textarea = screen.getByLabelText(messages.marketplace.presets.pasteLabel);
      expect(textarea).toBeInTheDocument();
      expect(textarea).toHaveAttribute("data-testid", "preset-import-paste");
    });

    it("the label element has the sr-only class", () => {
      openPanel();
      const label = document.querySelector("label[for='preset-import-paste-input']");
      expect(label).toBeInTheDocument();
      expect(label).toHaveClass("sr-only");
    });
  });

  describe("focus management", () => {
    it("moves focus to the paste textarea when the panel opens", async () => {
      openPanel();
      await waitFor(() => {
        expect(document.activeElement).toBe(screen.getByTestId("preset-import-paste"));
      });
    });

    it("returns focus to the toggle button when Escape is pressed inside the panel", async () => {
      openPanel();
      await waitFor(() => {
        expect(document.activeElement).toBe(screen.getByTestId("preset-import-paste"));
      });
      const panel = document.getElementById("preset-import-panel")!;
      fireEvent.keyDown(panel, { key: "Escape" });
      expect(document.activeElement).toBe(screen.getByTestId("preset-import-toggle"));
    });

    it("panel is removed from the DOM (not just hidden) after closing", () => {
      openPanel();
      expect(document.getElementById("preset-import-panel")).toBeInTheDocument();
      fireEvent.click(screen.getByTestId("preset-import-toggle")); // close
      expect(document.getElementById("preset-import-panel")).not.toBeInTheDocument();
    });
  });

  describe("status announcements", () => {
    it("uses role=status for a successful file import", async () => {
      const { file } = fakeFile(artifact.length, async () => artifact);
      choose(file);
      const msg = await screen.findByRole("status");
      expect(msg).toBeInTheDocument();
      expect(msg.textContent).toContain("Imported");
    });

    it("uses role=alert for an error so it is announced assertively", async () => {
      choose(fakeFile(MAX_PRESET_IMPORT_BYTES + 1, async () => artifact).file);
      const alert = await screen.findByRole("alert");
      expect(alert).toBeInTheDocument();
      expect(alert.textContent).toContain("larger than 64 KiB");
    });

    it("uses role=alert for an empty paste error", async () => {
      openPanel();
      fireEvent.click(screen.getByTestId("preset-import-apply")); // paste is empty
      const alert = await screen.findByRole("alert");
      expect(alert).toBeInTheDocument();
    });

    it("uses role=alert when the pasted text is invalid JSON", async () => {
      openPanel();
      fireEvent.change(screen.getByTestId("preset-import-paste"), {
        target: { value: "not-json" },
      });
      fireEvent.click(screen.getByTestId("preset-import-apply"));
      const alert = await screen.findByRole("alert");
      expect(alert).toBeInTheDocument();
      expect(alert.textContent).toContain("Invalid JSON");
    });
  });
});
