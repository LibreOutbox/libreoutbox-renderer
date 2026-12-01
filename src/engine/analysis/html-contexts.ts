import { randomBytes } from "node:crypto";

import type { Token } from "parse5";

import { TemplateErrorCode } from "../../shared/error-codes.ts";
import type { TextContext } from "../html/html-scanner.ts";
import { conditionalCommentBody, isQuotedAttribute, scanHtml } from "../html/html-scanner.ts";
import type { RuleViolation } from "./ast-rules.ts";
import type { Program, SourceLocation, Statement } from "./ast.ts";

type MarkerKind = "output" | "block" | "partial";

interface Marker {
  readonly kind: MarkerKind;
  readonly loc?: SourceLocation | undefined;
}

interface Skeleton {
  readonly html: string;
  readonly markers: readonly Marker[];
  readonly pattern: RegExp;
}

/**
 * Finds template output in HTML contexts where escaping does not protect: script and style content,
 * event handler, `style` and `srcdoc` attributes, unquoted attribute values (HTML escaping does not
 * escape spaces), and tag or attribute names. Partials must be placed in text content.
 *
 * Every mustache, block tag and partial is replaced by a unique alphanumeric marker, and the resulting
 * skeleton is tokenized like the rendered HTML would be. Both branches of a block are kept, so the
 * check is conservative.
 */
export function checkHtmlContexts(program: Program): RuleViolation[] {
  const skeleton = buildSkeleton(program);
  const classifier = new MarkerClassifier(skeleton);
  classifier.scan(skeleton.html);
  return classifier.finish();
}

function buildSkeleton(program: Program): Skeleton {
  const nonce = randomLetters(10);
  const markers: Marker[] = [];
  const marker = (kind: MarkerKind, loc: SourceLocation | undefined): string => {
    markers.push({ kind, loc });
    return `qz${nonce}${markers.length - 1}x`;
  };

  const render = (body: readonly Statement[]): string => body.map(renderStatement).join("");
  const renderStatement = (statement: Statement): string => {
    switch (statement.type) {
      case "ContentStatement":
        return statement.value;
      case "CommentStatement":
        return "";
      case "MustacheStatement":
      case "Decorator":
        return marker("output", statement.loc);
      case "PartialStatement":
        return marker("partial", statement.loc);
      case "PartialBlockStatement":
        return (
          marker("partial", statement.loc) +
          render(statement.program.body) +
          marker("block", statement.loc)
        );
      case "BlockStatement":
      case "DecoratorBlock": {
        const inverse = statement.inverse
          ? marker("block", statement.loc) + render(statement.inverse.body)
          : "";
        return (
          marker("block", statement.loc) +
          render(statement.program?.body ?? []) +
          inverse +
          marker("block", statement.loc)
        );
      }
    }
  };

  const html = render(program.body);
  return { html, markers, pattern: new RegExp(`qz${nonce}(\\d+)x`, "g") };
}

class MarkerClassifier {
  private readonly skeleton: Skeleton;
  private readonly seen = new Set<number>();
  private readonly violations = new Map<number, RuleViolation>();

  constructor(skeleton: Skeleton) {
    this.skeleton = skeleton;
  }

  scan(html: string): void {
    scanHtml(html, {
      startTag: (token) => {
        this.tag(token, html);
      },
      endTag: (token) => {
        this.tag(token, html);
      },
      text: (chars, context) => {
        this.text(chars, context);
      },
      comment: (_token, raw) => {
        this.comment(raw);
      },
      doctype: (raw) => {
        this.inName(raw);
      },
    });
  }

  finish(): RuleViolation[] {
    this.skeleton.markers.forEach((marker, index) => {
      if (!this.seen.has(index)) {
        this.unsafe(index, marker, null, "where its HTML context cannot be determined");
      }
    });
    return [...this.violations.entries()]
      .sort(([left], [right]) => left - right)
      .map(([, violation]) => violation);
  }

