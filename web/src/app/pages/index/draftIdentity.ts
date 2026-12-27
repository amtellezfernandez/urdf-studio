export function resolveDraftId(recoveredId?: string): string {
  return recoveredId ?? crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join("-");
}
