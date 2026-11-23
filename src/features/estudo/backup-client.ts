// Cliente do backup da pasta do Estudo: pede o zip à rota `/estudo/[id]/backup` e entrega o arquivo ao navegador.
// Usa fetch (e não um link direto) para que um erro apareça no modal em vez de virar um arquivo baixado.

const MSG_FAILED = "Não foi possível fazer o backup.";
const MSG_NETWORK = "Não foi possível falar com o servidor. Tente de novo.";

/** Nome em `filename*=UTF-8''…` do Content-Disposition; `backup.zip` se não houver. */
function fileNameFrom(header: string | null): string {
  const match = header ? /filename\*=UTF-8''([^;]+)/i.exec(header) : null;
  if (!match) return "backup.zip";
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return "backup.zip";
  }
}

export async function downloadBackup(studyId: string): Promise<{ ok: true } | { ok: false; message: string }> {
  let response: Response;
  try {
    response = await fetch(`/estudo/${encodeURIComponent(studyId)}/backup`, { cache: "no-store" });
  } catch {
    return { ok: false, message: MSG_NETWORK };
  }
  if (!response.ok) {
    let message: unknown = null;
    try {
      message = ((await response.json()) as { message?: unknown }).message;
    } catch {
      // corpo que não é JSON
    }
    return { ok: false, message: typeof message === "string" && message.trim() ? message : MSG_FAILED };
  }
  let blob: Blob;
  try {
    blob = await response.blob();
  } catch {
    return { ok: false, message: MSG_NETWORK };
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileNameFrom(response.headers.get("Content-Disposition"));
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Revogar na hora pode cancelar o download em alguns navegadores (Firefox): solta o blob depois.
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
  return { ok: true };
}
