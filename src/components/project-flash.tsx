"use client";

import { useLanguage, T } from "@/components/language-provider";

import { useCallback, useId, useRef, useState } from "react";
import TestFlash from "@/components/test-flash";

export default function ProjectFlash({ title, projectId, preview }: { title: string; projectId?: string; preview?: boolean }) {
  const { t } = useLanguage();
  const headingId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const busy = useRef(false);
  const [isBusy, setIsBusy] = useState(false);
  const [open, setOpen] = useState(false);

  const handleBusyChange = useCallback((value: boolean) => {
    busy.current = value;
    setIsBusy(value);
  }, []);

  function close() {
    if (busy.current) return;
    dialog.current?.close();
  }

  return (
    <>
      <button
        ref={opener}
        type="button"
        className="button primary"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          if (!dialog.current || dialog.current.open) return;
          dialog.current.showModal();
          setOpen(true);
          heading.current?.focus();
        }}
      >
        Flash
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={headingId}
        className="m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-2xl overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-0 text-[var(--foreground)] backdrop:bg-[var(--foreground)]/60"
        onCancel={(event) => {
          event.preventDefault();
          close();
        }}
        onClose={() => {
          setOpen(false);
          opener.current?.focus();
        }}
      >
        <header className="sticky top-0 z-10 flex items-center justify-between gap-4 border-b border-[var(--border)] bg-[var(--surface)] p-4 sm:p-6">
          <h2
            ref={heading}
            id={headingId}
            tabIndex={-1}
            className="min-w-0 break-words text-2xl font-bold"
          ><T text="ติดตั้ง · " />{title}
          </h2>
          <button
            type="button"
            className="button secondary shrink-0 px-3 py-2 disabled:opacity-50"
            aria-label={t("ปิดหน้าต่างแฟลช")}
            disabled={isBusy}
            onClick={close}
          >
            <span aria-hidden="true">✕</span>
          </button>
        </header>
        {open && (
          <div className="space-y-6 p-4 sm:p-6">

            <TestFlash
              key={JSON.stringify([projectId, preview])}
              embedded
              projectId={projectId}
              preview={preview}
              projectTitle={title}
              onBusyChange={handleBusyChange}
              onClose={close}
            />
          </div>
        )}
      </dialog>
    </>
  );
}
