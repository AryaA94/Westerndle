import { beforeEach, describe, expect, it, vi } from "vitest";
import { arcadiaToken, captureArcadiaToken, forgetArcadiaToken } from "./arcadia";

const loc = (search: string, hash = "") => ({ search, pathname: "/", hash }) as Location;

describe("Arcadia token", () => {
  beforeEach(() => {
    const data = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    });
    forgetArcadiaToken();
  });

  it("is taken from the address, remembered, and removed from the address bar", () => {
    const hist = { replaceState: vi.fn() } as unknown as History;
    expect(captureArcadiaToken(loc("?arcadia=abc.def"), hist)).toBe("abc.def");
    expect(hist.replaceState).toHaveBeenCalledWith(null, "", "/");
    expect(arcadiaToken()).toBe("abc.def");
    expect(localStorage.getItem("westerndle:arcadia")).toBe("abc.def");
  });

  it("keeps other parts of the address", () => {
    const hist = { replaceState: vi.fn() } as unknown as History;
    captureArcadiaToken(loc("?c=d102.4&arcadia=t", "#x"), hist);
    expect(hist.replaceState).toHaveBeenCalledWith(null, "", "/?c=d102.4#x");
  });

  it("a newer token replaces the old one, and with none in the address the stored one stays", () => {
    const hist = { replaceState: vi.fn() } as unknown as History;
    captureArcadiaToken(loc("?arcadia=one"), hist);
    captureArcadiaToken(loc("?arcadia=two"), hist);
    expect(arcadiaToken()).toBe("two");
    expect(captureArcadiaToken(loc(""), hist)).toBe("two");
  });

  it("ignores empty or absurdly long tokens", () => {
    const hist = { replaceState: vi.fn() } as unknown as History;
    expect(captureArcadiaToken(loc("?arcadia="), hist)).toBeNull();
    expect(captureArcadiaToken(loc("?arcadia=" + "x".repeat(601)), hist)).toBeNull();
  });
});
