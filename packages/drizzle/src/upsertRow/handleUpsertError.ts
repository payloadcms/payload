import type { CollectionSlug, PayloadRequest } from "payload";

import { ValidationError } from "payload";

import type { DrizzleAdapter } from "../types.js";

// The field part stops before D1's trailing ": SQLITE_CONSTRAINT"
const sqliteUniqueErrorMessage = /UNIQUE constraint failed: ([^.]+)\.([^.,:\s]+)/;

type HandleUpsertErrorArgs = {
  adapter: DrizzleAdapter;
  collectionSlug?: string;
  data: Record<string, unknown>;
  error: unknown;
  globalSlug?: string;
  id?: number | string;
  req?: Partial<PayloadRequest>;
  tableName: string;
};

/**
 * Handles unique constraint violation errors from PostgreSQL and SQLite,
 * converting them to Payload ValidationErrors.
 * Re-throws non-constraint errors unchanged.
 */
export const handleUpsertError = async ({
  id,
  adapter,
  collectionSlug,
  data,
  error: caughtError,
  globalSlug,
  req,
  tableName,
}: HandleUpsertErrorArgs): Promise<never> => {
  const error = isRecord(caughtError) && "cause" in caughtError ? caughtError.cause : caughtError;
  const errorRecord = isRecord(error) ? error : undefined;
  const errorCode = errorRecord?.code;
  const errorMessage = typeof errorRecord?.message === "string" ? errorRecord.message : undefined;

  // D1 doesn't set libSQL's error codes, so its unique violations can only be told apart by message
  const isSQLiteUniqueError =
    errorCode === "SQLITE_CONSTRAINT_UNIQUE" ||
    (!errorCode && typeof errorMessage === "string" && sqliteUniqueErrorMessage.test(errorMessage));

  // PostgreSQL: 23505, SQLite: SQLITE_CONSTRAINT_UNIQUE
  if (errorCode === "23505" || isSQLiteUniqueError) {
    let fieldName: null | string = null;

    if (errorCode === "23505") {
      // PostgreSQL - extract field name from constraint
      const constraint =
        typeof errorRecord?.constraint === "string" ? errorRecord.constraint : undefined;
      const detail = typeof errorRecord?.detail === "string" ? errorRecord.detail : undefined;

      if (constraint && adapter.fieldConstraints?.[tableName]?.[constraint]) {
        fieldName = adapter.fieldConstraints[tableName][constraint];
      } else {
        const replacement = `${tableName}_`;
        if (constraint?.includes(replacement)) {
          const replacedConstraint = constraint.replace(replacement, "");
          if (replacedConstraint && adapter.fieldConstraints[tableName]?.[replacedConstraint]) {
            fieldName = adapter.fieldConstraints[tableName][replacedConstraint];
          }
        }
      }

      if (!fieldName && detail) {
        // Extract from detail: "Key (field)=(value) already exists."
        const regex = /Key \(([^)]+)\)=\(([^)]+)\)/;
        const match: string[] = detail.match(regex);
        if (match && match[1]) {
          fieldName = match[1];
        }
      }
    } else if (isSQLiteUniqueError) {
      // SQLite - extract from message: "UNIQUE constraint failed: table.field[, table.field2, ...]"
      const match: string[] = errorMessage?.match(sqliteUniqueErrorMessage);
      if (match && match[2]) {
        if (adapter.fieldConstraints[tableName]) {
          fieldName = adapter.fieldConstraints[tableName][`${match[2]}_idx`];
        }
        if (!fieldName) {
          fieldName = match[2];
        }
      }
    }

    const isTrashedConflict = await isUniqueConflictInTrash({
      id,
      collection: collectionSlug,
      data,
      fieldName,
      req,
    });

    throw new ValidationError(
      {
        id,
        collection: collectionSlug,
        errors: [
          {
            message: req?.t
              ? req.t(
                  isTrashedConflict ? "error:valueMustBeUniqueInTrash" : "error:valueMustBeUnique",
                )
              : "Value must be unique",
            path: fieldName,
            tableName,
          },
        ],
        global: globalSlug,
        req,
      },
      req?.t,
    );
  }

  // Re-throw non-constraint errors
  throw caughtError;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

async function isUniqueConflictInTrash({
  id,
  collection,
  data,
  fieldName,
  req,
}: {
  collection?: string;
  data: Record<string, unknown>;
  fieldName: null | string;
  id?: number | string;
  req?: Partial<PayloadRequest>;
}): Promise<boolean> {
  if (!collection || !fieldName || !req?.payload?.collections[collection]?.config.trash) {
    return false;
  }

  const value = getNestedValue(data, fieldName);

  if (value === null || typeof value === "undefined") {
    return false;
  }

  try {
    const { docs } = await req.payload.find({
      collection: collection as CollectionSlug,
      depth: 0,
      limit: 1,
      locale: req.locale,
      overrideAccess: true,
      pagination: false,
      trash: true,
      where: {
        and: [
          { [fieldName]: { equals: value } },
          { deletedAt: { exists: true } },
          ...(typeof id !== "undefined" ? [{ id: { not_equals: id } }] : []),
        ],
      },
    });

    return docs.length > 0;
  } catch {
    // Preserve the original unique-constraint error if the diagnostic lookup fails.
    return false;
  }
}

function getNestedValue(data: Record<string, unknown>, path: string): unknown {
  let value: unknown = data;

  for (const segment of path.split(".")) {
    if (value === null || typeof value !== "object" || !Object.hasOwn(value, segment)) {
      return undefined;
    }

    value = (value as Record<string, unknown>)[segment];
  }

  return value;
}
