import { z, type ZodTypeAny, ZodObject } from "zod";
import type { FieldValues } from "react-hook-form";
import { type JSONSchema } from "./Type";
import { addErrorMessage } from "@/API/GUI-api/status-panel-api";

/** Zod schema for a whole form: parses form values into form values. */
export type FormZodSchema = z.ZodType<FieldValues, FieldValues>;

export class JSONSchemaToZod {
  /**
   * Converts a JSON schema to a Zod schema.
   *
   * @param {JSONSchema} schema - The JSON schema.
   * @returns {FormZodSchema} - The Zod schema.
   */
  public static convert(schema: JSONSchema): FormZodSchema {
    // A form's root schema is always an object. Zod 4's `ZodType` defaults to
    // `unknown` input/output (zod 3's `ZodSchema` was `any`), so pin it to the
    // react-hook-form values shape for `zodResolver`/`useForm` to type-check.
    return this.parseSchema(schema) as unknown as FormZodSchema;
  }

  /**
   * Parses a JSON schema and returns the corresponding Zod schema.
   *
   * @param {JSONSchema} schema - The JSON schema.
   * @returns {ZodTypeAny} - The ZodTypeAny schema.
   */
  private static parseSchema(schema: JSONSchema): ZodTypeAny {
    switch (schema.type) {
      case "string":
        return this.parseString(schema);
      case "number":
        return z.preprocess(
          (a) => parseInt(z.string().parse(a), 10),
          z.number()
        );
      case "integer":
        return z.preprocess(
          (a) => parseInt(z.string().parse(a), 10),
          z.number().int()
        );
      case "boolean":
        return z.boolean();
      case "array":
        return this.parseArray(schema);
      case "object":
        return this.parseObject(schema);
      default:
        return this.parseCombinator(schema);
    }
  }

  /**
   * Parses a JSON schema of type string and returns the corresponding Zod schema.
   *
   * @param {JSONSchema} schema - The JSON schema.
   * @returns {ZodTypeAny} - The ZodTypeAny schema.
   */
  private static parseString(schema: JSONSchema): ZodTypeAny {
    let zodSchema = z.string();

    // Apply format-specific methods
    switch (schema.format) {
      case "email":
        zodSchema = zodSchema.email();
        break;
      case "date-time":
        zodSchema = zodSchema.datetime();
        break;
      case "uri":
        zodSchema = zodSchema.url();
        break;
      case "uuid":
        // guid(): any 8-4-4-4-12 hex, matching zod 3's uuid(). Zod 4's uuid()
        // also enforces RFC 9562 version/variant bits and would reject
        // hand-written ids that zod 3 accepted.
        zodSchema = zodSchema.guid();
        break;
      case "date":
        zodSchema = zodSchema.date();
        break;
      default:
        break;
    }

    // Apply enum validation last to retain ZodString methods
    if (schema.enum) {
      return zodSchema.refine((val) => schema.enum?.includes(val), {
        message: `Value must be one of: ${schema.enum?.join(", ")}`,
      });
    }

    return zodSchema;
  }

  /**
   * Parses a JSON schema of type array and returns the corresponding Zod schema.
   *
   * @param {JSONSchema} schema - The JSON schema.
   * @returns {ZodTypeAny} - The ZodTypeAny schema.
   */
  private static parseArray(schema: JSONSchema): ZodTypeAny {
    if (!schema.items) {
      setTimeout(() =>
        addErrorMessage(
          'Schema warning: array field is missing "items" definition — falling back to untyped array.',
          "warning"
        )
      );
      return z.array(z.any());
    }

    const itemSchema = Array.isArray(schema.items)
      ? z.union(
          schema.items.map((item) => this.parseSchema(item)) as [
            ZodTypeAny,
            ZodTypeAny,
            ...ZodTypeAny[]
          ]
        )
      : this.parseSchema(schema.items);

    return z.array(itemSchema);
  }

