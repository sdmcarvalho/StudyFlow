import { maskKey } from "@/features/ai/schema";
import { getCurrentUserId } from "@/lib/current-user";
import { db } from "@/lib/db";
import {
  DEFAULT_VOICE_SETTINGS,
  pickVoiceSettings,
  type VoiceEngineId,
  type VoiceSettings,
  type VoiceSettingsPublic,
} from "./settings-schema";

type VoiceSettingsRow = Omit<VoiceSettings, "engine"> & { engine: string; aiApiKey: string };

/** Linha do banco → configuração (sem a chave). Motor desconhecido no banco vira o Piper. */
export function rowToSettings(row: VoiceSettingsRow): VoiceSettings {
  const engine: VoiceEngineId = row.engine === "ia" ? "ia" : "piper";
  return pickVoiceSettings({ ...row, engine });
}

/** Linha do banco → o que o navegador pode ver: a chave só mascarada. */
export function rowToPublic(row: VoiceSettingsRow): VoiceSettingsPublic {
  return { ...rowToSettings(row), aiApiKeyMasked: maskKey(row.aiApiKey), aiHasKey: row.aiApiKey !== "" };
}

/** Configuração de voz do usuário atual (chave mascarada), ou os padrões se ele ainda não salvou. Seguro para o
 *  navegador. Não checa se a voz está instalada: quem gera o áudio é que responde 503 nesse caso. */
export async function getVoiceSettings(): Promise<VoiceSettingsPublic> {
  const userId = await getCurrentUserId();
  const row = await db.voiceSettings.findUnique({ where: { userId } });
  return row ? rowToPublic(row) : { ...DEFAULT_VOICE_SETTINGS, aiApiKeyMasked: "", aiHasKey: false };
}

/** Configuração e chave inteira, separadas. Uso exclusivo do servidor: nunca devolver `apiKey` ao navegador. */
export async function getVoiceSettingsWithKey(): Promise<{ settings: VoiceSettings; apiKey: string }> {
  const userId = await getCurrentUserId();
  const row = await db.voiceSettings.findUnique({ where: { userId } });
  return row ? { settings: rowToSettings(row), apiKey: row.aiApiKey } : { settings: { ...DEFAULT_VOICE_SETTINGS }, apiKey: "" };
}
