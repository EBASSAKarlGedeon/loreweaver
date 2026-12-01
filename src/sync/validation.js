// @ts-check
// Loreweaver sync: request schemas for the hub HTTP API.
//
// The hub used to coerce query strings inline with Number()/String(). Those
// conversions accept values the API should reject ("0x10", whitespace) and
// the failure modes differed per endpoint. These Zod schemas are the single
// definition of what each endpoint accepts; update them together with
// docs/SYNC-SPEC.md when the wire format changes.
import { z } from 'zod';

/** A handle is one directory name: letters, digits, underscore, hyphen. */
export const handleSchema = z.string().regex(/^[a-zA-Z0-9_-]+$/);

/** Monotonic change-log cursor; clients send the hub's own nextSince. */
export const sinceSchema = z.coerce.number().int().nonnegative();

/** Page size; silently capped at the hub's maximum, like it always was. */
export const limitSchema = z.coerce.number().int().positive().transform(n => Math.min(n, 5000));

/** Optimistic-concurrency revision the client last saw for this file. */
export const baseRevSchema = z.coerce.number().int().nonnegative();

/** Origin mtime in milliseconds; clients round before sending. */
export const mtimeMsSchema = z.coerce.number().finite().positive();

/** POST /hello body. Unknown fields are ignored; a blank name is not sent. */
export const helloBodySchema = z.object({
    name: z.string().trim().min(1).optional(),
}).optional();

// Absent query parameters keep the defaults the handlers used before.
export const handleOrDefault = handleSchema.default('default-user');
export const sinceOrZero = sinceSchema.default(0);
export const limitOrDefault = limitSchema.default(5000);
export const baseRevOrZero = baseRevSchema.default(0);

/**
 * Parses an untrusted request value against a schema without throwing.
 * Callers own the HTTP status and error message, so this returns a plain
 * discriminated union instead of Zod's SafeParseReturnType.
 * @template T
 * @param {import('zod').ZodType<T>} schema
 * @param {unknown} input
 * @returns {{ok: true, value: T} | {ok: false}}
 */
export function parseRequestValue(schema, input) {
    const result = schema.safeParse(input);
    if (!result.success) {
        return { ok: false };
    }
    return { ok: true, value: result.data };
}
