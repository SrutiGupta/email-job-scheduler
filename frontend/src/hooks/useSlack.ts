import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, errorMessage, type SlackStatus } from "@/lib/api";

export const slackKey = ["slack-status"] as const;

export function useSlack() {
  const queryClient = useQueryClient();

  const status = useQuery<SlackStatus>({
    queryKey: slackKey,
    queryFn: api.slackStatus,
    staleTime: 60 * 1000,
  });

  const connect = useMutation({
    mutationFn: api.connectSlack,
    onSuccess: (data) => {
      if (data?.url) {
        window.location.assign(data.url);
      }
    },
    onError: (err) => {
      toast.error(errorMessage(err));
    },
  });

  const disconnect = useMutation({
    mutationFn: api.disconnectSlack,
    onSuccess: () => {
      queryClient.setQueryData<SlackStatus>(slackKey, {
        connected: false,
        team: null,
        channel: null,
      });
      queryClient.invalidateQueries({ queryKey: slackKey });
      toast.success("Slack disconnected successfully");
    },
    onError: (err) => {
      toast.error(errorMessage(err));
    },
  });

  // Handle OAuth callback redirects in URL query params (?slack=connected, ?slack=error)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const slackParam = params.get("slack");
    if (!slackParam) return;

    if (slackParam === "connected") {
      toast.success("Slack connected successfully! Rate-limit alerts are active.");
      queryClient.invalidateQueries({ queryKey: slackKey });
    } else if (slackParam === "error") {
      toast.error("Failed to connect Slack. Please try again.");
    } else if (slackParam === "not_configured") {
      toast.error("Slack OAuth is not configured on the backend server.");
    }

    params.delete("slack");
    const newSearch = params.toString();
    const newUrl = `${window.location.pathname}${newSearch ? `?${newSearch}` : ""}${window.location.hash}`;
    window.history.replaceState({}, "", newUrl);
  }, [queryClient]);

  return { status, connect, disconnect };
}
