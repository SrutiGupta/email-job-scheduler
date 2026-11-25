import { Link } from "react-router-dom";
import { AlertCircle, Search } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { errorMessage } from "@/lib/api";
import { formatShortDate } from "@/lib/format";
import type { EmailSearchHit } from "@/types/api";
import { EmailRowSkeleton } from "./EmailRow";
import { SearchSummary } from "./SearchSummary";

interface EmailSearchResultsProps {
  hits: EmailSearchHit[];
  total: number;
  isLoading: boolean;
  error: unknown;
  onRetry: () => void;
}

export function EmailSearchResults({ hits, total, isLoading, error, onRetry }: EmailSearchResultsProps) {
  if (isLoading) {
    return (
      <div aria-busy="true" aria-label="Searching emails">
        {Array.from({ length: 6 }, (_, i) => (
          <EmailRowSkeleton key={i} />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <EmptyState
        icon={<AlertCircle className="size-5" />}
        title="Search unavailable"
        description={errorMessage(error)}
        action={
          <Button variant="outline" size="sm" onClick={onRetry}>
            Try again
          </Button>
        }
      />
    );
  }

  return (
    <div>
      <SearchSummary found={hits.length} total={total} />
      {hits.length === 0 ? (
        <EmptyState icon={<Search className="size-5" />} title="Not found" description="Try a different search." />
      ) : (
        hits.map((hit) => (
          <Link
            key={hit.id}
            to={`/emails/${hit.id}`}
            className="group flex items-center gap-4 border-b border-line px-5 py-3.5 text-sm transition-colors hover:bg-[#fafafa]"
          >
            <span className="w-40 shrink-0 truncate" title={hit.recipient}>
              To: {hit.recipient}
            </span>
            <span className="min-w-0 flex-1 truncate font-medium">{hit.subject}</span>
            <time className="shrink-0 text-xs text-muted" dateTime={hit.sentAt}>
              {formatShortDate(hit.sentAt)}
            </time>
          </Link>
        ))
      )}
    </div>
  );
}
