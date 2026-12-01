import { ItemErrorCode } from "../shared/error-codes.ts";
import type { EngineLimits, ItemError } from "../shared/protocol.ts";

const NUMBER_BYTES = 8;
const LITERAL_BYTES = 4;

/**
 * Checks one item's render data against the size, depth and array length limits without recursion.
 * Sizes are approximate (UTF-16 code units for strings) and only used for bounding work. Object key
 * counts are bounded like array lengths, because `{{#each}}` iterates both.
 */
export function inspectData(data: unknown, limits: EngineLimits): ItemError | null {
  const stack: { value: unknown; depth: number }[] = [{ value: data, depth: 1 }];
  let bytes = 0;

  while (stack.length > 0) {
    const entry = stack.pop();
    if (!entry) {
      break;
    }
    const { value, depth } = entry;

    if (typeof value === "string") {
      bytes += value.length;
    } else if (typeof value === "number") {
      bytes += NUMBER_BYTES;
    } else if (typeof value === "object" && value !== null) {
      if (depth > limits.maxDataDepth) {
        return {
          code: ItemErrorCode.DATA_TOO_DEEP,
          message: `Render data may be nested at most ${limits.maxDataDepth} levels deep.`,
        };
      }
      const children: readonly unknown[] = Array.isArray(value)
        ? value
        : Object.entries(value as Record<string, unknown>).map(([key, child]) => {
            bytes += key.length;
            return child;
          });
      if (children.length > limits.maxArrayLength) {
        return {
          code: ItemErrorCode.ARRAY_TOO_LONG,
          message: `Arrays and objects in render data may have at most ${limits.maxArrayLength} entries.`,
        };
      }
      for (const child of children) {
        stack.push({ value: child, depth: depth + 1 });
      }
    } else {
      bytes += LITERAL_BYTES;
    }

    if (bytes > limits.maxDataBytes) {
      return {
        code: ItemErrorCode.DATA_TOO_LARGE,
        message: `Render data may be at most ${limits.maxDataBytes} bytes per item.`,
      };
    }
  }

  return null;
}
