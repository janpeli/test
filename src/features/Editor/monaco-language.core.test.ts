import { describe, expect, it } from "vitest";
import { languageForFile } from "./monaco-language.core";

describe("languageForFile", () => {
  it.each([
    ["models/customer.tab.yaml", "yaml"],
    ["a.YML", "yaml"],
    ["diagrams/flow.drawio", "xml"],
    ["notes/readme.md", "markdown"],
    ["canvas/main.can.md", "markdown"],
    ["sql/create.sql", "sql"],
    ["schema.json", "json"],
    ["model.dbml", "dbml"],
    ["x.ts", "typescript"],
  ])("%s -> %s", (name, lang) => {
    expect(languageForFile(name)).toBe(lang);
  });

  it("falls back to yaml for unknown or missing extensions", () => {
    expect(languageForFile("models/customer.tab")).toBe("yaml");
    expect(languageForFile("Makefile")).toBe("yaml");
    // A dot in a folder name is not an extension.
    expect(languageForFile("some.dir/Makefile")).toBe("yaml");
  });
});
