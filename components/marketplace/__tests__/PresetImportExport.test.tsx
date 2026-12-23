import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";

import PresetImportExport from "@/components/marketplace/PresetImportExport";
import messages from "@/messages/en.json";
import {
  buildPresetArtifact,
  DEFAULT_FILTERS,
  MAX_PRESET_IMPORT_BYTES,
  useInvoiceStore,
} from "@/store/invoiceStore";

const artifact = buildPresetArtifact([
  {
    id: "p1",
    name: "High yield",
    filters: DEFAULT_FILTERS,
    sort: { sortBy: "apr", sortDir: "desc" },
    createdAt: "2026-01-01T00:00:00.000Z",
  },
]);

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

describe("PresetImportExport import", () => {
  beforeEach(() => {
    useInvoiceStore.setState({ savedPresets: [] });
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <PresetImportExport />
      </NextIntlClientProvider>,
    );
  });

  it("imports a valid file", async () => {
    const { file, read } = fakeFile(artifact.length, async () => artifact);
    choose(file);
    expect((await screen.findByRole("status")).textContent).toBe("Imported 1 preset(s).");
    expect(read).toHaveBeenCalledTimes(1);
    expect(saved().map((p) => p.name)).toEqual(["High yield"]);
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
    expect(await alertText()).toBe(messages.marketplace.presetImport.empty);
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
    expect(await alertText()).toBe(messages.marketplace.presetImport.unreadable);
  });

  it("applies the same cap to pasted text", async () => {
    openPanel();
    fireEvent.change(screen.getByTestId("preset-import-paste"), {
      target: { value: "€".repeat(MAX_PRESET_IMPORT_BYTES / 2) },
    });
    fireEvent.click(screen.getByTestId("preset-import-apply"));
    expect(await alertText()).toContain("larger than 64 KiB");
  });
});

// ---------------------------------------------------------------------------
// Accessibility tests (issue #1396)
// ---------------------------------------------------------------------------

describe("PresetImportExport accessibility", () => {
  beforeEach(() => {
    useInvoiceStore.setState({ savedPresets: [] });
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <PresetImportExport />
      </NextIntlClientProvider>,
    );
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
      const textarea = screen.getByLabelText(messages.marketplace.presetImport.pasteLabel);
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
