// bigint ids, kept as strings.
const id = { type: "string", pattern: "^\\d{1,18}$" } as const;

export const idParams = { type: "object", properties: { id } } as const;

export interface IdParams {
  id: string;
}
