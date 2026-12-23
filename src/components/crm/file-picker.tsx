"use client";
import { Upload } from "lucide-react";
import { useRef } from "react";
import { Button } from "@/components/ui/button";

export const DOCUMENT_ACCEPT = "application/pdf,image/jpeg,image/png,image/webp";

/** A button that opens the file chooser for one PDF or image and hands the file back. */
export function FilePicker({
  label,
  onFile,
  pending,
  testId,
  variant = "outline",
  accept = DOCUMENT_ACCEPT,
}: {
  /** Which files the chooser offers (the server checks again). */
  accept?: string;
  label: string;
  onFile: (file: File) => void;
  pending?: boolean;
  testId?: string;
  variant?: "outline" | "secondary" | "ghost";
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={ref}
        type="file"
        accept={accept}
        className="sr-only"
        aria-label={label}
        data-testid={testId}
        tabIndex={-1}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) onFile(file);
        }}
      />
      <Button
        type="button"
        variant={variant}
        size="sm"
        loading={pending}
        onClick={() => ref.current?.click()}
      >
        <Upload aria-hidden /> {label}
      </Button>
    </>
  );
}
