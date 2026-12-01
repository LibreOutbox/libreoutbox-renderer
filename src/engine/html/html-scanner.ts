import { Tokenizer, TokenizerMode } from "parse5";
import type { Token } from "parse5";

type TagToken = Token.TagToken;
type CommentToken = Token.CommentToken;
type CharacterToken = Token.CharacterToken;

/** Where character data appears, as far as the rules in this service care. */
export type TextContext = "text" | "script" | "style";

export interface HtmlVisitor {
  /** `foreign` is true inside SVG or MathML, where a self-closing tag opens no element. */
  startTag?(token: TagToken, foreign: boolean): void;
  endTag?(token: TagToken): void;
  text?(chars: string, context: TextContext): void;
  comment?(token: CommentToken, raw: string, startOffset: number): void;
  doctype?(raw: string): void;
}

const RCDATA_TAGS = new Set(["title", "textarea"]);
// `noscript` is deliberately parsed as markup: email clients never run scripts, so they parse it as
// normal HTML, and treating it as raw text would hide tags from the checks.
const RAWTEXT_TAGS = new Set(["style", "xmp", "iframe", "noembed", "noframes"]);
const FOREIGN_ROOTS = new Set(["svg", "math"]);

/**
 * Tokenizes HTML with the spec-compliant parse5 tokenizer and applies the tokenizer state switches the
 * HTML tree builder would make (raw text, RCDATA, script data, plaintext, foreign content), without
 * building a tree. Unlike a tree parser it reports every tag, including the ones a tree builder would
 * drop (for example a `<td>` outside a table in a partial), so the checks see those attributes too.
 *
 * Inside SVG and MathML no raw text switching happens, so the scanner sees at least every tag a
 * browser would see. Script and style contexts are tracked by element nesting in both modes.
 */
export function scanHtml(html: string, visitor: HtmlVisitor): void {
  let scriptDepth = 0;
  let styleDepth = 0;
  let foreignDepth = 0;

  const currentContext = (): TextContext => {
    if (scriptDepth > 0) {
      return "script";
    }
    if (styleDepth > 0) {
      return "style";
    }
    return "text";
  };

  const onCharacters = (token: CharacterToken): void => {
    visitor.text?.(token.chars, currentContext());
  };

  const tokenizer: Tokenizer = new Tokenizer(
    { sourceCodeLocationInfo: true },
    {
      onStartTag(token) {
        const name = token.tagName;
        const foreign = foreignDepth > 0;
        visitor.startTag?.(token, foreign);
        const opensElement = !(foreign && token.selfClosing);

        if (name === "script" && opensElement) {
          scriptDepth++;
        } else if (name === "style" && opensElement) {
          styleDepth++;
        }

        if (FOREIGN_ROOTS.has(name) && !token.selfClosing) {
          foreignDepth++;
        }
        tokenizer.inForeignNode = foreignDepth > 0;

        if (!foreign) {
          switchTextMode(tokenizer, name);
        }
      },
      onEndTag(token) {
        visitor.endTag?.(token);
        const name = token.tagName;
        if (name === "script") {
          scriptDepth = Math.max(0, scriptDepth - 1);
        } else if (name === "style") {
          styleDepth = Math.max(0, styleDepth - 1);
        } else if (FOREIGN_ROOTS.has(name)) {
          foreignDepth = Math.max(0, foreignDepth - 1);
          tokenizer.inForeignNode = foreignDepth > 0;
        }
      },
      onComment(token) {
        const location = token.location;
        const start = location?.startOffset ?? 0;
        const raw = location ? html.slice(location.startOffset, location.endOffset) : "";
        visitor.comment?.(token, raw, start);
      },
      onDoctype(token) {
        const location = token.location;
        visitor.doctype?.(location ? html.slice(location.startOffset, location.endOffset) : "");
      },
      onCharacter: onCharacters,
      onWhitespaceCharacter: onCharacters,
      onNullCharacter: onCharacters,
      onEof() {
        // Nothing to flush: character tokens are reported as they arrive.
      },
    },
  );

  tokenizer.write(html, true);
}

function switchTextMode(tokenizer: Tokenizer, tagName: string): void {
  if (tagName === "script") {
    tokenizer.state = TokenizerMode.SCRIPT_DATA;
  } else if (RAWTEXT_TAGS.has(tagName)) {
    tokenizer.state = TokenizerMode.RAWTEXT;
  } else if (RCDATA_TAGS.has(tagName)) {
    tokenizer.state = TokenizerMode.RCDATA;
  } else if (tagName === "plaintext") {
    tokenizer.state = TokenizerMode.PLAINTEXT;
  }
}

/** Returns the inner markup of a downlevel-hidden conditional comment (`<!--[if mso]>...<![endif]-->`). */
export function conditionalCommentBody(raw: string): { body: string; offset: number } | null {
  const match = /^<!--\[if[^\]]*\]>/i.exec(raw);
  if (!match) {
    return null;
  }

  const offset = match[0].length;
  const end = raw.toLowerCase().lastIndexOf("<![endif]");
  const bodyEnd = end >= offset ? end : Math.max(offset, raw.length - 3);
  return { body: raw.slice(offset, bodyEnd), offset };
}

/** Whether the raw attribute text (`name="value"`) has a quoted value. */
export function isQuotedAttribute(raw: string, nameLength: number): boolean {
  const afterName = raw.slice(nameLength).trimStart();
  if (!afterName.startsWith("=")) {
    return true;
  }

  const value = afterName.slice(1).trimStart();
  return value.startsWith('"') || value.startsWith("'");
}
