import type { Page, Route } from "@playwright/test";

import { test, expect } from "./fixtures";

/**
 * Covers the per-column filters of the shared ObjectList (components/ColumnFilter.vue),
 * shown on EntitySearch, IndicatorSearch and DFIQSearch. Each filter adds keys to the
 * search request's `query`; these tests assert on the request bodies the backend gets.
 */

type SearchBody = {
  type?: string;
  query?: Record<string, unknown>;
  sorting?: Array<[string, boolean]>;
  page?: number;
  count?: number;
};

const TOTAL_MALWARE = 60;

/** One page of malware rows, sized like the request asked for. */
function malwareRows(body: SearchBody) {
  const count = body.count || 20;
  const start = (body.page ?? 0) * count;
  const size = Math.max(0, Math.min(count, TOTAL_MALWARE - start));
  return Array.from({ length: size }, (_, i) => ({
    id: `m${start + i + 1}`,
    name: `Row ${start + i + 1}`,
    type: "malware",
    root_type: "entity",
    tags: [],
    aliases: [],
    created: "2026-03-23T10:00:00Z",
    modified: "2026-03-23T10:00:00Z",
    total_links: 0
  }));
}

async function fulfillJson(route: Route, body: unknown) {
  await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
}

/**
 * The visible tab's panel. Every type's ObjectList is rendered (eager window items), and
 * two panels show while the tab switch animates, so table lookups are scoped to this one.
 */
function activePanel(page: Page) {
  return page.locator(".v-window-item--active");
}

/**
 * The first page load compiles the app on a cold dev server (Playwright starts one per
 * run), which can take longer than the default 5 s.
 */
const FIRST_RENDER_MS = 15_000;

function firstRow(page: Page) {
  return activePanel(page).locator("tbody tr").filter({ hasText: "Row 1" }).first();
}

function openFilter(page: Page, title: string) {
  return activePanel(page)
    .getByRole("button", { name: new RegExp(`^Filter ${title}`) })
    .click();
}

