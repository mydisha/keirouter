import { describe, expect, it } from "vitest";
import { questionsToRows, rowsToQuestions, type QuestionRow } from "./systemone";

const questions = {
  billing: { type: "noul", instructions: "About billing?" },
  tone: { type: "choice", criteria: { angry: "Upset: hostile", calm: null } },
  urgency: { type: "score", instructions: "How urgent?", criteria: ["Can wait", "Today"] },
};

const row = (over: Partial<QuestionRow>): QuestionRow => ({ id: "q", type: "noul", instructions: "", criteria: "", ...over });

describe("System One questions", () => {
  it("round-trips through the form rows", () => {
    expect(rowsToQuestions(questionsToRows(questions)!)).toEqual(questions);
  });

  it("refuses to load what the fields would lose", () => {
    expect(questionsToRows({ q: { type: "box" } })).toBeNull();
    expect(questionsToRows({ q: { type: "noul", instructions: { task: "x" } } })).toBeNull();
    expect(questionsToRows({ q: { type: "noul", criteria: { true: "yes" } } })).toBeNull();
    expect(questionsToRows({ q: { type: "score", criteria: ["two\nlines"] } })).toBeNull();
    expect(questionsToRows({ q: { type: "choice", criteria: { "a:b": null } } })).toBeNull();
    expect(questionsToRows([])).toBeNull();
  });

  it("rejects incomplete or ambiguous rows", () => {
    expect(() => rowsToQuestions([])).toThrow();
    expect(() => rowsToQuestions([row({ id: " " })])).toThrow();
    expect(() => rowsToQuestions([row({}), row({})])).toThrow(/twice/);
    expect(() => rowsToQuestions([row({ type: "score" })])).toThrow(/level/);
    expect(() => rowsToQuestions([row({ type: "choice", criteria: "a\na: again" })])).toThrow(/repeated/);
  });
});
