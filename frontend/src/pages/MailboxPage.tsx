import { ReactNode, useState } from "react";
import { Link } from "react-router-dom";
import { Clock, Send } from "lucide-react";
import { EmailList } from "@/components/emails/EmailList";
import { EmailSearchResults } from "@/components/emails/EmailSearchResults";
import { MailboxToolbar, StatusOption } from "@/components/emails/MailboxToolbar";
import { SearchSummary } from "@/components/emails/SearchSummary";
import { EmptyState } from "@/components/ui/EmptyState";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useEmailCounts, useEmailList, useEmailSearch } from "@/hooks/useEmails";
import type { EmailStatus, MailboxKind } from "@/types/api";

const CONFIG: Record<MailboxKind, { statusOptions: StatusOption[]; emptyTitle: string; emptyText: string; icon: ReactNode }> = {
  scheduled: {
    statusOptions: [
      { value: undefined, label: "All" },
      { value: "SCHEDULED", label: "Scheduled" },
      { value: "SENDING", label: "Sending" },
    ],
    emptyTitle: "No scheduled emails",
    emptyText: "Emails you schedule will wait here until it's their turn to go out.",
    icon: <Clock className="size-5" />,
  },
  sent: {
    statusOptions: [
      { value: undefined, label: "All" },
      { value: "SENT", label: "Sent" },
      { value: "FAILED", label: "Failed" },
    ],
    emptyTitle: "No sent emails yet",
    emptyText: "Once scheduled emails go out, they'll show up here with their delivery status.",
    icon: <Send className="size-5" />,
  },
};

export function MailboxPage({ kind }: { kind: MailboxKind }) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<EmailStatus | undefined>();
  const debouncedSearch = useDebouncedValue(search.trim());
  const config = CONFIG[kind];
  const isElasticsearchSearch = kind === "sent" && debouncedSearch.length > 0;

  const query = useEmailList(kind, { search: isElasticsearchSearch ? "" : debouncedSearch, status });
  const searchQuery = useEmailSearch(debouncedSearch, isElasticsearchSearch);
  const countsQuery = useEmailCounts();
  const emails = query.data?.pages.flatMap((p) => p.items) ?? [];
  const searched = debouncedSearch.length > 0;
  const filtered = Boolean(searched || status);
  const total =
    kind === "sent"
      ? (countsQuery.data?.sent ?? emails.length)
      : countsQuery.data
        ? (countsQuery.data.scheduled ?? 0) + (countsQuery.data.sending ?? 0)
        : emails.length;

  return (
    <div className="flex h-full flex-col">
      <MailboxToolbar
        search={search}
        onSearchChange={setSearch}
        status={status}
        statusOptions={config.statusOptions}
        onStatusChange={setStatus}
        onRefresh={() => query.refetch()}
        refreshing={query.isRefetching}
      />

      <div className="min-h-0 flex-1 overflow-y-auto">
        {isElasticsearchSearch ? (
          <EmailSearchResults
            hits={searchQuery.data?.results ?? []}
            total={total}
            isLoading={searchQuery.isPending}
            error={searchQuery.isError ? searchQuery.error : null}
            onRetry={() => searchQuery.refetch()}
          />
        ) : (
          <>
            {searched && <SearchSummary found={emails.length} total={total} />}
            <EmailList
              emails={emails}
              isLoading={query.isPending}
              error={query.isError ? query.error : null}
              onRetry={() => query.refetch()}
              hasMore={query.hasNextPage}
              isLoadingMore={query.isFetchingNextPage}
              onLoadMore={() => query.fetchNextPage()}
              empty={
                filtered ? (
                  <EmptyState icon={config.icon} title="No matching emails" description="Try a different search or filter." />
                ) : (
                  <EmptyState
                    icon={config.icon}
                    title={config.emptyTitle}
                    description={config.emptyText}
                    action={
                      <Link
                        to="/compose"
                        className="inline-flex h-9 items-center rounded-full border border-brand px-5 text-sm font-medium text-brand hover:bg-brand-soft"
                      >
                        Compose
                      </Link>
                    }
                  />
                )
              }
            />
          </>
        )}
      </div>
    </div>
  );
}
