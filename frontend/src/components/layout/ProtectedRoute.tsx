import { AlertCircle } from "lucide-react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { EmptyState } from "@/components/ui/EmptyState";
import { FullPageSpinner } from "@/components/ui/Spinner";
import { useCurrentUser } from "@/hooks/useAuth";
import { ApiError, errorMessage } from "@/lib/api";

export function ProtectedRoute() {
  const { data: user, isPending, isError, error } = useCurrentUser();
  const location = useLocation();

  const isUnauthorized =
    (error instanceof ApiError && error.status === 401) ||
    (error as any)?.status === 401 ||
    (error as any)?.message?.toLowerCase()?.includes("unauthorized") ||
    (error as any)?.message?.toLowerCase()?.includes("not authenticated");

  if (isPending) return <FullPageSpinner />;
  if (isError && !isUnauthorized) {
    return (
      <div className="h-full">
        <EmptyState
          icon={<AlertCircle className="size-5" />}
          title="Couldn't load your account"
          description={errorMessage(error)}
        />
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <Outlet />;
}
