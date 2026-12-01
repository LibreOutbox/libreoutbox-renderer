import type { Token } from "parse5";

import {
  ELEMENTS_REMOVED_WITH_CONTENT,
  ELEMENTS_REMOVED_WITHOUT_CONTENT,
  isActiveAttribute,
  isActiveMeta,
} from "./active-content-policy.ts";
import { conditionalCommentBody, scanHtml } from "./html-scanner.ts";
import { isAllowedUrlAttributeValue, URL_ATTRIBUTES } from "./url-policy.ts";

type RemovalKind = "url" | "active";

interface Removal {
  readonly start: number;
  readonly end: number;
  readonly kind: RemovalKind;
}

export interface SanitizedHtml {
  readonly html: string;
  /** URL attributes removed because their scheme is not allowed. */
  readonly removedUrls: number;
  /** Active elements, tags and attributes removed (scripts, frames, event handlers and the like). */
  readonly removedActiveContent: number;
}

/**
 * Removes active content (see `active-content-policy.ts`) and every URL attribute whose scheme is not
 * allowed from rendered HTML. Only the offending ranges are cut out of the original string; all other
 * markup stays byte for byte as rendered, which matters for email HTML (conditional comments,
 * client-specific hacks). Conditional comments are scanned too because Outlook renders their content.
 */
export function sanitizeHtml(html: string): SanitizedHtml {
  const removals = collectRemovals(html, 0);
  if (removals.length === 0) {
    return { html, removedUrls: 0, removedActiveContent: 0 };
  }

  return {
    html: applyRemovals(html, removals),
    removedUrls: removals.filter((removal) => removal.kind === "url").length,
    removedActiveContent: removals.filter((removal) => removal.kind === "active").length,
  };
}

/** An element being removed with its content, waiting for its matching end tag. */
interface OpenRemoval {
  readonly name: string;
  readonly start: number;
  depth: number;
}

function collectRemovals(html: string, baseOffset: number): Removal[] {
  const removals: Removal[] = [];
  let open: OpenRemoval | null = null;

  scanHtml(html, {
    startTag(token, foreign) {
      const location = token.location;
      if (!location) {
        return;
      }
      const opensElement = !(foreign && token.selfClosing);

      if (open) {
        if (token.tagName === open.name && opensElement) {
          open.depth++;
        }
        return;
      }

      if (ELEMENTS_REMOVED_WITH_CONTENT.has(token.tagName)) {
        if (opensElement) {
          open = { name: token.tagName, start: baseOffset + location.startOffset, depth: 1 };
        } else {
          removals.push(tagRemoval(location, baseOffset));
        }
        return;
      }
      if (
        ELEMENTS_REMOVED_WITHOUT_CONTENT.has(token.tagName) ||
        (token.tagName === "meta" && isActiveMeta(token.attrs))
      ) {
        removals.push(tagRemoval(location, baseOffset));
        return;
      }

      collectAttributeRemovals(token, baseOffset, removals);
    },
    endTag(token) {
      const location = token.location;
      if (!location) {
        return;
      }

      if (open) {
        if (token.tagName === open.name) {
          open.depth--;
          if (open.depth === 0) {
            removals.push({
              start: open.start,
              end: baseOffset + location.endOffset,
              kind: "active",
            });
            open = null;
          }
        }
        return;
      }

      // A stray end tag of a removed element is removed too.
      if (
        ELEMENTS_REMOVED_WITH_CONTENT.has(token.tagName) ||
        ELEMENTS_REMOVED_WITHOUT_CONTENT.has(token.tagName)
      ) {
        removals.push(tagRemoval(location, baseOffset));
      }
    },
    comment(_token, raw, startOffset) {
      if (open) {
        return;
      }
      const conditional = conditionalCommentBody(raw);
      if (conditional) {
        removals.push(
          ...collectRemovals(conditional.body, baseOffset + startOffset + conditional.offset),
        );
      }
    },
  });

  // An element that is never closed runs to the end of the input, as it does in a browser.
  const unclosed = open as OpenRemoval | null;
  if (unclosed) {
    removals.push({ start: unclosed.start, end: baseOffset + html.length, kind: "active" });
  }

  return removals;
}

function tagRemoval(location: Token.Location, baseOffset: number): Removal {
  return {
    start: baseOffset + location.startOffset,
    end: baseOffset + location.endOffset,
    kind: "active",
  };
}

function collectAttributeRemovals(
  token: Token.TagToken,
  baseOffset: number,
  removals: Removal[],
): void {
  const locations = token.location?.attrs;
  if (!locations) {
    return;
  }

  for (const attribute of token.attrs) {
    const kind = attributeRemovalKind(attribute);
    const location = locations[attribute.name];
    if (kind && location) {
      removals.push({
        start: baseOffset + location.startOffset,
        end: baseOffset + location.endOffset,
        kind,
      });
    }
  }
}

function attributeRemovalKind(attribute: Token.Attribute): RemovalKind | null {
  if (isActiveAttribute(attribute.name)) {
    return "active";
  }
  if (
    URL_ATTRIBUTES.has(attribute.name) &&
    !isAllowedUrlAttributeValue(attribute.name, attribute.value)
  ) {
    return "url";
  }
  return null;
}

/** Cuts the removal ranges out of the input; overlapping or nested ranges are merged. */
function applyRemovals(html: string, removals: readonly Removal[]): string {
  const sorted = [...removals].sort((left, right) => left.start - right.start);
  let result = "";
  let cursor = 0;

  for (const removal of sorted) {
    if (removal.start > cursor) {
      result += html.slice(cursor, removal.start);
    }
    cursor = Math.max(cursor, removal.end);
  }

  return result + html.slice(cursor);
}
