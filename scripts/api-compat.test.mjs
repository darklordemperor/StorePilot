import { test } from "node:test";
import assert from "node:assert/strict";
import { breakingChanges } from "./api-compat.mjs";

const json = (schema) => ({ content: { "application/json": { schema } } });
const fixture = {
  paths: {
    "/api/list": {
      post: {
        operationId: "List_create",
        parameters: [
          {
            name: "page",
            in: "query",
            schema: { type: "integer", minimum: 1 },
          },
        ],
        requestBody: json({ $ref: "#/components/schemas/Input" }),
        responses: {
          201: json({
            type: "array",
            items: { $ref: "#/components/schemas/Row" },
          }),
        },
      },
    },
  },
  components: {
    schemas: {
      Input: {
        type: "object",
        properties: {
          name: { type: "string", maxLength: 50 },
          role: { enum: ["a", "b"] },
        },
      },
      Row: {
        type: "object",
        required: ["total"],
        properties: { total: { type: "string" }, status: { enum: ["ok"] } },
      },
    },
  },
};
const variants = [
  ["operation removal", (doc) => delete doc.paths["/api/list"]],
  [
    "new required parameter",
    (_, op) => op.parameters.push({ name: "x", in: "query", required: true }),
  ],
  ["minimum increased", (_, op) => op.parameters[0].schema.minimum++],
  ["body required", (_, op) => (op.requestBody.required = true)],
  ["shorter names", (_, op, s) => s.Input.properties.name.maxLength--],
  ["required field", (_, op, s) => (s.Input.required = ["name"])],
  ["input enum narrowed", (_, op, s) => s.Input.properties.role.enum.pop()],
  [
    "response enum widened",
    (_, op, s) => s.Row.properties.status.enum.push("new"),
  ],
  ["response property removed", (_, op, s) => delete s.Row.properties.total],
  ["response now optional", (_, op, s) => (s.Row.required = [])],
  [
    "response now nullable",
    (_, op, s) => (s.Row.properties.total.nullable = true),
  ],
  [
    "decimal changed to number",
    (_, op, s) => (s.Row.properties.total.type = "number"),
  ],
  ["status removed", (_, op) => delete op.responses[201]],
  ["media removed", (_, op) => (op.responses[201].content = {})],
];
for (const [name, mutate] of variants) {
  test("blocks " + name, () => {
    const next = structuredClone(fixture);
    mutate(next, next.paths["/api/list"].post, next.components.schemas);
    assert.ok(breakingChanges(fixture, next).length);
  });
}
test("allows optional inputs, relaxed constraints, extra response fields and routes", () => {
  const next = structuredClone(fixture);
  const { Input, Row } = next.components.schemas;
  Input.properties.extra = { type: "boolean" };
  Input.properties.name.maxLength++;
  Input.properties.role.enum.push("c");
  Row.properties.more = { type: "number" };
  Row.required.push("more");
  next.paths["/api/new"] = { get: { operationId: "New_read", responses: {} } };
  assert.deepEqual(breakingChanges(fixture, next), []);
});
