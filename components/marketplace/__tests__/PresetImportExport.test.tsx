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
    fireEvent.click(screen.getByTestId("preset-import-toggle"));
    fireEvent.change(screen.getByTestId("preset-import-paste"), {
      target: { value: "€".repeat(MAX_PRESET_IMPORT_BYTES / 2) },
    });
    fireEvent.click(screen.getByTestId("preset-import-apply"));
    expect(await alertText()).toContain("larger than 64 KiB");
  });
});
