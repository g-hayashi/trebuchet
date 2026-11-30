import { waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Route } from "@/routes/e/$entityId/work-hours";
import { mockApi } from "../mock-api";
import { renderRoute } from "../render-route";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("工数の入力（古いブックマーク。005 FR-005）", () => {
  it("対象月つきで開くと、請求書を作る画面へ同じ月で移る", async () => {
    mockApi({});
    const { router } = renderRoute(Route, {
      path: "/e/$entityId/work-hours",
      url: "/e/e1/work-hours?month=2026-10",
    });
    await waitFor(() => expect(router.state.location.pathname).toBe("/e/e1/invoices/new"));
    expect(router.state.location.search).toEqual({ month: "2026-10" });
  });

  it("対象月がなければ月を付けずに移る", async () => {
    mockApi({});
    const { router } = renderRoute(Route, {
      path: "/e/$entityId/work-hours",
      url: "/e/e1/work-hours",
    });
    await waitFor(() => expect(router.state.location.pathname).toBe("/e/e1/invoices/new"));
    expect(router.state.location.search).toEqual({});
  });
});
