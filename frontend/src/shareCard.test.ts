import { describe, expect, it } from "vitest";
import { dailyCard, streakCard } from "./shareCard";
import type { Feedback } from "./types";

const fb = (z: "correct" | "close" | "wrong", correct = false): Feedback => ({
  buildingId: "x", name: "Secret Hall", correct,
  zone: { value: "Core", match: z }, category: { value: "Academic", match: "wrong" },
  yearBuilt: { value: 1960, match: "close", hint: "higher" }, size: { value: 40000, match: "correct", hint: null },
  distanceM: 100, direction: "N", proximity: 90, photo: null, lat: 43, lon: -81,
});

describe("share card contents", () => {
  const card = dailyCard({ mode: "daily", puzzle: 12, guesses: [fb("wrong"), fb("correct", true)], won: true, maxGuesses: 7, url: "https://x.test" });
  it("shows the puzzle, score and one row per guess", () => {
    expect(card).toMatchObject({ title: "Daily #12", headline: "2/7", maxRows: 7 });
    expect(card.rows).toEqual([["wrong", "wrong", "close", "correct"], ["correct", "wrong", "close", "correct"]]);
  });
  it("never includes the building name", () => {
    expect(JSON.stringify(card)).not.toContain("Secret Hall");
  });
  it("marks a loss and a photo puzzle", () => {
    const lost = dailyCard({ mode: "photo", puzzle: 3, guesses: [fb("wrong")], won: false, maxGuesses: 6, url: "u" });
    expect(lost).toMatchObject({ title: "Photo #3", headline: "X/6", sub: "Out of guesses" });
  });
  it("describes an endless run", () => {
    expect(streakCard({ current: 5, best: 9, seen: [], over: true }, "u")).toMatchObject({ title: "Endless", headline: "5", sub: "buildings in a row", maxRows: 0 });
    expect(streakCard({ current: 1, best: 1, seen: [], over: true }, "u").sub).toBe("building in a row");
  });
});
