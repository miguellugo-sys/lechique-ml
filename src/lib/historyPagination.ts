export async function collectHistoryPages<T>(
  readPage: (offset: number, pageSize: number) => Promise<T[]>
): Promise<T[]> {
  const pageSize = 500;
  const rows: T[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const page = await readPage(offset, pageSize);
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}