  /**
   * Parses a JSON schema of type object and returns the corresponding Zod schema.
   *
   * @param {JSONSchema} schema - The JSON schema.
   * @returns {ZodObject<any>} - The ZodObject schema.
   */
  private static parseObject(schema: JSONSchema): ZodObject<z.ZodRawShape> {
    const shape: Record<string, ZodTypeAny> = {};
    const required = new Set(schema.required || []);

    for (const [key, value] of Object.entries(schema.properties || {})) {
      let zodSchema = this.parseSchema(value);
      // For required fields, add .nonempty() for strings to prevent empty strings
      if (required.has(key)) {
        if (value.type === "string" && !value.enum) {
          // Need to cast to ZodString to use string-specific methods
          if ((zodSchema as z.ZodString).min) {
            zodSchema = (zodSchema as z.ZodString).min(1, {
              message: `${key} is required and cannot be empty`,
            });
          } else {
            // Defer dispatch — this runs inside useMemo (render phase), direct dispatch is illegal
            setTimeout(() =>
              addErrorMessage(
                `Schema warning: required field "${key}" has type "string" but the generated Zod type does not support .min() — the required constraint will not be enforced.`,
                "warning"
              )
            );
          }
        }
        // Make sure the schema is required (not optional)
        shape[key] = zodSchema;
      } else {
        shape[key] = zodSchema.optional();
      }
    }

    let zodObject: z.ZodObject<z.ZodRawShape>;

    if (schema.additionalProperties === true) {
      zodObject = z.object(shape).catchall(z.any()).strip();
    } else if (
      schema.additionalProperties &&
      typeof schema.additionalProperties === "object"
    ) {
      zodObject = z
        .object(shape)
        .catchall(this.parseSchema(schema.additionalProperties))
        .strip();
    } else {
      zodObject = z.object(shape).strict();
    }

    return zodObject;
  }

  /**
   * Parses a JSON schema of type combinator and returns the corresponding Zod schema.
   *
   * @param {JSONSchema} schema - The JSON schema.
   * @returns {ZodTypeAny} - The ZodTypeAny schema.
   */
  private static parseCombinator(schema: JSONSchema): ZodTypeAny {
    if (schema.oneOf) {
      if (schema.oneOf.length === 1) {
        return this.parseSchema(schema.oneOf[0]);
      } else if (schema.oneOf.length > 1) {
        return z.union(
          schema.oneOf.map((subSchema) => this.parseSchema(subSchema)) as [
            ZodTypeAny,
            ZodTypeAny,
            ...ZodTypeAny[]
          ]
        );
      }
    }
    if (schema.anyOf) {
      if (schema.anyOf.length === 1) {
        return this.parseSchema(schema.anyOf[0]);
      } else if (schema.anyOf.length > 1) {
        return z.union(
          schema.anyOf.map((subSchema) => this.parseSchema(subSchema)) as [
            ZodTypeAny,
            ZodTypeAny,
            ...ZodTypeAny[]
          ]
        );
      }
    }
    if (schema.allOf) {
      const baseSchema = schema.allOf[0];
      const mergedSchema = schema.allOf
        .slice(1)
        .reduce((acc, currentSchema) => {
          return this.mergeSchemas(acc, currentSchema);
        }, baseSchema);
      return this.parseSchema(mergedSchema);
    }
    setTimeout(() =>
      addErrorMessage(
        `Schema warning: field has an unsupported or missing type — falling back to untyped field.`,
        "warning"
      )
    );
    return z.any();
  }

  /**
   * Merges two JSON schemas together.
   *
   * @param {JSONSchema} baseSchema - The base JSON schema.
   * @param {JSONSchema} addSchema - The JSON schema to add.
   * @returns {JSONSchema} - The merged JSON schema
   */
  private static mergeSchemas(
    baseSchema: JSONSchema,
    addSchema: JSONSchema
  ): JSONSchema {
    const merged: JSONSchema = { ...baseSchema, ...addSchema };
    if (baseSchema.properties && addSchema.properties) {
      merged.properties = { ...baseSchema.properties, ...addSchema.properties };
    }
    if (baseSchema.required && addSchema.required) {
      merged.required = Array.from(
        new Set([...baseSchema.required, ...addSchema.required])
      );
    }
    return merged;
  }
}
