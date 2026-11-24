import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProtectedRoute } from "@/components/layout/ProtectedRoute";
import { ApiError } from "@/lib/api";

const useCurrentUser = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/useAuth", () => ({ useCurrentUser }));

function renderRoute() {
  return render(
    <MemoryRouter initialEntries={["/scheduled"]}>
      <Routes>
        <Route element={<ProtectedRoute />}>
          <Route path="/scheduled" element={<div>private page</div>} />
        </Route>
        <Route path="/login" element={<div>login page</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(cleanup);

describe("ProtectedRoute", () => {
  it("redirects unauthenticated users to login", () => {
    useCurrentUser.mockReturnValue({ data: undefined, isPending: false, isError: true, error: new ApiError(401, "Unauthorized") });
    renderRoute();
    expect(screen.getByText("login page")).toBeInTheDocument();
  });

  it("shows an error instead of redirecting when the API is unavailable", () => {
    useCurrentUser.mockReturnValue({ data: undefined, isPending: false, isError: true, error: new ApiError(500, "Server down") });
    renderRoute();
    expect(screen.getByText("Couldn't load your account")).toBeInTheDocument();
    expect(screen.getByText("Server down")).toBeInTheDocument();
  });

  it("renders protected content for an authenticated user", () => {
    useCurrentUser.mockReturnValue({
      data: { id: "u1", name: "User", email: "user@example.test", avatarUrl: null },
      isPending: false,
      isError: false,
      error: null,
    });
    renderRoute();
    expect(screen.getByText("private page")).toBeInTheDocument();
  });
});
