"use client";

import { useState, useTransition, useRef } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw, Upload, Download, Server } from "lucide-react";
import { ButtonLoader } from "@/components/ui/loading";
import { AddQuestionModal } from "./add-question-modal";
import {
  syncGrind75Action,
  seedJavaBackendProblemsAction,
  importQuestionsFromCSVAction,
  exportQuestionsCSVAction,
} from "@/features/dsa/actions";

export function DSAHeaderActions() {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isSyncing, startSync] = useTransition();
  const [isSeedingBackend, startSeedBackend] = useTransition();
  const [isExporting, startExport] = useTransition();
  const [isImporting, startImport] = useTransition();
  const busyLockRef = useRef(false);
  const [feedback, setFeedback] = useState<{ message: string; type: "success" | "error" } | null>(
    null
  );

  const isAnyBusy = isSyncing || isSeedingBackend || isExporting || isImporting;

  function handleSyncJavaBackend() {
    if (busyLockRef.current) return;
    busyLockRef.current = true;
    setFeedback(null);
    startSeedBackend(async () => {
      try {
        const res = await seedJavaBackendProblemsAction();
        if (!res.success) {
          setFeedback({ message: res.error, type: "error" });
        } else {
          const d = res.data;
          setFeedback({
            message: `Java Backend drills synced: ${d.inserted} added, ${d.skipped} already present.`,
            type: "success",
          });
          router.refresh();
        }
      } catch (err) {
        setFeedback({
          message: err instanceof Error ? err.message : "Failed to sync Java Backend drills.",
          type: "error",
        });
      } finally {
        busyLockRef.current = false;
      }
    });
  }

  function handleSyncGrind75() {
    if (busyLockRef.current) return;
    busyLockRef.current = true;
    setFeedback(null);
    startSync(async () => {
      try {
        const res = await syncGrind75Action();
        if (!res.success) {
          setFeedback({ message: res.error, type: "error" });
        } else {
          const d = res.data;
          if (d.errors && d.errors.length > 0) {
            setFeedback({
              message: `Grind 75 sync failed (${d.errors.length} error(s)): ${d.errors[0]}`,
              type: "error",
            });
            return;
          }
          const msg = `Grind 75 Synced: ${d.linked} linked, ${d.inserted} inserted, ${d.skipped} already up to date.`;
          setFeedback({ message: msg, type: "success" });
          router.refresh();
        }
      } catch (err) {
        setFeedback({
          message: err instanceof Error ? err.message : "Grind 75 sync failed.",
          type: "error",
        });
      } finally {
        busyLockRef.current = false;
      }
    });
  }

  function handleExportCSV() {
    if (busyLockRef.current) return;
    busyLockRef.current = true;
    setFeedback(null);
    startExport(async () => {
      try {
        const res = await exportQuestionsCSVAction();
        if (!res.success) {
          setFeedback({ message: res.error, type: "error" });
          return;
        }
        const blob = new Blob([res.data], { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.setAttribute("download", `careeros_dsa_questions_${new Date().toISOString().slice(0, 10)}.csv`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
      } catch (err) {
        setFeedback({
          message: err instanceof Error ? err.message : "CSV export failed.",
          type: "error",
        });
      } finally {
        busyLockRef.current = false;
      }
    });
  }

  function handleFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || busyLockRef.current) return;
    busyLockRef.current = true;
    setFeedback(null);

    const reader = new FileReader();
    reader.onerror = () => {
      busyLockRef.current = false;
      setFeedback({ message: "Unable to read the selected CSV file.", type: "error" });
    };
    reader.onload = async (event) => {
      const text = event.target?.result as string;
      if (!text) {
        busyLockRef.current = false;
        return;
      }

      const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
      if (lines.length <= 1) {
        busyLockRef.current = false;
        setFeedback({ message: "CSV file is empty or only contains header.", type: "error" });
        return;
      }

      const headers = lines[0]!.split(",").map((h) => h.trim().toLowerCase());
      const rows = lines.slice(1).map((line) => {
        // Basic CSV split supporting quoted strings
        const values: string[] = [];
        let inQuotes = false;
        let cur = "";
        for (let i = 0; i < line.length; i++) {
          const char = line[i];
          if (char === '"') {
            inQuotes = !inQuotes;
          } else if (char === "," && !inQuotes) {
            values.push(cur.trim());
            cur = "";
          } else {
            cur += char;
          }
        }
        values.push(cur.trim());

        const rowObj: Record<string, string> = {};
        headers.forEach((h, i) => {
          rowObj[h] = values[i] ?? "";
        });

        return {
          title: rowObj.title ?? "",
          url: rowObj.url || undefined,
          difficulty: (rowObj.difficulty?.toLowerCase() as "easy" | "medium" | "hard") ?? "medium",
          patterns: rowObj.patterns || undefined,
          source: rowObj.source || undefined,
          status: (rowObj.status?.toLowerCase() as "not_started" | "attempted" | "solved" | "needs_revision") ?? "not_started",
          notes: rowObj.notes || undefined,
          time_complexity: rowObj.time_complexity || undefined,
          space_complexity: rowObj.space_complexity || undefined,
        };
      });

      startImport(async () => {
        try {
          const res = await importQuestionsFromCSVAction(rows);
          if (!res.success) {
            setFeedback({ message: res.error, type: "error" });
          } else {
            const d = res.data;
            const msg = `CSV Import: ${d.imported} imported, ${d.skipped} skipped${
              d.errors.length ? `, ${d.errors.length} errors` : ""
            }`;
            setFeedback({
              message: msg,
              type: d.errors.length > 0 && d.imported === 0 ? "error" : "success",
            });
            router.refresh();
          }
        } catch (err) {
          setFeedback({
            message: err instanceof Error ? err.message : "CSV import failed.",
            type: "error",
          });
        } finally {
          busyLockRef.current = false;
        }
      });
    };

    reader.readAsText(file);
    // Reset input
    e.target.value = "";
  }

  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <AddQuestionModal />

        <button
          onClick={handleSyncGrind75}
          disabled={isAnyBusy}
          className="inline-flex items-center gap-1.5 rounded-md border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm text-neutral-300 hover:bg-neutral-800 hover:text-neutral-100 disabled:opacity-50 transition-colors cursor-pointer"
        >
          {isSyncing ? (
            <ButtonLoader label="Syncing..." spinnerClassName="text-blue-400" size="sm" />
          ) : (
            <>
              <RefreshCw className="h-4 w-4" />
              <span>Sync Grind 75</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={handleSyncJavaBackend}
          disabled={isAnyBusy}
          className="inline-flex items-center gap-1.5 rounded-md border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm text-neutral-300 hover:bg-neutral-800 hover:text-neutral-100 disabled:opacity-50 transition-colors cursor-pointer"
        >
          {isSeedingBackend ? (
            <ButtonLoader label="Syncing Java..." spinnerClassName="text-blue-400" size="sm" />
          ) : (
            <>
              <Server className="h-4 w-4" />
              <span>Sync Java Backend</span>
            </>
          )}
        </button>

        <button
          onClick={() => fileInputRef.current?.click()}
          disabled={isAnyBusy}
          className="inline-flex items-center gap-1.5 rounded-md border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm text-neutral-300 hover:bg-neutral-800 hover:text-neutral-100 disabled:opacity-50 transition-colors cursor-pointer"
        >
          {isImporting ? (
            <ButtonLoader label="Importing..." spinnerClassName="text-blue-400" size="sm" />
          ) : (
            <>
              <Upload className="h-4 w-4" />
              <span>Import CSV</span>
            </>
          )}
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".csv"
          onChange={handleFileSelected}
          className="hidden"
        />

        <button
          onClick={handleExportCSV}
          disabled={isAnyBusy}
          className="inline-flex items-center gap-1.5 rounded-md border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm text-neutral-300 hover:bg-neutral-800 hover:text-neutral-100 disabled:opacity-50 transition-colors cursor-pointer"
        >
          {isExporting ? (
            <ButtonLoader label="Exporting..." spinnerClassName="text-blue-400" size="sm" />
          ) : (
            <>
              <Download className="h-4 w-4" />
              <span>Export CSV</span>
            </>
          )}
        </button>
      </div>

      {feedback && (
        <div
          className={`text-xs px-3 py-1.5 rounded border max-w-md ${
            feedback.type === "success"
              ? "border-green-800/60 bg-green-950/40 text-green-300"
              : "border-red-800/60 bg-red-950/40 text-red-300"
          }`}
        >
          {feedback.message}
        </div>
      )}
    </div>
  );
}
