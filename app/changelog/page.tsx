import { BookOpen, Tag, Calendar } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Container } from "@/components/layout/Container";
import { sanitizeChangelogEntry } from "@/lib/sanitize";
import { cn } from "@/lib/utils";

// ─── Static changelog data ────────────────────────────────────────────────────
// In production this would be parsed from CHANGELOG.md at build time.
// All entries are run through `sanitizeChangelogEntry` before render so that
// any markdown links or injected HTML are stripped down to safe plain text.

const ENTRIES = [
  {
    version: "Unreleased",
    date: null,
    changes: [
      "Initial in-repo documentation and scaffolding updates.",
      "Offline page lists queued transactions with retry actions.",
      "Configurable vitals sample rate via NEXT_PUBLIC_VITALS_SAMPLE_RATE.",
      "Sanitize markdown/HTML in changelog entries before render.",
      "Auth challenge nonce expiry countdown displayed before verify.",
    ],
  },
  {
    version: "0.1.0",
    date: "2026-05-18",
    changes: [
      "Initial public scaffold of the Kora-Frontend repository.",
    ],
  },
];

// ─── Version badge ────────────────────────────────────────────────────────────

function VersionBadge({ version }: { version: string }) {
  const isUnreleased = version === "Unreleased";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold",
        isUnreleased
          ? "border-kora-500/30 bg-kora-500/10 text-kora-400"
          : "border-border bg-muted text-muted-foreground"
      )}
    >
      <Tag className="h-3 w-3" aria-hidden />
      {version}
    </span>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export const metadata = {
  title: "Changelog",
  description: "Release notes and updates for Kora Protocol.",
};

export default function ChangelogPage() {
  return (
    <Container className="py-10">
      <div className="mb-8 flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-kora-500/10 text-kora-400">
          <BookOpen className="h-5 w-5" aria-hidden />
        </div>
        <div>
          <h1 className="text-2xl font-bold text-foreground">Changelog</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            What&apos;s new in Kora Protocol
          </p>
        </div>
      </div>

      <div className="space-y-6">
        {ENTRIES.map((entry) => (
          <Card key={entry.version}>
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center gap-3">
                <VersionBadge version={entry.version} />
                {entry.date && (
                  <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                    <Calendar className="h-3 w-3" aria-hidden />
                    {entry.date}
                  </span>
                )}
              </div>
            </CardHeader>
            <CardContent>
              <ul className="space-y-2">
                {entry.changes.map((raw, i) => {
                  // Sanitize every entry before it reaches the DOM.
                  const safe = sanitizeChangelogEntry(raw);
                  return (
                    <li key={i} className="flex items-start gap-2 text-sm text-muted-foreground">
                      <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-kora-400" aria-hidden />
                      {safe}
                    </li>
                  );
                })}
              </ul>
            </CardContent>
          </Card>
        ))}
      </div>
    </Container>
  );
}