test.describe("List column filters", () => {
  let searchRequests: SearchBody[];

  const lastRequest = (type: string) => searchRequests.filter(request => request.type === type).at(-1) ?? {};
  const lastQuery = (type: string) => lastRequest(type).query;
  const lastMalwareQuery = () => lastQuery("malware");
  const lastMalware = () => lastRequest("malware");
  const malwareRequestCount = () => searchRequests.filter(request => request.type === "malware").length;

  test.beforeEach(async ({ page }) => {
    searchRequests = [];

    await page.route("**/api/v2/auth/me", route =>
      fulfillJson(route, { username: "testadmin", admin: true, email: "test@example.com" })
    );
    await page.route("**/api/v2/system/config", route =>
      fulfillJson(route, { rbac_enabled: true, agents_enabled: false })
    );
    // One ObjectList per entity type hits this; malware (auto-selected, the first with
    // results) and threat-actor have results.
    await page.route("**/api/v2/entities/search", async route => {
      const body: SearchBody = route.request().postDataJSON();
      searchRequests.push(body);
      if (body.type === "malware") {
        await fulfillJson(route, { entities: malwareRows(body), total: TOTAL_MALWARE });
        return;
      }
      if (body.type === "threat-actor") {
        const actor = { ...malwareRows({ count: 1 })[0], id: "t1", name: "APT28", type: "threat-actor" };
        await fulfillJson(route, {
          entities: [{ ...actor, first_seen: "2020-01-01T00:00:00Z", last_seen: "2026-01-01T00:00:00Z" }],
          total: 1
        });
        return;
      }
      await fulfillJson(route, { entities: [], total: 0 });
    });
  });

  test.describe("text filters", () => {
    test.beforeEach(async ({ page }) => {
      await page.goto("/entities");
      await expect(firstRow(page)).toBeVisible({ timeout: FIRST_RENDER_MS });
    });

    test("a text filter matches any case through an escaped regex key", async ({ page }) => {
      await openFilter(page, "Family");
      // No Enter: the filter applies by itself once typing pauses.
      await page.getByRole("textbox", { name: "Family contains" }).fill("Banking.Trojan");
      await expect.poll(lastMalwareQuery).toEqual({ "family~": "Banking\\.Trojan" });
    });

    test("a text filter escapes every regex metacharacter", async ({ page }) => {
      await openFilter(page, "Family");
      const field = page.getByRole("textbox", { name: "Family contains" });
      await field.fill(String.raw`a.b*c(d)[e]{f}|g^h$i+j?k\l`);
      await field.press("Enter");
      await expect
        .poll(lastMalwareQuery)
        .toEqual({ "family~": String.raw`a\.b\*c\(d\)\[e\]\{f\}\|g\^h\$i\+j\?k\\l` });
    });

    test("the name filter sends name as typed", async ({ page }) => {
      await openFilter(page, "Name");
      const field = page.getByRole("textbox", { name: "Name contains" });
      await field.fill("zeus");
      await field.press("Enter");
      await expect.poll(lastMalwareQuery).toEqual({ name: "zeus" });
    });

    test("opening a filter or pressing Enter in it does not sort", async ({ page }) => {
      expect(lastMalware().sorting).toEqual([["name", true]]);

      // Keyboard: Enter on the funnel opens it; the header cell sorts on Enter.
      await activePanel(page)
        .getByRole("button", { name: /^Filter Name/ })
        .focus();
      await page.keyboard.press("Enter");
      const field = page.getByRole("textbox", { name: "Name contains" });
      await field.fill("zeus");
      await field.press("Enter");
      await expect.poll(lastMalwareQuery).toEqual({ name: "zeus" });
      await page.keyboard.press("Escape");

      // Mouse: a click on the funnel of a sortable column; its header cell sorts on click.
      await openFilter(page, "Created");
      await expect(page.getByLabel("Created date")).toBeVisible();
      await page.keyboard.press("Escape");

      const malwareSorts = searchRequests
        .filter(request => request.type === "malware")
        .map(request => JSON.stringify(request.sorting));
      expect(malwareSorts.every(sorting => sorting === '[["name",true]]')).toBe(true);

      // The title itself still sorts.
      await activePanel(page)
        .getByRole("columnheader", { name: /Created/ })
        .getByText("Created", { exact: true })
        .click();
      await expect.poll(() => lastMalware().sorting).toEqual([["created", true]]);
    });

    test("closing a filter with its own button does not sort", async ({ page }) => {
      // Vuetify's menu activator stops this click itself. (The button's own @click.stop
      // covers the 50 ms after a menu closes, when the activator lets a click through;
      // a test cannot time that.) This pins the behaviour across Vuetify upgrades.
      // Created is sortable, so a click that reached its header cell would sort.
      await openFilter(page, "Created");
      await expect(page.getByLabel("Created date")).toBeVisible();
      await openFilter(page, "Created");
      await expect(page.getByLabel("Created date")).toBeHidden();
      await page.waitForTimeout(300);

      const malwareSorts = searchRequests
        .filter(request => request.type === "malware")
        .map(request => JSON.stringify(request.sorting));
      expect(malwareSorts.every(sorting => sorting === '[["name",true]]')).toBe(true);
    });

    test("clearing or blanking a filter removes its key", async ({ page }) => {
      await openFilter(page, "Family");
      const field = page.getByRole("textbox", { name: "Family contains" });
      await field.fill("x");
      await field.press("Enter");
      await expect.poll(lastMalwareQuery).toEqual({ "family~": "x" });

      // Only spaces counts as empty: no "family~": "" is ever sent.
      await field.fill("   ");
      await field.press("Enter");
      await expect.poll(lastMalwareQuery).toEqual({});

      await field.fill("x");
      await field.press("Enter");
      await expect.poll(lastMalwareQuery).toEqual({ "family~": "x" });
      await page.getByRole("button", { name: "Clear" }).click();
      await expect.poll(lastMalwareQuery).toEqual({});

      expect(searchRequests.every(request => request.query?.["family~"] !== "")).toBe(true);
    });

    test("keeps the page size and sort and goes back to page 1", async ({ page }) => {
      // The select's combobox input has no box of its own; click its visible selection.
      await activePanel(page).locator(".v-data-table-footer__items-per-page .v-select__selection").click();
      await page.getByRole("option", { name: "50", exact: true }).click();
      await expect.poll(() => lastMalware().count).toBe(50);

      await activePanel(page)
        .getByRole("columnheader", { name: /Created/ })
        .getByText("Created", { exact: true })
        .click();
      await expect.poll(() => lastMalware().sorting).toEqual([["created", true]]);
      const pageCountSortQuery = () => [
        lastMalware().page,
        lastMalware().count,
        lastMalware().sorting,
        lastMalwareQuery()
      ];

      // On page 1 the table has no page change of its own to reload with.
      await openFilter(page, "Family");
      const field = page.getByRole("textbox", { name: "Family contains" });
      await field.fill("x");
      await field.press("Enter");
      await expect.poll(pageCountSortQuery).toEqual([0, 50, [["created", true]], { "family~": "x" }]);
      await page.keyboard.press("Escape");

      await activePanel(page).getByRole("button", { name: "Next page" }).click();
      await expect.poll(() => lastMalware().page).toBe(1);

      await openFilter(page, "Family");
      await field.fill("y");
      await field.press("Enter");
      await expect.poll(pageCountSortQuery).toEqual([0, 50, [["created", true]], { "family~": "y" }]);
    });

    test("an older response does not replace a newer one", async ({ page }) => {
      await page.route("**/api/v2/entities/search", async route => {
        const body: SearchBody = route.request().postDataJSON();
        const family = body.query?.["family~"];
        if (body.type !== "malware" || (family !== "a" && family !== "ab")) {
          await route.fallback();
          return;
        }
        searchRequests.push(body);
        const row = { ...malwareRows({ page: 0, count: 1 })[0], name: family === "a" ? "Old row" : "New row" };
        if (family === "a") {
          await new Promise(resolve => setTimeout(resolve, 800));
        }
        await fulfillJson(route, { entities: [row], total: 1 });
      });

      await openFilter(page, "Family");
      const field = page.getByRole("textbox", { name: "Family contains" });
      await field.fill("a");
      await field.press("Enter");
      await expect.poll(lastMalwareQuery).toEqual({ "family~": "a" });
      await field.pressSequentially("b");
      await field.press("Enter");

      const rows = activePanel(page).locator("tbody tr");
      await expect(rows.filter({ hasText: "New row" })).toBeVisible();
      await page.waitForTimeout(1000);
      await expect(rows.filter({ hasText: "Old row" })).toHaveCount(0);
      await expect(rows.filter({ hasText: "New row" })).toBeVisible();
    });

    test("columns without a filter show no filter button", async ({ page }) => {
      await expect(activePanel(page).getByRole("button", { name: /^Filter Total links/ })).toHaveCount(0);
      await expect(activePanel(page).getByRole("button", { name: /^Filter Name/ })).toHaveCount(1);
    });
  });

  test.describe("tag, list and date filters", () => {
    test.beforeEach(async ({ page }) => {
      await page.goto("/entities");
      await expect(firstRow(page)).toBeVisible({ timeout: FIRST_RENDER_MS });
    });

    test("tags match any of the typed parts by default, or all of them", async ({ page }) => {
      await openFilter(page, "Tags");
      const field = page.getByRole("combobox", { name: "Tags contains" });
      await expect(page.getByRole("radio", { name: "Any of" })).toBeChecked();
      await field.fill("bank");
      await field.press("Enter");
      await field.fill("c2_100%");
      await field.press("Enter");
      // LIKE patterns: % around a part of a tag, and the typed % and _ escaped.
      const patterns = ["%bank%", String.raw`%c2\_100\%%`];
      await expect.poll(lastMalwareQuery).toEqual({ tags__any: patterns });

      await page.getByRole("radio", { name: "All of" }).click();
      await expect.poll(lastMalwareQuery).toEqual({ tags__all: patterns });

      await page.getByRole("button", { name: "Clear" }).click();
      await expect.poll(lastMalwareQuery).toEqual({});
      await expect(page.getByRole("radio", { name: "Any of" })).toBeChecked();
    });

    test("a comma separates tags and quotes ask for a whole tag", async ({ page }) => {
      await openFilter(page, "Tags");
      const field = page.getByRole("combobox", { name: "Tags contains" });
      await field.pressSequentially('"rat",load');
      await field.press("Enter");
      await expect.poll(lastMalwareQuery).toEqual({ tags__any: ["rat", "%load%"] });
    });

    test("choosing all of before typing a tag is kept", async ({ page }) => {
      await openFilter(page, "Tags");
      await page.getByRole("radio", { name: "All of" }).click();
      const field = page.getByRole("combobox", { name: "Tags contains" });
      await field.pressSequentially("bank,load");
      await field.press("Enter");
      await expect.poll(lastMalwareQuery).toEqual({ tags__all: ["%bank%", "%load%"] });
    });

    test("a list column like aliases is a text filter", async ({ page }) => {
      await openFilter(page, "Aliases");
      const field = page.getByRole("textbox", { name: "Aliases contains" });
      await field.fill("Panda");
      await field.press("Enter");
      await expect.poll(lastMalwareQuery).toEqual({ "aliases~": "Panda" });
    });

    test("created sends one bound as the value prefix", async ({ page }) => {
      await openFilter(page, "Created");
      // The bound defaults to "On or after".
      await expect(page.locator(".v-select").filter({ hasText: "On or after" })).toBeVisible();
      await page.getByLabel("Created date").fill("2026-01-01");
      await expect.poll(lastMalwareQuery).toEqual({ created: ">2026-01-01" });

      await page.locator(".v-select").filter({ hasText: "On or after" }).click();
      await page.getByRole("option", { name: "Before" }).click();
      await expect.poll(lastMalwareQuery).toEqual({ created: "<2026-01-01" });
    });

    test("clearing and retyping the date keeps the chosen bound", async ({ page }) => {
      await openFilter(page, "Created");
      await page.locator(".v-select").filter({ hasText: "On or after" }).click();
      await page.getByRole("option", { name: "Before" }).click();
      const date = page.getByLabel("Created date");
      await date.fill("2026-01-01");
      await expect.poll(lastMalwareQuery).toEqual({ created: "<2026-01-01" });

      await date.fill("");
      await expect.poll(lastMalwareQuery).toEqual({});
      await date.fill("2025-06-30");
      await expect.poll(lastMalwareQuery).toEqual({ created: "<2025-06-30" });
    });

    test("Escape closes a filter opened from the keyboard", async ({ page }) => {
      // The date filter has no autofocus field, so focus stays on the funnel.
      await activePanel(page)
        .getByRole("button", { name: /^Filter Created/ })
        .focus();
      await page.keyboard.press("Enter");
      const dateField = page.getByLabel("Created date");
      await expect(dateField).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dateField).toBeHidden();
    });

    test("first seen and last seen have no filter", async ({ page }) => {
      await page.getByRole("tab", { name: /Threat actor/ }).click();
      await expect(activePanel(page).locator("tbody tr").filter({ hasText: "APT28" })).toBeVisible();
      await expect(activePanel(page).getByRole("button", { name: /^Filter Name/ })).toHaveCount(1);
      await expect(activePanel(page).getByRole("button", { name: /^Filter First seen/ })).toHaveCount(0);
      await expect(activePanel(page).getByRole("button", { name: /^Filter Last seen/ })).toHaveCount(0);
    });
  });

  test.describe("indicator filters", () => {
    test.beforeEach(async ({ page }) => {
      const indicator = {
        root_type: "indicator",
        pattern: "x",
        tags: [],
        created: "2026-03-23T10:00:00Z",
        modified: "2026-03-23T10:00:00Z",
        total_links: 0
      };
      await page.route("**/api/v2/indicators/search", async route => {
        const body: SearchBody = route.request().postDataJSON();
        searchRequests.push(body);
        if (body.type === "yara") {
          const row = { ...indicator, id: "y1", name: "Detect_Zeus", type: "yara", diamond: "capability" };
          await fulfillJson(route, { indicators: [{ ...row, relevant_tags: ["zeus"] }], total: 1 });
          return;
        }
        if (body.type === "query") {
          const row = { ...indicator, id: "q1", name: "Win logons", type: "query", diamond: "victim" };
          await fulfillJson(route, { indicators: [{ ...row, query_type: "opensearch", relevant_tags: [] }], total: 1 });
          return;
        }
        await fulfillJson(route, { indicators: [], total: 0 });
      });
    });

    test("relevant tags are filtered the same way as tags", async ({ page }) => {
      await page.goto("/indicators#yara");
      await expect(activePanel(page).locator("tbody tr").filter({ hasText: "Detect_Zeus" })).toBeVisible({
        timeout: FIRST_RENDER_MS
      });
      await openFilter(page, "Relevant tags");
      const field = page.getByRole("combobox", { name: "Relevant tags contains" });
      await field.pressSequentially("zeu,bank");
      await field.press("Enter");
      await expect.poll(() => lastQuery("yara")).toEqual({ relevant_tags__any: ["%zeu%", "%bank%"] });
      await page.getByRole("radio", { name: "All of" }).click();
      await expect.poll(() => lastQuery("yara")).toEqual({ relevant_tags__all: ["%zeu%", "%bank%"] });
    });

    test("diamond offers its four choices and sends __in", async ({ page }) => {
      await page.goto("/indicators#yara");
      await expect(activePanel(page).locator("tbody tr").filter({ hasText: "Detect_Zeus" })).toBeVisible({
        timeout: FIRST_RENDER_MS
      });
      await openFilter(page, "Diamond model");
      await page.locator(".v-select").filter({ hasText: "Diamond model: any of" }).click();
      await expect(page.getByRole("option")).toHaveText(["adversary", "capability", "infrastructure", "victim"]);
      await page.getByRole("option", { name: "capability" }).click();
      await page.getByRole("option", { name: "victim" }).click();
      await expect.poll(() => lastQuery("yara")).toEqual({ diamond__in: ["capability", "victim"] });
    });

    test("column titles stay on one line on wide screens only", async ({ page }) => {
      // Queries have the most columns of the three pages.
      await page.setViewportSize({ width: 1600, height: 900 });
      await page.goto("/indicators#query");
      await expect(activePanel(page).locator("tbody tr").filter({ hasText: "Win logons" })).toBeVisible({
        timeout: FIRST_RENDER_MS
      });
      const wrapped = await activePanel(page)
        .locator("thead th .v-data-table-header__content > span")
        .evaluateAll(titles =>
          titles.filter(title => title.getBoundingClientRect().height > 30).map(title => title.textContent)
        );
      expect(wrapped).toEqual([]);

      // Narrower, they may wrap: one line each would make the table scroll sideways.
      await page.setViewportSize({ width: 1366, height: 900 });
      await expect(activePanel(page).locator("thead").getByText("Relevant tags", { exact: true })).toHaveCSS(
        "white-space",
        "normal"
      );
    });

    test("query type is free text, not a pick list", async ({ page }) => {
      await page.goto("/indicators#query");
      await expect(activePanel(page).locator("tbody tr").filter({ hasText: "Win logons" })).toBeVisible({
        timeout: FIRST_RENDER_MS
      });
      await openFilter(page, "Query type");
      const field = page.getByRole("textbox", { name: "Query type contains" });
      await field.fill("open");
      await field.press("Enter");
      await expect.poll(() => lastQuery("query")).toEqual({ "query_type~": "open" });
    });
  });

  test("DFIQ tags are filtered the same way as tags", async ({ page }) => {
    await page.route("**/api/v2/dfiq/search", async route => {
      const body: SearchBody = route.request().postDataJSON();
      searchRequests.push(body);
      const row = { id: "s1", name: "Data theft", type: "scenario", root_type: "dfiq", dfiq_id: "S1001" };
      const dfiq = body.type === "scenario" ? [{ ...row, dfiq_tags: ["Insider"], parent_ids: [] }] : [];
      await fulfillJson(route, { dfiq, total: dfiq.length });
    });
    await page.goto("/dfiq#scenario");
    await expect(activePanel(page).locator("tbody tr").filter({ hasText: "Data theft" })).toBeVisible({
      timeout: FIRST_RENDER_MS
    });
    await openFilter(page, "DFIQ tags");
    const field = page.getByRole("combobox", { name: "DFIQ tags contains" });
    await field.fill("insid");
    await field.press("Enter");
    await expect.poll(() => lastQuery("scenario")).toEqual({ dfiq_tags__any: ["%insid%"] });
  });

  test.describe("type tabs", () => {
    test.beforeEach(async ({ page }) => {
      // Investigation is empty and Malware comes before Tool, so Malware is picked
      // first; a filter that empties Malware must not hide it or jump to Tool.
      await page.route("**/api/v2/entities/search", async route => {
        const body: SearchBody = route.request().postDataJSON();
        if (body.type === "tool") {
          searchRequests.push(body);
          const row = { ...malwareRows({ count: 1 })[0], id: "t1", name: "Tool row", type: "tool" };
          await fulfillJson(route, { entities: [row], total: 1 });
          return;
        }
        if (body.type === "malware" && body.query?.name === "nomatch") {
          searchRequests.push(body);
          await fulfillJson(route, { entities: [], total: 0 });
          return;
        }
        await route.fallback();
      });
      await page.goto("/entities");
      await expect(firstRow(page)).toBeVisible({ timeout: FIRST_RENDER_MS });
    });

    test("a tab filtered to 0 results stays shown and selected", async ({ page }) => {
      await openFilter(page, "Name");
      const field = page.getByRole("textbox", { name: "Name contains" });
      await field.fill("nomatch");
      await field.press("Enter");
      await expect.poll(lastMalwareQuery).toEqual({ name: "nomatch" });
      await page.waitForTimeout(300); // let the 0 count reach the tabs
      await page.keyboard.press("Escape");

      const malwareTab = page.getByRole("tab", { name: /Malware/ });
      await expect(malwareTab).toBeVisible();
      await expect(malwareTab).toHaveAttribute("aria-selected", "true");
      await expect(page.getByRole("tab", { name: /Tool/ })).toHaveAttribute("aria-selected", "false");
    });

    test("a tab whose filter left 0 results stays shown after you leave it", async ({ page }) => {
      await openFilter(page, "Name");
      const field = page.getByRole("textbox", { name: "Name contains" });
      await field.fill("nomatch");
      await field.press("Enter");
      await expect.poll(lastMalwareQuery).toEqual({ name: "nomatch" });
      await page.keyboard.press("Escape");

      await page.getByRole("tab", { name: /Tool/ }).click();
      await expect(activePanel(page).locator("tbody tr").filter({ hasText: "Tool row" })).toBeVisible();
      // Otherwise its filter would be out of sight and keep emptying Malware.
      const malwareTab = page.getByRole("tab", { name: /Malware/ });
      await expect(malwareTab).toBeVisible();
      await malwareTab.click();
      await expect(activePanel(page).getByRole("button", { name: "Filter Name (filtered)" })).toBeVisible();
    });

    test("each tab keeps its own filters", async ({ page }) => {
      // Aliases is a column of both Malware and Tool, so shared state would leak.
      await openFilter(page, "Aliases");
      const field = page.getByRole("textbox", { name: "Aliases contains" });
      await field.fill("x");
      await field.press("Enter");
      await expect.poll(lastMalwareQuery).toEqual({ "aliases~": "x" });
      await page.keyboard.press("Escape");

      await page.getByRole("tab", { name: /Tool/ }).click();
      await expect(activePanel(page).locator("tbody tr").filter({ hasText: "Tool row" })).toBeVisible();
      const toolQueries = searchRequests.filter(request => request.type === "tool").map(request => request.query ?? {});
      expect(toolQueries.every(query => !("aliases~" in query))).toBe(true);
      await expect(activePanel(page).getByRole("button", { name: "Filter Aliases", exact: true })).toBeVisible();

      await page.getByRole("tab", { name: /Malware/ }).click();
      await expect(activePanel(page).getByRole("button", { name: "Filter Aliases (filtered)" })).toBeVisible();
    });
  });

  test("a column filter wins over the search box and survives a resubmit", async ({ page }) => {
    await page.goto("/entities?q=emotet");
    await expect.poll(lastMalwareQuery).toEqual({ name: "emotet" });
    await expect(firstRow(page)).toBeVisible({ timeout: FIRST_RENDER_MS });

    await openFilter(page, "Name");
    const field = page.getByRole("textbox", { name: "Name contains" });
    await field.fill("zeus");
    await field.press("Enter");
    await expect.poll(lastMalwareQuery).toEqual({ name: "zeus" });
    await page.keyboard.press("Escape");

    const before = malwareRequestCount();
    await page.getByRole("textbox", { name: /Search entities/ }).press("Enter");
    await expect.poll(malwareRequestCount).toBeGreaterThan(before);
    expect(lastMalwareQuery()).toEqual({ name: "zeus" });
  });
});