  private tag(token: Token.TagToken, html: string): void {
    this.inName(token.tagName);
    const locations = token.location?.attrs;

    for (const attribute of token.attrs) {
      this.inName(attribute.name);
      const location = locations?.[attribute.name];
      const raw = location ? html.slice(location.startOffset, location.endOffset) : "";
      this.inAttributeValue(attribute, isQuotedAttribute(raw, attribute.name.length));
    }
  }

  private inName(text: string): void {
    this.forEachMarker(text, (index, marker) => {
      this.unsafe(index, marker, TemplateErrorCode.VARIABLE_IN_TAG, "in a tag or attribute name");
    });
  }

  private inAttributeValue(attribute: Token.Attribute, quoted: boolean): void {
    const name = attribute.name.replace(this.skeleton.pattern, "");
    this.forEachMarker(attribute.value, (index, marker) => {
      const rule = attributeRule(name, quoted);
      if (rule) {
        this.unsafe(index, marker, rule.code, rule.where);
      } else if (marker.kind === "partial") {
        this.unsafe(index, marker, null, "in an attribute value");
      }
    });
  }

  private text(chars: string, context: TextContext): void {
    this.forEachMarker(chars, (index, marker) => {
      if (context === "script") {
        this.unsafe(index, marker, TemplateErrorCode.VARIABLE_IN_SCRIPT, "inside <script>");
      } else if (context === "style") {
        this.unsafe(index, marker, TemplateErrorCode.VARIABLE_IN_STYLE, "inside <style>");
      }
    });
  }

  private comment(raw: string): void {
    const conditional = conditionalCommentBody(raw);
    if (conditional) {
      this.scan(conditional.body);
      return;
    }

    this.forEachMarker(raw, (index, marker) => {
      if (marker.kind === "partial") {
        this.unsafe(index, marker, null, "inside an HTML comment");
      }
    });
  }

  /** Calls back for each marker in `text` and marks it as seen. Block markers are always safe. */
  private forEachMarker(text: string, callback: (index: number, marker: Marker) => void): void {
    for (const match of text.matchAll(this.skeleton.pattern)) {
      const index = Number(match[1]);
      const marker = this.skeleton.markers[index];
      this.seen.add(index);
      if (marker && marker.kind !== "block") {
        callback(index, marker);
      }
    }
  }

  private unsafe(
    index: number,
    marker: Marker,
    outputCode: TemplateErrorCode | null,
    where: string,
  ): void {
    if (marker.kind === "block" || this.violations.has(index)) {
      return;
    }

    const violation: RuleViolation =
      marker.kind === "partial"
        ? {
            code: TemplateErrorCode.PARTIAL_IN_UNSAFE_CONTEXT,
            message: `Partials must be placed in text content, not ${where}.`,
            loc: marker.loc,
          }
        : {
            code: outputCode ?? TemplateErrorCode.VARIABLE_IN_TAG,
            message: `Template output is not allowed ${where}.`,
            loc: marker.loc,
          };
    this.violations.set(index, violation);
  }
}

function attributeRule(
  name: string,
  quoted: boolean,
): { code: TemplateErrorCode; where: string } | null {
  if (name.startsWith("on")) {
    return {
      code: TemplateErrorCode.VARIABLE_IN_EVENT_HANDLER,
      where: `in the event handler attribute "${name}"`,
    };
  }
  if (name === "style") {
    return { code: TemplateErrorCode.VARIABLE_IN_STYLE, where: 'in a "style" attribute' };
  }
  if (name === "srcdoc") {
    return {
      code: TemplateErrorCode.VARIABLE_IN_UNSAFE_ATTRIBUTE,
      where: 'in a "srcdoc" attribute',
    };
  }
  if (!quoted) {
    return {
      code: TemplateErrorCode.VARIABLE_IN_UNQUOTED_ATTRIBUTE,
      where: `in the unquoted value of "${name}"; quote the attribute value`,
    };
  }
  return null;
}

function randomLetters(length: number): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz";
  return [...randomBytes(length)].map((byte) => alphabet[byte % alphabet.length]).join("");
}
