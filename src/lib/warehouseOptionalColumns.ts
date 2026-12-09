type QueryError = { code: string; message: string };
type QueryResult<T> = { data: T | null; error: QueryError | null };

export function missingOptionalColumn(error: QueryError, optional: readonly string[]): string | null {
  if (error.code !== "42703" && error.code !== "PGRST204") return null;
  const column = error.message.match(/column\s+(?:(?:"?\w+"?)\.)?"?(\w+)"?\s+does not exist/i)?.[1]
    ?? error.message.match(/could not find the '(\w+)' column/i)?.[1];
  return column && optional.includes(column) ? column : null;
}

export function createOptionalColumnSelector(required: readonly string[], optional: readonly string[]) {
  let available = [...optional];
  const warnings = new Set<string>();
  return {
    warnings,
    async read<T>(query: (columns: string) => PromiseLike<QueryResult<T>>): Promise<T> {
      for (;;) {
        const result = await query([...required, ...available].join(","));
        if (!result.error) {
          if (result.data === null) throw new Error("La consulta de pedidos no devolvió datos.");
          return result.data;
        }
        const missing = missingOptionalColumn(result.error, available);
        if (!missing) throw new Error(result.error.message);
        warnings.add(result.error.message);
        available = available.filter((column) => column !== missing);
      }
    },
  };
}
