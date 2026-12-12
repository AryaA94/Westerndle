import { describe, expect, it } from "vitest";
import { applyResult, challengeUrl, compareChallenge, emptyStats, finishStreakRound, parseChallenge, upgradeGame, streakExclude, formatDistance, formatSize, searchBuildings, shareText, streakShareText } from "./logic";
import type { Feedback, GameState, StreakRun } from "./types";

const fb = (over: Partial<Feedback>): Feedback => ({
  buildingId: "x", name: "X", correct: false,
  zone: { value: "Core", match: "wrong" },
  category: { value: "Academic", match: "correct" },
  yearBuilt: { value: 1960, match: "close", hint: "higher" },
  size: { value: 40000, match: "wrong", hint: "lower" },
  distanceM: 420, direction: "NE", proximity: 83, photo: null, lat: 43, lon: -81,
  ...over,
});

describe("shareText", () => {
  it("renders a spoiler-free grid", () => {
    const text = shareText({
      puzzle: 77,
      guesses: [fb({}), fb({ correct: true, zone: { value: "Core", match: "correct" }, yearBuilt: { value: 1960, match: "correct", hint: null }, size: { value: 40000, match: "correct", hint: null } })],
      won: true, maxGuesses: 8, url: "https://example.com",
    });
    expect(text).toBe("Westerndle #77 2/8\n⬜🟪🟨⬜ ↗️ 420 m\n🟪🟪🟪🟪 🎓\nhttps://example.com");
    expect(text).not.toContain("X");
  });
  it("labels photo puzzles", () => {
    expect(shareText({ puzzle: 9, photo: true, guesses: [fb({})], won: false, maxGuesses: 8, url: "u" })).toMatch(/^Westerndle 📷 #9 X\/8/);
  });
  it("marks a loss with X", () => {
    expect(shareText({ puzzle: 3, guesses: [fb({})], won: false, maxGuesses: 8, url: "u" })).toMatch(/^Westerndle #3 X\/8/);
  });
});

it("formats distances", () => {
  expect(formatDistance(999)).toBe("999 m");
  expect(formatDistance(1250)).toBe("1.3 km");
});

describe("searchBuildings", () => {
  const all = [
    { id: "ucc", name: "University Community Centre", aliases: ["UCC"] },
    { id: "uc", name: "University College", aliases: ["UC"] },
    { id: "wl", name: "D.B. Weldon Library", aliases: ["Weldon"] },
  ];
  it("puts exact alias matches first", () => {
    expect(searchBuildings(all, "uc", new Set()).map((b) => b.id)).toEqual(["uc", "ucc"]);
  });
  it("matches words inside names and ignores punctuation", () => {
    expect(searchBuildings(all, "library", new Set()).map((b) => b.id)).toEqual(["wl"]);
    expect(searchBuildings(all, "db wel", new Set()).map((b) => b.id)).toEqual(["wl"]);
  });
  it("hides already-guessed buildings", () => {
    expect(searchBuildings(all, "uc", new Set(["uc"])).map((b) => b.id)).toEqual(["ucc"]);
  });
});

describe("applyResult", () => {
  it("builds and breaks streaks", () => {
    let s = emptyStats(8);
    s = applyResult(s, 10, true, 3);
    s = applyResult(s, 11, true, 5);
    expect(s.streak).toBe(2);
    s = applyResult(s, 13, true, 2); // skipped day 12
    expect(s.streak).toBe(1);
    s = applyResult(s, 14, false, 8);
    expect(s).toMatchObject({ played: 4, wins: 3, streak: 0, maxStreak: 2 });
    expect(s.distribution.slice(0, 5)).toEqual([0, 1, 1, 0, 1]);
  });
  it("ignores a puzzle counted twice", () => {
    const s = applyResult(emptyStats(8), 10, true, 3);
    expect(applyResult(s, 10, true, 3)).toBe(s);
  });
});

describe("endless runs", () => {
  const fresh: StreakRun = { current: 0, best: 4, seen: [], over: false };
  it("counts wins and remembers buildings", () => {
    const r = finishStreakRound(finishStreakRound(fresh, "uc", true), "mc", true);
    expect(r).toMatchObject({ current: 2, best: 4, seen: ["uc", "mc"], over: false });
  });
  it("ends on a miss and updates the best", () => {
    let r = fresh;
    for (const id of ["a", "b", "c", "d", "e"]) r = finishStreakRound(r, id, true);
    r = finishStreakRound(r, "f", false);
    expect(r).toMatchObject({ current: 5, best: 5, over: true });
  });
  it("shares the streak", () => {
    expect(streakShareText(3, 7, "u")).toBe("Westerndle Endless: 3 in a row\n🔥🔥🔥\nBest: 7\nu");
    expect(streakShareText(0, 7, "u")).toContain("🧊");
  });
});

describe("streakExclude", () => {
  it("avoids everything seen when there's room", () => {
    expect(streakExclude(["a", "b"], 42)).toEqual(["a", "b"]);
  });
  it("leaves one building free once all have been used, never the latest", () => {
    const seen = Array.from({ length: 45 }, (_, i) => `b${i % 42}`);
    const ex = streakExclude(seen, 42);
    expect(ex).toHaveLength(41);
    expect(ex).toContain(seen[seen.length - 1]);
  });
  it("copes before the building list has loaded", () => {
    expect(streakExclude(["a"], 0)).toEqual([]);
  });
});

it("caps the seen list on very long runs", () => {
  let r: StreakRun = { current: 0, best: 0, seen: [], over: false };
  for (let i = 0; i < 250; i++) r = finishStreakRound(r, `b${i}`, true);
  expect(r.seen).toHaveLength(200);
  expect(r.current).toBe(250);
});

describe("friend challenges", () => {
  it("round-trips a link", () => {
    expect(challengeUrl("https://w.test", "daily", 102, 4)).toBe("https://w.test/?c=d102.4");
    expect(parseChallenge("?c=d102.4")).toEqual({ mode: "daily", puzzle: 102, score: 4 });
    expect(parseChallenge(new URL(challengeUrl("https://w.test", "photo", 7, null)).search)).toEqual({ mode: "photo", puzzle: 7, score: null });
  });
  it("ignores anything malformed", () => {
    for (const bad of ["", "?c=", "?c=d102", "?c=x102.4", "?c=d102.0", "?c=d102.99", "?c=d1.2.3", "?c=d102.4<script>", "?other=d102.4"]) {
      expect(parseChallenge(bad)).toBeNull();
    }
  });
  it("compares scores, a miss losing to any solve", () => {
    expect(compareChallenge(3, 4)).toBe("win");
    expect(compareChallenge(4, 4)).toBe("tie");
    expect(compareChallenge(5, 4)).toBe("lose");
    expect(compareChallenge(7, null)).toBe("win");
    expect(compareChallenge(null, 7)).toBe("lose");
    expect(compareChallenge(null, null)).toBe("both-missed");
  });
});

describe("formatSize", () => {
  it("rounds big buildings to thousands", () => {
    expect(formatSize(76226)).toBe("76k ft²");
    expect(formatSize(8400)).toBe("8,400 ft²");
  });
});

it("shows unknown tiles as black squares in the share text", () => {
  const g = fb({ yearBuilt: { value: null, match: "unknown", hint: null } });
  expect(shareText({ puzzle: 1, guesses: [g], won: false, maxGuesses: 7, url: "u" })).toContain("⬜🟪⬛⬜");
});

describe("upgradeGame", () => {
  it("gives old saved guesses an unknown size tile instead of crashing", () => {
    const old = { ...fb({}), floors: { value: 4, match: "close", hint: null } } as unknown as Feedback;
    delete (old as Partial<Feedback>).size;
    const game = { mode: "daily", puzzle: 1, maxGuesses: 7, hintAfter: 5, guesses: [old], status: "playing" } as GameState;
    expect(upgradeGame(game)!.guesses[0].size).toEqual({ value: null, match: "unknown", hint: null });
  });
  it("leaves current games and missing games alone", () => {
    const g = { mode: "daily", puzzle: 1, maxGuesses: 7, hintAfter: 5, guesses: [fb({})], status: "playing" } as GameState;
    expect(upgradeGame(g)!.guesses[0]).toEqual(g.guesses[0]);
    expect(upgradeGame(undefined)).toBeUndefined();
  });
});
