// Per-column filters for the list tables (ObjectList). Each column's filter becomes
// keys in the search request's `query`, matched by the backend's filter() as:
//   name                -> contains, any case (and the type's filterAliases)
//   key~ (regex)        -> any case; on a list field the regex sees the list's JSON text
//   tags__any, __all    -> LIKE patterns, any case; any (or all) of them must match one
//                          of the tags; the same for the other tag lists
//   key__in             -> exact, any of
//   created / modified  -> ">date" = on or after, "<date" = on or before; one bound only
import type { FieldDefinition } from "@/definitions/types";

export type ColumnFilterKind = "name" | "text" | "tags" | "choices" | "date";

export interface ColumnFilterSpec {
  kind: ColumnFilterKind;
  /** The values a "choices" filter offers. */
  choices?: string[];
}

export interface DateFilter {
  bound: "after" | "before";
  /** YYYY-MM-DD */
  date: string;
}

export interface TagFilter {
  match: "any" | "all";
  /** Parts of tag names; a "quoted" one is a whole name. */
  terms: string[];
}

export type ColumnFilterValue = string | string[] | DateFilter | TagFilter;

export type ColumnQuery = Record<string, string | string[]>;

/** Columns that are computed per request and cannot be filtered on. */
const UNFILTERABLE_FIELDS = new Set(["total_links"]);
const DATE_FIELDS = new Set(["created", "modified"]);
const TAG_FIELDS = new Set(["tags", "relevant_tags", "dfiq_tags"]);
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** The filter a list column offers, or null when it has none. */
export function columnFilterFor(field: FieldDefinition): ColumnFilterSpec | null {
  if (UNFILTERABLE_FIELDS.has(field.field)) {
    return null;
  }
  if (field.field === "name") {
    return { kind: "name" };
  }
  if (TAG_FIELDS.has(field.field)) {
    return { kind: "tags" };
  }
  if (DATE_FIELDS.has(field.field)) {
    return { kind: "date" };
  }
  if (field.type === "date" || field.type === "datetime") {
    // first_seen / last_seen: the backend only compares created and modified.
    return null;
  }
  if (field.type === "option" && field.choices) {
    return { kind: "choices", choices: field.choices };
  }
  if (field.type === "text" || field.type === "list" || field.type === "option-custom") {
    return { kind: "text" };
  }
  return null;
}

/** Escapes text so the backend's regex matches it literally. */
export function escapeRegex(text: string): string {
  return text.replace(/[\\^$.|?*+()[\]{}]/g, "\\$&");
}

function cleanList(value: ColumnFilterValue | undefined): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.map(item => item.trim()).filter(item => item !== "");
}

function cleanText(value: ColumnFilterValue | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

export function isDateFilter(value: ColumnFilterValue | undefined): value is DateFilter {
  return typeof value === "object" && "date" in value;
}

export function isTagFilter(value: ColumnFilterValue | undefined): value is TagFilter {
  return typeof value === "object" && "terms" in value;
}

/** The LIKE pattern for one typed tag: part of a name, or the whole name when quoted. */
function tagPattern(term: string): string {
  const quoted = /^"(.+)"$/.exec(term);
  const text = (quoted ? quoted[1].trim() : term).replace(/[\\%_]/g, "\\$&");
  return quoted ? text : `%${text}%`;
}

/** The query keys for every active column filter. Empty values send nothing. */
export function buildColumnQuery(
  specs: Record<string, ColumnFilterSpec>,
  values: Record<string, ColumnFilterValue | undefined>
): ColumnQuery {
  const query: ColumnQuery = {};
  for (const [key, spec] of Object.entries(specs)) {
    const value = values[key];
    switch (spec.kind) {
      case "name": {
        const text = cleanText(value);
        if (text) {
          query.name = text;
        }
        break;
      }
      case "text": {
        const text = cleanText(value);
        if (text) {
          query[`${key}~`] = escapeRegex(text);
        }
        break;
      }
      case "tags": {
        if (isTagFilter(value)) {
          const patterns = cleanList(value.terms).map(tagPattern);
          if (patterns.length) {
            query[`${key}__${value.match}`] = patterns;
          }
        }
        break;
      }
      case "choices": {
        const list = cleanList(value);
        if (list.length) {
          query[`${key}__in`] = list;
        }
        break;
      }
      case "date": {
        if (isDateFilter(value) && DATE_PATTERN.test(value.date)) {
          query[key] = (value.bound === "after" ? ">" : "<") + value.date;
        }
        break;
      }
    }
  }
  return query;
}

/** Whether a filter value would add anything to the query. */
export function isActiveFilter(value: ColumnFilterValue | undefined): boolean {
  if (isDateFilter(value)) {
    return DATE_PATTERN.test(value.date);
  }
  if (isTagFilter(value)) {
    return cleanList(value.terms).length > 0;
  }
  if (Array.isArray(value)) {
    return cleanList(value).length > 0;
  }
  return cleanText(value) !== "";
}
