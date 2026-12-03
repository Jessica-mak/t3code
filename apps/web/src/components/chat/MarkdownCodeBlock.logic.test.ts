import { describe, expect, it } from "vite-plus/test";

import { markdownTree } from "../../markdown/wordsHast";
import { isClosedCodeFence, isProseFence } from "./MarkdownCodeBlock.logic";

describe("isClosedCodeFence", () => {
  it.each(["\n", "\r\n", "\r"])("tells closed from unclosed fences with %j line endings", (eol) => {
    for (const closed of [false, true]) {
      const source = ["```sh", "echo hi", ...(closed ? ["```"] : [])].join(eol);
      const [pre] = markdownTree(source).children;
      const code = pre?.type === "element" ? pre.children[0] : undefined;
      const content = code?.type === "element" ? code.children[0] : undefined;
      if (pre?.type !== "element" || content?.type !== "text") {
        throw new Error("Expected a parsed code block");
      }
      expect(isClosedCodeFence(pre, source, content.value)).toBe(closed);
    }
  });
});

describe("isProseFence", () => {
  it.each([
    ["text", "One long paragraph.  Two spaces after a sentence.\n\n  An indented line.", true],
    ["Plaintext", "Any plain-text language counts, whatever its case.", true],
    ["ts", "const prose = 'still code';", false],
    ["text", "orchard/\n└── rows/\n    └── row-04.csv", false],
    ["txt", "Row  Tree   Cans\n4    plum   0", false],
    ["text", "name\tcans\nplum\t0", false],
  ])("%s fence %j is prose: %s", (language, code, prose) => {
    expect(isProseFence(language, code)).toBe(prose);
  });
});
