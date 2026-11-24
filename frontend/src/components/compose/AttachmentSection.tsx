import { useRef } from "react";
import { File, FileImage, FileText, Paperclip, X } from "lucide-react";
import { toast } from "sonner";
import type { EmailAttachment } from "@/types/api";

// 10 MB per file, max 10 files, 25 MB total
const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_SIZE_BYTES = 25 * 1024 * 1024;
const MAX_ATTACHMENTS = 10;

const ALLOWED_TYPES: Record<string, string[]> = {
  "image/jpeg": [".jpg", ".jpeg"],
  "image/png": [".png"],
  "image/gif": [".gif"],
  "image/webp": [".webp"],
  "image/svg+xml": [".svg"],
  "application/pdf": [".pdf"],
  "application/msword": [".doc"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [".docx"],
  "application/vnd.ms-excel": [".xls"],
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"],
  "text/plain": [".txt"],
  "text/csv": [".csv"],
};

const ACCEPT = Object.entries(ALLOWED_TYPES)
  .map(([mime, exts]) => [mime, ...exts].join(","))
  .join(",");

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      // Strip the data URL prefix (e.g. "data:image/png;base64,")
      resolve(result.split(",")[1] ?? "");
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function AttachmentIcon({ contentType }: { contentType: string }) {
  if (contentType.startsWith("image/"))
    return <FileImage className="size-4 shrink-0 text-blue-500" />;
  if (contentType === "application/pdf")
    return <FileText className="size-4 shrink-0 text-red-500" />;
  return <File className="size-4 shrink-0 text-gray-400" />;
}

function ImagePreview({ attachment }: { attachment: EmailAttachment }) {
  if (!attachment.contentType.startsWith("image/")) return null;
  return (
    <img
      src={`data:${attachment.contentType};base64,${attachment.content}`}
      alt={attachment.filename}
      className="mb-1 h-14 w-full rounded object-cover"
    />
  );
}

interface AttachmentSectionProps {
  attachments: EmailAttachment[];
  onChange: (attachments: EmailAttachment[]) => void;
}

export function AttachmentSection({ attachments, onChange }: AttachmentSectionProps) {
  const fileRef = useRef<HTMLInputElement>(null);

  const totalSize = attachments.reduce((sum, a) => sum + a.size, 0);

  const onFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (!files.length) return;

    const errors: string[] = [];
    const toAdd: EmailAttachment[] = [];

    for (const file of files) {
      if (!ALLOWED_TYPES[file.type]) {
        errors.push(`"${file.name}" is not a supported file type`);
        continue;
      }
      if (file.size > MAX_FILE_SIZE_BYTES) {
        errors.push(`"${file.name}" exceeds the 10 MB limit`);
        continue;
      }
      if (attachments.length + toAdd.length >= MAX_ATTACHMENTS) {
        errors.push(`Max ${MAX_ATTACHMENTS} attachments allowed`);
        break;
      }
      if (totalSize + toAdd.reduce((s, a) => s + a.size, 0) + file.size > MAX_TOTAL_SIZE_BYTES) {
        errors.push(`Adding "${file.name}" would exceed the 25 MB total attachment limit`);
        break;
      }
      if (attachments.some((a) => a.filename === file.name)) {
        errors.push(`"${file.name}" is already attached`);
        continue;
      }

      try {
        const content = await fileToBase64(file);
        toAdd.push({
          filename: file.name,
          contentType: file.type,
          content,
          size: file.size,
        });
      } catch {
        errors.push(`Failed to read "${file.name}"`);
      }
    }

    if (errors.length) {
      toast.error(errors[0] + (errors.length > 1 ? ` (+${errors.length - 1} more)` : ""));
    }
    if (toAdd.length) {
      onChange([...attachments, ...toAdd]);
      toast.success(
        toAdd.length === 1
          ? `Attached "${toAdd[0].filename}"`
          : `Attached ${toAdd.length} files`,
      );
    }
  };

  const remove = (filename: string) =>
    onChange(attachments.filter((a) => a.filename !== filename));

  return (
    <div className="pt-2">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs font-medium text-muted">
          Attachments
          {attachments.length > 0 && (
            <span className="ml-1 text-muted">
              ({attachments.length}/{MAX_ATTACHMENTS} · {formatBytes(totalSize)} / 25 MB)
            </span>
          )}
        </span>
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={attachments.length >= MAX_ATTACHMENTS}
          className="inline-flex items-center gap-1.5 rounded-full border border-gray-200 bg-white px-3 py-1 text-xs font-medium text-gray-600 shadow-xs transition-colors hover:bg-gray-50 hover:text-gray-900 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Paperclip className="size-3.5" />
          Attach file
        </button>
      </div>

      {attachments.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {attachments.map((att) => (
            <li
              key={att.filename}
              className="group relative flex w-36 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-xs"
            >
              {att.contentType.startsWith("image/") ? (
                <ImagePreview attachment={att} />
              ) : (
                <div className="flex h-10 items-center justify-center bg-gray-50">
                  <AttachmentIcon contentType={att.contentType} />
                </div>
              )}

              <div className="flex items-start gap-1 p-1.5">
                {!att.contentType.startsWith("image/") && (
                  <AttachmentIcon contentType={att.contentType} />
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[11px] font-medium text-ink" title={att.filename}>
                    {att.filename}
                  </p>
                  <p className="text-[10px] text-muted">{formatBytes(att.size)}</p>
                </div>
              </div>

              {/* Remove button */}
              <button
                type="button"
                aria-label={`Remove ${att.filename}`}
                onClick={() => remove(att.filename)}
                className="absolute top-1 right-1 hidden rounded-full bg-white/90 p-0.5 shadow-xs hover:bg-red-50 hover:text-red-600 group-hover:flex"
              >
                <X className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {attachments.length === 0 && (
        <p className="text-xs text-muted">
          Images, PDFs, Docs, Sheets, and text files · Max 10 MB each · 25 MB total
        </p>
      )}

      <input
        ref={fileRef}
        type="file"
        accept={ACCEPT}
        multiple
        hidden
        onChange={onFiles}
      />
    </div>
  );
}
