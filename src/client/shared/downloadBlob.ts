/**
 * Triggers a browser download from an in-memory string Blob and defers object URL revocation
 * so Safari and Firefox finish reading the Blob after click() returns.
 */
export function downloadTextBlobFile(
  content: string,
  mimeType: string,
  filename: string,
): void {
  let objectUrl: string | null = null;
  try {
    const blob = new Blob([content], { type: mimeType });
    objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = filename;
    link.style.display = "none";
    document.body.append(link);
    link.click();
    link.remove();

    const urlToRevoke = objectUrl;
    objectUrl = null;
    window.setTimeout(() => URL.revokeObjectURL(urlToRevoke), 30_000);
  } catch (error) {
    if (objectUrl !== null) {
      URL.revokeObjectURL(objectUrl);
    }
    throw error;
  }
}
