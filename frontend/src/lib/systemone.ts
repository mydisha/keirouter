// Converts System One questions between the playground's input fields and the
// API's JSON shape.

export type QuestionType = "noul" | "choice" | "score";

export interface QuestionRow {
  id: string;
  type: QuestionType;
  instructions: string;
  /** One per line: "name: description" for choice, a level for score. */
  criteria: string;
}

function lines(text: string): string[] {
  return text.split("\n").map((l) => l.trim()).filter(Boolean);
}

/** Builds the questions object; throws with a message the user can act on. */
export function rowsToQuestions(rows: QuestionRow[]): Record<string, unknown> {
  if (!rows.length) throw new Error("Add at least one question.");
  const out = new Map<string, unknown>();
  for (const row of rows) {
    const id = row.id.trim();
    if (!id) throw new Error("Every question needs a name.");
    if (out.has(id)) throw new Error(`Question name "${id}" is used twice.`);
    const question: Record<string, unknown> = { type: row.type };
    if (row.instructions.trim()) question.instructions = row.instructions.trim();
    if (row.type !== "noul") {
      const items = lines(row.criteria);
      if (!items.length) {
        throw new Error(`"${id}" needs at least one ${row.type === "choice" ? "option" : "level"}.`);
      }
      if (row.type === "score") {
        question.criteria = items;
      } else {
        const options = new Map<string, string | null>();
        for (const item of items) {
          const colon = item.indexOf(":");
          const name = (colon < 0 ? item : item.slice(0, colon)).trim();
          if (!name || options.has(name)) throw new Error(`"${id}" has an empty or repeated option name.`);
          options.set(name, colon < 0 ? null : item.slice(colon + 1).trim() || null);
        }
        question.criteria = Object.fromEntries(options);
      }
    }
    out.set(id, question);
  }
  return Object.fromEntries(out);
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isLine = (v: unknown): v is string => typeof v === "string" && v !== "" && v === v.trim() && !v.includes("\n");

/**
 * Turns a questions object into form rows. Returns null when the fields cannot
 * hold it without losing something (structured instructions, box, ...).
 */
export function questionsToRows(questions: unknown): QuestionRow[] | null {
  if (!isObject(questions)) return null;
  const rows: QuestionRow[] = [];
  for (const [id, q] of Object.entries(questions)) {
    if (!isObject(q) || Object.keys(q).some((k) => !["type", "instructions", "criteria"].includes(k))) return null;
    const { type, instructions = "", criteria } = q;
    if (typeof instructions !== "string") return null;
    let text = "";
    if (type === "noul") {
      if (criteria !== undefined) return null;
    } else if (type === "score") {
      if (!Array.isArray(criteria) || !criteria.every(isLine)) return null;
      text = criteria.join("\n");
    } else if (type === "choice") {
      if (!isObject(criteria)) return null;
      const entries = Object.entries(criteria);
      if (!entries.every(([name, d]) => isLine(name) && !name.includes(":") && (d === null || isLine(d)))) return null;
      text = entries.map(([name, d]) => (d === null ? name : `${name}: ${String(d)}`)).join("\n");
    } else {
      return null;
    }
    rows.push({ id, type, instructions, criteria: text });
  }
  return rows;
}
