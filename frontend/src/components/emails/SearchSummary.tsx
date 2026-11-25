interface SearchSummaryProps {
  found: number;
  total: number;
}

export function SearchSummary({ found, total }: SearchSummaryProps) {
  return (
    <div className="px-5 py-2">
      <span
        role="status"
        className="inline-flex items-center rounded-full border border-brand bg-brand-soft px-3 py-1 text-xs font-medium text-brand"
      >
        {found > 0 ? `Found ${found} of ${total}` : "Not found"}
      </span>
    </div>
  );
}
