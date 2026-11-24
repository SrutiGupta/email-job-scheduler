import { useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import DOMPurify from "dompurify";
import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  File,
  FileText,
  Paperclip,
  Star,
} from "lucide-react";
import { StatusBadge } from "@/components/emails/StatusBadge";
import { PageHeader } from "@/components/layout/PageHeader";
import { Avatar } from "@/components/ui/Avatar";
import { EmptyState } from "@/components/ui/EmptyState";
import { FullPageSpinner } from "@/components/ui/Spinner";
import { useCurrentUser } from "@/hooks/useAuth";
import { useEmail } from "@/hooks/useEmails";
import { errorMessage } from "@/lib/api";
import { formatFullDate, formatShortDate } from "@/lib/format";
import type { EmailAttachment, EmailDetail } from "@/types/api";

/* ─── helpers ─── */

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1_048_576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1_048_576).toFixed(1)} MB`;
}

function deliveryLine(email: EmailDetail): string {
  switch (email.status) {
    case "SCHEDULED":
      return email.scheduledAt !== email.requestedAt
        ? `Scheduled for ${formatFullDate(email.scheduledAt)} (moved from ${formatFullDate(email.requestedAt)} by rate limits)`
        : `Scheduled for ${formatFullDate(email.scheduledAt)}`;
    case "SENDING":
      return "Sending now…";
    case "SENT":
      return `Sent ${formatFullDate(email.sentAt!)}`;
    case "FAILED":
      return `Failed ${email.failedAt ? formatFullDate(email.failedAt) : ""}${email.error ? ` – ${email.error}` : ""}`;
  }
}

/** Strip the angle-bracket wrapping from nodemailer messageId (<xxx@yyy>) */
function cleanMessageId(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw.replace(/^<|>$/g, "").split("@")[0]?.toUpperCase() ?? "";
}

/* ─── attachment sub-components ─── */

function AttachmentIcon({ contentType, className }: { contentType: string; className?: string }) {
  const cls = className ?? "size-8 text-gray-400";
  if (contentType.startsWith("image/")) return null; // images show preview
  if (contentType === "application/pdf") return <FileText className={`${cls} text-red-400`} />;
  if (contentType.startsWith("application/vnd") || contentType.includes("word") || contentType.includes("excel"))
    return <FileText className={`${cls} text-blue-400`} />;
  return <File className={cls} />;
}

function AttachmentCard({ att }: { att: EmailAttachment }) {
  const isImage = att.contentType.startsWith("image/");
  const dataUrl = `data:${att.contentType};base64,${att.content}`;

  const download = () => {
    const a = document.createElement("a");
    a.href = dataUrl;
    a.download = att.filename;
    a.click();
  };

  return (
    <div className="group relative flex w-[160px] flex-col overflow-hidden rounded-xl border border-[#e8e8e8] bg-white shadow-sm transition hover:shadow-md">
      {/* Preview area */}
      <div className="relative flex h-[108px] w-full items-center justify-center overflow-hidden bg-[#f6f6f6]">
        {isImage ? (
          <img
            src={dataUrl}
            alt={att.filename}
            className="h-full w-full object-cover"
          />
        ) : (
          <AttachmentIcon contentType={att.contentType} className="size-10 text-gray-400" />
        )}

        {/* Download button — appears on hover */}
        <button
          type="button"
          onClick={download}
          aria-label={`Download ${att.filename}`}
          className="absolute top-1.5 right-1.5 hidden rounded-full bg-white/90 p-1 shadow transition hover:bg-white group-hover:flex"
        >
          <Download className="size-3.5 text-gray-600" />
        </button>
      </div>

      {/* Filename + size */}
      <div className="px-2.5 py-2">
        <p
          className="truncate text-[11.5px] font-medium text-[#1f1f1f]"
          title={att.filename}
        >
          {att.filename}
        </p>
        {att.size != null && (
          <p className="mt-0.5 text-[10.5px] text-[#8a8f98]">{formatBytes(att.size)}</p>
        )}
      </div>
    </div>
  );
}

/* ─── sender meta popover ─── */

function SenderMeta({
  email,
  expanded,
  onToggle,
}: {
  email: EmailDetail;
  expanded: boolean;
  onToggle: () => void;
}) {
  const shownAt = email.sentAt ?? email.failedAt ?? email.scheduledAt;

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      {/* Row 1: name + timestamp */}
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[13.5px] font-semibold text-ink">{email.sender.name}</span>
        <time className="shrink-0 text-xs text-muted" dateTime={shownAt}>
          {formatShortDate(shownAt)}
        </time>
      </div>

      {/* Row 2: sender address + "to me" toggle */}
      <button
        type="button"
        onClick={onToggle}
        className="flex items-center gap-1 text-left text-xs text-muted hover:text-ink"
      >
        <span className="truncate">&lt;{email.sender.email}&gt;</span>
        {expanded ? <ChevronUp className="size-3 shrink-0" /> : <ChevronDown className="size-3 shrink-0" />}
      </button>

      {/* Expanded details panel */}
      {expanded && (
        <div className="mt-2 rounded-lg border border-line bg-field px-3 py-2 text-xs text-muted space-y-0.5">
          <div className="flex gap-2">
            <span className="w-10 shrink-0 font-medium text-ink">from</span>
            <span>{email.sender.name} &lt;{email.sender.email}&gt;</span>
          </div>
          <div className="flex gap-2">
            <span className="w-10 shrink-0 font-medium text-ink">to</span>
            <span>{email.recipient}</span>
          </div>
          <div className="flex gap-2">
            <span className="w-10 shrink-0 font-medium text-ink">date</span>
            <span>{formatFullDate(shownAt)}</span>
          </div>
          <div className="flex gap-2">
            <span className="w-10 shrink-0 font-medium text-ink">status</span>
            <StatusBadge email={email} />
          </div>
          {email.previewUrl && (
            <div className="flex gap-2 pt-0.5">
              <span className="w-10 shrink-0 font-medium text-ink">preview</span>
              <a
                href={email.previewUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-brand hover:underline"
              >
                View on Ethereal <ExternalLink className="size-3" />
              </a>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ─── main page ─── */

export function EmailDetailPage() {
  const { id = "" } = useParams();
  const { data: email, isPending, error } = useEmail(id);
  const { data: user } = useCurrentUser();
  const [metaExpanded, setMetaExpanded] = useState(false);

  /* Sanitise HTML from Tiptap — keep all tags it can output */
  const safeBody = useMemo(
    () =>
      email
        ? DOMPurify.sanitize(email.body, {
            ALLOWED_TAGS: [
              "p", "br", "b", "i", "u", "s", "strong", "em", "del",
              "h1", "h2", "h3", "h4", "h5", "h6",
              "ul", "ol", "li",
              "blockquote", "pre", "code",
              "a", "span", "div", "hr",
              "table", "thead", "tbody", "tr", "th", "td",
              "img",
            ],
            ALLOWED_ATTR: [
              "href", "src", "alt", "class", "style",
              "target", "rel", "width", "height",
              "data-text-align",
            ],
            FORCE_BODY: true,
          })
        : "",
    [email],
  );

  if (isPending) return <FullPageSpinner />;

  const userAvatar = user && <Avatar name={user.name} src={user.avatarUrl} />;

  if (error || !email) {
    return (
      <div className="h-full">
        <PageHeader title="Email" backTo="/scheduled" actions={userAvatar} />
        <EmptyState
          icon={<AlertCircle className="size-5" />}
          title="Email not found"
          description={errorMessage(error)}
        />
      </div>
    );
  }

  const backTo = email.status === "SENT" || email.status === "FAILED" ? "/sent" : "/scheduled";
  const msgId = cleanMessageId(email.messageId);
  const hasAttachments = email.attachments && email.attachments.length > 0;

  /* Header title matches Figma: "Subject | MSGID" */
  const headerTitle = (
    <span className="flex min-w-0 items-baseline gap-2">
      <span className="truncate">{email.subject}</span>
      {msgId && (
        <span className="shrink-0 text-sm font-normal text-muted">| {msgId}</span>
      )}
    </span>
  );

  /* Right-side header icons (star, label, more, avatar) */
  const headerActions = (
    <div className="flex items-center gap-2">
      <button type="button" aria-label="Star" className="rounded p-1 text-muted hover:bg-field hover:text-ink">
        <Star className="size-4" />
      </button>
      {hasAttachments && (
        <button type="button" aria-label="Attachments" className="rounded p-1 text-muted hover:bg-field hover:text-ink">
          <Paperclip className="size-4" />
        </button>
      )}
      {userAvatar}
    </div>
  );

  return (
    <div className="h-full overflow-y-auto bg-white">
      <PageHeader title={headerTitle} backTo={backTo} actions={headerActions} />

      <article className="mx-auto max-w-[860px] px-6 pt-2 pb-20">
        {/* ── Sender row ── */}
        <div className="flex items-start gap-3 py-3">
          {/* Avatar */}
          <Avatar name={email.sender.name} className="size-9 shrink-0 text-sm" />

          {/* Meta: name, address, expanded details */}
          <SenderMeta
            email={email}
            expanded={metaExpanded}
            onToggle={() => setMetaExpanded((v) => !v)}
          />
        </div>

        {/* Thin divider */}
        <div className="mb-5 h-px bg-line" />

        {/* ── Email body ── */}
        <div
          className="prose-email text-[13.5px] leading-[1.7] text-ink"
          dangerouslySetInnerHTML={{ __html: safeBody }}
        />

        {/* ── Attachments grid ── */}
        {hasAttachments && (
          <div className="mt-8">
            <p className="mb-3 flex items-center gap-1.5 text-xs font-medium text-muted">
              <Paperclip className="size-3.5" />
              {email.attachments.length}{" "}
              {email.attachments.length === 1 ? "Attachment" : "Attachments"}
            </p>
            <div className="flex flex-wrap gap-3">
              {email.attachments.map((att) => (
                <AttachmentCard key={att.filename} att={att} />
              ))}
            </div>
          </div>
        )}

        {/* Delivery info — subtle bottom bar */}
        <div className="mt-10 flex flex-wrap items-center gap-2 text-xs text-muted">
          <StatusBadge email={email} />
          <span>{deliveryLine(email)}</span>
          {email.previewUrl && (
            <a
              href={email.previewUrl}
              target="_blank"
              rel="noreferrer"
              className="ml-auto inline-flex items-center gap-1 text-brand hover:underline"
            >
              View on Ethereal <ExternalLink className="size-3" />
            </a>
          )}
        </div>
      </article>
    </div>
  );
}
