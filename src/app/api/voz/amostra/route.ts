// Teste da Configuração: o texto digitado (ou a frase de amostra) falado com os valores do formulário (ainda não
// salvos). Com Piper, passa pelo catálogo (o motor real só aceita voz instalada); com IA, pela política de destino
// da URL. A chave em branco usa a salva, mas só para a mesma URL. Mesma fila das tarefas.
import { rejectUnsafePost } from "@/features/ai/route-guard";
import { checkVoiceGatewayUrl } from "@/features/voz/engine/qwen-socket";
import { VoiceError } from "@/features/voz/engine/types";
import { SampleError, synthesizeSample } from "@/features/voz/jobs";
import { getVoiceSettingsWithKey } from "@/features/voz/queries";
import {
  MSG_AI_KEY_FOR_NEW_URL,
  MSG_AI_KEY_REQUIRED,
  parseVoiceSettings,
  pickVoiceSettings,
} from "@/features/voz/settings-schema";
import { authErrorResponse } from "@/lib/auth-response";
import { getCurrentUserId } from "@/lib/current-user";

export async function POST(request: Request): Promise<Response> {
  const rejected = rejectUnsafePost(request);
  if (rejected) return rejected;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ message: "Envie os dados em JSON." }, { status: 400 });
  }

  try {
    const userId = await getCurrentUserId();
    const parsed = parseVoiceSettings(body);
    if (!parsed.ok) {
      const first = Object.values(parsed.fieldErrors).find(Boolean);
      return Response.json({ message: first ?? "Dados inválidos." }, { status: 400 });
    }
    const { aiApiKey, ...input } = parsed.data;
    const settings = pickVoiceSettings(input);
    let apiKey = aiApiKey;
    if (settings.engine === "ia") {
      const urlProblem = checkVoiceGatewayUrl(settings.aiBaseUrl);
      if (urlProblem) return Response.json({ message: urlProblem }, { status: 400 });
      if (apiKey === "") {
        const saved = await getVoiceSettingsWithKey();
        if (saved.apiKey === "") return Response.json({ message: MSG_AI_KEY_REQUIRED }, { status: 400 });
        if (saved.settings.aiBaseUrl !== settings.aiBaseUrl) {
          return Response.json({ message: MSG_AI_KEY_FOR_NEW_URL }, { status: 400 });
        }
        apiKey = saved.apiKey;
      }
    }
    const text = typeof (body as { text?: unknown } | null)?.text === "string" ? (body as { text: string }).text : "";
    const mp3 = await synthesizeSample(userId, settings, apiKey, text);
    return new Response(new Uint8Array(mp3), {
      headers: { "Content-Type": "audio/mpeg", "Content-Length": String(mp3.length), "Cache-Control": "no-store" },
    });
  } catch (error) {
    const response = authErrorResponse(error);
    if (response) return response;
    if (error instanceof SampleError) return Response.json({ message: error.message }, { status: error.status });
    if (error instanceof VoiceError) return Response.json({ message: error.message }, { status: 500 });
    console.error("Falha ao gerar a amostra de voz:", error);
    return Response.json({ message: "A geração de voz falhou." }, { status: 500 });
  }
}
