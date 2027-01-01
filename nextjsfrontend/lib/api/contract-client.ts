import type { paths } from "../../contracts/storepilot";
import { request } from "./client.ts";
import { contractOptions } from "./contract-options.ts";

type Route = keyof paths extends `/api${infer R}` ? R : never;
type Method = "get" | "post" | "put" | "patch" | "delete";
type Operation<R extends Route, M extends Method> = NonNullable<paths[`/api${R}`][M]>;
type Json<T> = T extends { content: { "application/json": infer Result } } ? Result : never;
export type JsonResult<T> = T extends { responses: infer Responses }
  ? Json<Responses[Extract<keyof Responses, 200 | 201>]>
  : never;
type JsonMethod<R extends Route> = {
  [M in Method]: [JsonResult<Operation<R, M>>] extends [never] ? never : M;
}[Method];

type Field<K extends string, Value> = [Value] extends [never]
  ? { [P in K]?: never }
  : undefined extends Value
    ? { [P in K]?: Value }
    : { [P in K]: Value };

type Input<T> = T extends { parameters: infer Params; requestBody?: infer Body }
  ? Field<"path", Params["path" & keyof Params]> &
      Field<"query", Params["query" & keyof Params]> &
      Field<"body", Json<Body>>
  : never;

type Transport = Pick<RequestInit, "signal" | "credentials" | "headers"> & {
  accessToken?: string;
  cacheRead?: boolean;
};

export function contractRequest<R extends Route, M extends JsonMethod<R>>(
  route: R,
  method: M,
  input: Transport & Input<Operation<NoInfer<R>, NoInfer<M>>>,
): Promise<JsonResult<Operation<R, M>>> {
  const { url, body, method: verb } = contractOptions(route, method, input);
  const { accessToken, cacheRead, headers, signal, credentials } = input;
  return request(url, { method: verb, body, accessToken, cacheRead, headers, signal, credentials });
}
