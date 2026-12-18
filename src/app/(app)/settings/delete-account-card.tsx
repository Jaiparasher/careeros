"use client";

import * as React from "react";
import { AlertTriangle, Trash2, X } from "lucide-react";
import { deleteOwnAccountAction } from "@/features/profile/actions";
import { DELETE_ACCOUNT_CONFIRMATION_TEXT } from "@/features/profile/schema";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ButtonLoader } from "@/components/ui/loading";

interface DangerZoneCardProps {
  userEmail?: string;
}

export function DangerZoneCard({ userEmail }: DangerZoneCardProps) {
  const [isOpen, setIsOpen] = React.useState(false);
  const [confirmationText, setConfirmationText] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [isDeleting, setIsDeleting] = React.useState(false);

  const deleteLockRef = React.useRef(false);
  const triggerRef = React.useRef<HTMLButtonElement | null>(null);
  const inputRef = React.useRef<HTMLInputElement | null>(null);

  const closeDialog = React.useCallback(() => {
    if (deleteLockRef.current) return;
    setIsOpen(false);
    setConfirmationText("");
    setError(null);
    triggerRef.current?.focus();
  }, []);

  React.useEffect(() => {
    if (!isOpen) return;

    inputRef.current?.focus();

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !deleteLockRef.current) {
        closeDialog();
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, closeDialog]);

  const isConfirmed = confirmationText.trim() === DELETE_ACCOUNT_CONFIRMATION_TEXT;

  async function handleConfirmDelete(e: React.FormEvent) {
    e.preventDefault();
    if (deleteLockRef.current) return;

    if (!isConfirmed) {
      setError(`Please type ${DELETE_ACCOUNT_CONFIRMATION_TEXT} to confirm.`);
      return;
    }

    deleteLockRef.current = true;
    setError(null);
    setIsDeleting(true);

    try {
      const result = await deleteOwnAccountAction({
        confirmation: confirmationText.trim(),
      });

      if (!result.success) {
        setError(result.error || "Failed to delete account.");
        deleteLockRef.current = false;
        setIsDeleting(false);
        return;
      }

      window.location.assign("/login?deleted=1");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to delete account.");
      deleteLockRef.current = false;
      setIsDeleting(false);
    }
  }

  return (
    <>
      <Card className="border-red-900/60 bg-neutral-900 text-neutral-100">
        <CardHeader>
          <CardTitle className="text-lg font-bold text-red-400 flex items-center gap-2">
            <AlertTriangle className="h-4 w-4" />
            Danger Zone
          </CardTitle>
          <CardDescription className="text-neutral-400">
            Permanently remove your CareerOS account, sign-in credentials, and all stored data.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 rounded-lg border border-red-950/80 bg-red-950/20 p-4">
            <div className="space-y-1 min-w-0">
              <p className="text-sm font-semibold text-neutral-100">Delete Account</p>
              <p className="text-xs text-neutral-400 leading-relaxed">
                This permanently deletes your profile, learning progress, DSA submissions, projects,
                job applications, interview sessions, uploaded resumes, and optimizer files
                {userEmail ? ` for ${userEmail}` : ""}. This action cannot be undone.
              </p>
            </div>
            <Button
              ref={triggerRef}
              type="button"
              variant="destructive"
              onClick={() => {
                setError(null);
                setConfirmationText("");
                setIsOpen(true);
              }}
              className="shrink-0 flex items-center gap-2"
            >
              <Trash2 className="h-4 w-4" />
              Delete Account
            </Button>
          </div>
        </CardContent>
      </Card>

      {isOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-account-dialog-title"
          aria-describedby="delete-account-dialog-desc"
          onClick={closeDialog}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm overflow-y-auto"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-md rounded-xl border border-red-900/70 bg-neutral-900 p-6 shadow-2xl text-neutral-100 my-8"
          >
            <div className="flex items-start justify-between gap-3 border-b border-neutral-800 pb-3">
              <div className="flex items-center gap-2 text-red-400">
                <AlertTriangle className="h-5 w-5 shrink-0" />
                <h2 id="delete-account-dialog-title" className="text-lg font-bold text-neutral-100">
                  Delete Account Permanently
                </h2>
              </div>
              <button
                type="button"
                disabled={isDeleting}
                onClick={closeDialog}
                aria-label="Close modal"
                className="text-neutral-400 hover:text-neutral-200 transition cursor-pointer disabled:opacity-50"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmDelete} className="mt-4 space-y-4">
              <div id="delete-account-dialog-desc" className="space-y-2 text-sm text-neutral-300">
                <p>
                  All CareerOS records and stored files
                  {userEmail ? (
                    <>
                      {" "}
                      for <span className="font-semibold text-neutral-100 break-all">{userEmail}</span>
                    </>
                  ) : null}{" "}
                  will be permanently erased and cannot be recovered.
                </p>
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-800 bg-red-950/60 p-3 text-xs text-red-300"
                >
                  {error}
                </div>
              )}

              <div className="space-y-2">
                <Label htmlFor="delete-account-confirmation" className="text-neutral-200">
                  Type <span className="font-mono font-bold text-red-400">{DELETE_ACCOUNT_CONFIRMATION_TEXT}</span> to confirm
                </Label>
                <Input
                  ref={inputRef}
                  id="delete-account-confirmation"
                  name="confirmation"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  disabled={isDeleting}
                  placeholder={DELETE_ACCOUNT_CONFIRMATION_TEXT}
                  value={confirmationText}
                  onChange={(e) => setConfirmationText(e.target.value)}
                  className="border-neutral-700 bg-neutral-800 text-neutral-100 focus-visible:ring-red-500"
                />
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2 border-t border-neutral-800">
                <Button
                  type="button"
                  variant="outline"
                  disabled={isDeleting}
                  onClick={closeDialog}
                  className="border-neutral-700 text-neutral-200 hover:bg-neutral-800"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="destructive"
                  disabled={!isConfirmed || isDeleting}
                  className="flex items-center gap-2"
                >
                  {isDeleting ? (
                    <ButtonLoader label="Deleting Account..." />
                  ) : (
                    <>
                      <Trash2 className="h-4 w-4" />
                      Permanently Delete Account
                    </>
                  )}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
