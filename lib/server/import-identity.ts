export function remapImportedUserReference(
  value: unknown,
  sourceOwnerId: string | null,
  destinationOwnerId: string,
): string | null {
  return typeof value === "string" && value === sourceOwnerId ? destinationOwnerId : null;
}
